import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { GOOGLE_KAPSAMLARI } from '@ofis/contracts';
import { GoogleHatasi, GoogleOAuth } from '../../src/google/oauth.js';
import { BellekGoogleSirDeposu, KeychainGoogleSirDeposu, type SecuritySpawn } from '../../src/google/sirDeposu.js';
import {
  ERISIM_KANARYA, googleKur, ISTEMCI_ID, tarayiciDonusu, YENILEME_KANARYA, type GoogleKurulumu,
} from '../kisisel/takvim/kurulum.js';

let k: GoogleKurulumu | undefined;
afterEach(async () => {
  k?.oauth.kapat();
  await k?.sahte.kapat();
  k = undefined;
});

const portAcikMi = (uri: string) => new Promise<boolean>((coz) => {
  const u = new URL(uri);
  const s = connect(Number(u.port), '127.0.0.1');
  s.once('connect', () => { s.destroy(); coz(true); });
  s.once('error', () => coz(false));
});

describe('Google OAuth (loopback + PKCE)', () => {
  it('yalnız iki kapsam ister (takvim salt-okuma, görevler); dönüşten sonra loopback kapanır, jeton yalnız sır deposunda', async () => {
    k = await googleKur();
    const akis = await k.oauth.baslat();
    const url = new URL(akis.url);
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('scope')).toBe(GOOGLE_KAPSAMLARI.join(' '));
    expect(GOOGLE_KAPSAMLARI).toContain('https://www.googleapis.com/auth/tasks');
    expect(url.searchParams.get('include_granted_scopes')).toBe('true');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('client_id')).toBe(ISTEMCI_ID);
    const donusUri = url.searchParams.get('redirect_uri') ?? '';
    expect(donusUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth2\/donus$/);
    expect(k.oauth.akisBekliyorMu()).toBe(true);

    // Tarayıcının ek isteği dönüş sayılmaz.
    const favicon = await fetch(new URL('/favicon.ico', donusUri));
    expect(favicon.status).toBe(404);
    expect(await portAcikMi(donusUri)).toBe(true);

    const yanit = await tarayiciDonusu(akis.url);
    expect(yanit.status).toBe(200);
    const id = await akis.tamamlandi;
    expect(k.sirlar.jetonOku(id)).toBe(YENILEME_KANARYA);
    expect(await portAcikMi(donusUri)).toBe(false);
    expect(k.oauth.akisBekliyorMu()).toBe(false);

    const tokenIstegi = k.sahte.istekler.find(i => i.yol === '/oauth/token');
    const govde = new URLSearchParams(tokenIstegi?.govde ?? '');
    const dogrulayici = govde.get('code_verifier') ?? '';
    expect(createHash('sha256').update(dogrulayici).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    expect(govde.get('redirect_uri')).toBe(donusUri);
    // Erişim jetonu bellekte: ikinci çağrı ağa çıkmaz.
    const once = k.sahte.istekler.length;
    expect(await k.oauth.erisimJetonu(id)).toBe(ERISIM_KANARYA);
    expect(k.sahte.istekler.length).toBe(once);
  });

  it('state uyuşmazsa jeton alınmaz ve kaydedilmez', async () => {
    k = await googleKur();
    const akis = await k.oauth.baslat();
    await tarayiciDonusu(akis.url, { state: 'sahte-state' });
    await expect(akis.tamamlandi).rejects.toMatchObject({ kod: 'akis' });
    expect(k.sirlar.jetonlar.size).toBe(0);
    expect(k.sahte.istekler.some(i => i.yol === '/oauth/token')).toBe(false);
  });

  it('kullanıcı reddederse ve süre dolarsa akış kapanır', async () => {
    k = await googleKur();
    const red = await k.oauth.baslat();
    await tarayiciDonusu(red.url, { error: 'access_denied' });
    await expect(red.tamamlandi).rejects.toBeInstanceOf(GoogleHatasi);

    const sirlar = new BellekGoogleSirDeposu('GOCSPX-x');
    const kisa = new GoogleOAuth({ ag: k.sahte.ag(), sirlar, istemciId: () => ISTEMCI_ID, sureMs: 30 });
    const akis = await kisa.baslat();
    await expect(akis.tamamlandi).rejects.toMatchObject({ kod: 'akis' });
    expect(await portAcikMi(new URL(akis.url).searchParams.get('redirect_uri') ?? '')).toBe(false);
  });

  it('istemci kimliği ya da sırrı yoksa akış açılmaz', async () => {
    k = await googleKur();
    const kimliksiz = new GoogleOAuth({ ag: k.sahte.ag(), sirlar: new BellekGoogleSirDeposu('s'), istemciId: () => undefined });
    await expect(kimliksiz.baslat()).rejects.toMatchObject({ kod: 'istemci_yok' });
    const sirsiz = new GoogleOAuth({ ag: k.sahte.ag(), sirlar: new BellekGoogleSirDeposu(null), istemciId: () => ISTEMCI_ID });
    expect(sirsiz.istemciHazirMi()).toBe(false);
  });

  it('süresi dolan erişim jetonu yenilenir; invalid_grant yeniden bağlan ister', async () => {
    let an = 1_000_000;
    k = await googleKur(() => an);
    const akis = await k.oauth.baslat();
    await tarayiciDonusu(akis.url);
    const id = await akis.tamamlandi;
    an += 3600_000;
    expect(await k.oauth.erisimJetonu(id)).toBe(ERISIM_KANARYA);
    const yenileme = k.sahte.istekler.filter(i => new URLSearchParams(i.govde).get('grant_type') === 'refresh_token');
    expect(yenileme).toHaveLength(1);
    an += 3600_000;
    k.sahte.yenilemeGecersiz = true;
    await expect(k.oauth.erisimJetonu(id)).rejects.toMatchObject({ kod: 'yeniden_baglan' });
  });
});

describe('Keychain Google sır deposu', () => {
  function sahteSecurity() {
    const depo = new Map<string, string>();
    const cagrilar: Array<{ argv: readonly string[]; input: string | undefined }> = [];
    const spawn: SecuritySpawn = (_d, argv, sec) => {
      const input = typeof sec.input === 'string' ? sec.input : undefined;
      cagrilar.push({ argv, input });
      if (argv[0] === '-i') {
        const m = /-s (\S+) -a ofis -w (\S+)\n$/.exec(input ?? '');
        if (m?.[1] && m[2]) depo.set(m[1], m[2]);
        return { status: 0, stdout: '' };
      }
      const servis = argv[argv.indexOf('-s') + 1] ?? '';
      if (argv[0] === 'delete-generic-password') return { status: depo.delete(servis) ? 0 : 44, stdout: '' };
      const deger = depo.get(servis);
      return deger === undefined ? { status: 44, stdout: '' } : { status: 0, stdout: `${deger}\n` };
    };
    return { depo, cagrilar, spawn };
  }

  it('jeton stdin ile base64url yazılır, argv’de görünmez; geliştirme ad alanı ayrıdır', () => {
    const s = sahteSecurity();
    const sir = new KeychainGoogleSirDeposu({ gelistirme: true, spawn: s.spawn });
    const id = '0b0e2f5c-5d55-4d1c-9a3c-0f1e2d3c4b5a';
    sir.jetonYaz(id, YENILEME_KANARYA);
    expect([...s.depo.keys()]).toEqual([`ofis.dev.google.takvim.${id}`]);
    expect(s.cagrilar.every(c => !c.argv.join(' ').includes(YENILEME_KANARYA))).toBe(true);
    expect(s.cagrilar.every(c => !(c.input ?? '').includes(YENILEME_KANARYA))).toBe(true);
    expect(sir.jetonOku(id)).toBe(YENILEME_KANARYA);
    sir.jetonSil(id);
    sir.jetonSil(id);
    expect(sir.jetonOku(id)).toBeNull();
    expect(() => sir.jetonOku('../ofis.kasa')).toThrow();
  });
});

describe('redact kapsamı', () => {
  it('alınan jetonlar redact() kayıtlı sırlarına eklenir', async () => {
    const { redact } = await import('@ofis/contracts');
    k = await googleKur();
    const akis = await k.oauth.baslat();
    await tarayiciDonusu(akis.url);
    await akis.tamamlandi;
    expect(redact(`x ${YENILEME_KANARYA} y`)).not.toContain(YENILEME_KANARYA);
    expect(redact(`x ${ERISIM_KANARYA} y`)).not.toContain(ERISIM_KANARYA);
  });
});

it('Keychain istemci çiftini YAML kimliği olmadan kullanır', async () => {
  k = await googleKur();
  const oauth = new GoogleOAuth({ ag: k.sahte.ag(), sirlar: new BellekGoogleSirDeposu(`${ISTEMCI_ID}:GOCSPX-test12345`), istemciId: () => undefined });
  expect(oauth.istemciHazirMi()).toBe(true);
  const akis = await oauth.baslat();
  expect(new URL(akis.url).searchParams.get('client_id')).toBe(ISTEMCI_ID);
  void akis.tamamlandi.catch(() => undefined);
  oauth.kapat();
});
