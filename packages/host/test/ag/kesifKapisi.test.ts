import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  KESIF_BASLIKLARI, KesifAgHatasi, KesifKapisi, kesifIstegiYap, retryAfterSn, type KesifTasiyiciGirdisi,
  type KesifTasiyiciYaniti,
} from '../../src/ag/kesifKapisi.js';

const KOK = 'https://rdap.ornek.test/com/v1/';
const GENEL = '93.184.216.34';
const json = (d: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(d));

type Yanit = Partial<KesifTasiyiciYaniti> | (() => Promise<KesifTasiyiciYaniti>);

function kur(yanitlar: Record<string, Yanit>, adresler: Record<string, readonly string[]> = {}, ek: { zamanAsimiMs?: number } = {}) {
  const cagrilar: KesifTasiyiciGirdisi[] = [];
  const kapi = new KesifKapisi({
    kokler: [KOK, 'https://yedek.ornek.test/'],
    cozumle: async (ad) => adresler[ad] ?? [GENEL],
    tasiyici: async (g) => {
      cagrilar.push(g);
      const y = yanitlar[g.url.href];
      if (y === undefined) throw new Error('beklenmeyen istek');
      if (typeof y === 'function') return y();
      return { durum: 200, konum: null, retryAfter: null, govde: new Uint8Array(), ...y };
    },
    ...ek,
  });
  return { kapi, cagrilar };
}

async function kod(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (hata) {
    if (hata instanceof KesifAgHatasi) return hata.kod;
    throw hata;
  }
  throw new Error('hata beklendi');
}

describe('KesifKapisi', () => {
  it('kök altındaki 200 JSON döner; başlık kümesi sabit, adres doğrulanan ilk adres', async () => {
    const { kapi, cagrilar } = kur({ [`${KOK}domain/a.com`]: { govde: json({ ok: 1 }) } }, { 'rdap.ornek.test': [GENEL, '1.1.1.1'] });
    expect(await kapi.jsonGetir(`${KOK}domain/a.com`)).toEqual({ durum: 200, govde: { ok: 1 }, sonUrl: `${KOK}domain/a.com` });
    expect(cagrilar[0]?.basliklar).toEqual(KESIF_BASLIKLARI);
    expect(Object.keys(cagrilar[0]?.basliklar ?? {}).sort()).toEqual(['accept', 'user-agent']);
    expect(cagrilar[0]?.adres).toBe(GENEL);
  });

  it.each([
    ['kök dışı origin', 'https://baska.test/domain/a.com'],
    ['kök yol öneki dışı', 'https://rdap.ornek.test/net/v1/domain/a.com'],
    ['http', 'http://rdap.ornek.test/com/v1/domain/a.com'],
    ['IP değişmezi', 'https://93.184.216.34/com/v1/domain/a.com'],
    ['IPv6 değişmezi', 'https://[2606:4700::1111]/com/v1/domain/a.com'],
    ['kullanıcı bilgisi', 'https://k:s@rdap.ornek.test/com/v1/domain/a.com'],
    ['varsayılan dışı port', 'https://rdap.ornek.test:8443/com/v1/domain/a.com'],
  ])('%s reddedilir (izinsiz_hedef), taşıyıcı çağrılmaz', async (_ad, url) => {
    const { kapi, cagrilar } = kur({});
    expect(await kod(kapi.jsonGetir(url))).toBe('izinsiz_hedef');
    expect(cagrilar).toHaveLength(0);
  });

  it.each([[['127.0.0.1']], [['10.0.0.5']], [[GENEL, '::1']], [['::ffff:192.168.1.1']]])('özel adrese çözülen ad reddedilir (%j)', async (liste) => {
    const { kapi, cagrilar } = kur({}, { 'rdap.ornek.test': liste });
    expect(await kod(kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('ozel_adres');
    expect(cagrilar).toHaveLength(0);
  });

  it('çözülemeyen ad ad_cozulemedi', async () => {
    const { kapi } = kur({}, { 'rdap.ornek.test': [] });
    expect(await kod(kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('ad_cozulemedi');
  });

  it('1 ve 2 yönlendirme izlenir; 3. reddedilir', async () => {
    const u = (n: number): string => `${KOK}domain/a.com/${n}`;
    const iki = kur({
      [u(0)]: { durum: 302, konum: u(1) }, [u(1)]: { durum: 301, konum: 'https://yedek.ornek.test/x' },
      'https://yedek.ornek.test/x': { govde: json([1]) },
    });
    expect(await iki.kapi.jsonGetir(u(0))).toMatchObject({ durum: 200, sonUrl: 'https://yedek.ornek.test/x' });
    const uc = kur({
      [u(0)]: { durum: 307, konum: u(1) }, [u(1)]: { durum: 308, konum: u(2) }, [u(2)]: { durum: 303, konum: u(3) },
    });
    expect(await kod(uc.kapi.jsonGetir(u(0)))).toBe('yonlendirme');
    expect(uc.cagrilar).toHaveLength(3);
  });

  it('kök dışına, Location\'sız ve özel adrese yönlendirme reddedilir', async () => {
    const dis = kur({ [`${KOK}domain/a.com`]: { durum: 302, konum: 'https://kotu.test/' } });
    expect(await kod(dis.kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('yonlendirme');
    const konumsuz = kur({ [`${KOK}domain/a.com`]: { durum: 302 } });
    expect(await kod(konumsuz.kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('yonlendirme');
    const httpYon = kur({ [`${KOK}domain/a.com`]: { durum: 302, konum: 'http://yedek.ornek.test/' } });
    expect(await kod(httpYon.kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('yonlendirme');
    const ozel = kur({ [`${KOK}domain/a.com`]: { durum: 302, konum: 'https://yedek.ornek.test/x' } }, { 'yedek.ornek.test': ['192.168.0.2'] });
    expect(await kod(ozel.kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('ozel_adres');
    expect(ozel.cagrilar).toHaveLength(1);
  });

  it('404 gövdesiz döner; 429 hiz_siniri + Retry-After; 500 erisilemedi', async () => {
    const { kapi } = kur({
      [`${KOK}domain/yok.com`]: { durum: 404, govde: json({ x: 1 }) },
      [`${KOK}domain/hiz.com`]: { durum: 429, retryAfter: '120' },
      [`${KOK}domain/bozuk.com`]: { durum: 500 },
    });
    expect(await kapi.jsonGetir(`${KOK}domain/yok.com`)).toEqual({ durum: 404, govde: null, sonUrl: `${KOK}domain/yok.com` });
    const hiz = await kapi.jsonGetir(`${KOK}domain/hiz.com`).catch((h: unknown) => h);
    expect(hiz).toBeInstanceOf(KesifAgHatasi);
    expect(hiz).toMatchObject({ kod: 'hiz_siniri', bekleSn: 120 });
    expect(await kod(kapi.jsonGetir(`${KOK}domain/bozuk.com`))).toBe('erisilemedi');
  });

  it('aşırı büyük gövde ve bozuk JSON; mesajda gövde ve tam URL yok', async () => {
    const { kapi } = kur({
      [`${KOK}domain/buyuk.com`]: { govde: new Uint8Array(262_145) },
      [`${KOK}domain/bozuk.com`]: { govde: new TextEncoder().encode('{gizli-govde') },
    });
    expect(await kod(kapi.jsonGetir(`${KOK}domain/buyuk.com`))).toBe('asiri_buyuk');
    const hata = await kapi.jsonGetir(`${KOK}domain/bozuk.com`).catch((h: unknown) => h);
    expect(hata).toMatchObject({ kod: 'gecersiz_yanit' });
    expect(String((hata as Error).message)).not.toMatch(/gizli-govde|bozuk\.com/);
  });

  it('zaman aşımı zaman_asimi; taşıyıcı hatası erisilemedi; dış iptal nedeniyle yükselir', async () => {
    const asili = (g: KesifTasiyiciGirdisi): Promise<KesifTasiyiciYaniti> => new Promise((_c, r) => {
      g.sinyal.addEventListener('abort', () => r(new Error('iptal')), { once: true });
    });
    const cagri: { g?: KesifTasiyiciGirdisi } = {};
    const kapi = new KesifKapisi({
      kokler: [KOK], cozumle: async () => [GENEL], zamanAsimiMs: 20,
      tasiyici: (g) => { cagri.g = g; return asili(g); },
    });
    expect(await kod(kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('zaman_asimi');
    const { kapi: kopuk } = kur({ [`${KOK}domain/a.com`]: () => Promise.reject(new Error('ECONNRESET')) });
    expect(await kod(kopuk.jsonGetir(`${KOK}domain/a.com`))).toBe('erisilemedi');
    const dis = new AbortController();
    const uzun = new KesifKapisi({ kokler: [KOK], cozumle: async () => [GENEL], tasiyici: asili });
    const p = uzun.jsonGetir(`${KOK}domain/a.com`, { sinyal: dis.signal });
    setTimeout(() => dis.abort(new Error('kapanis')), 5);
    await expect(p).rejects.toThrow('kapanis');
  });
});

describe('KesifKapisi sınırları', () => {
  it('aynı origin üzerindeki izinli yol öneki dışına yönlendirme reddedilir', async () => {
    const { kapi, cagrilar } = kur({ [`${KOK}domain/a.com`]: { durum: 302, konum: '/admin/gizli' } });
    expect(await kod(kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('yonlendirme');
    expect(cagrilar).toHaveLength(1);
  });

  it('süre bütçesi ad çözümünü de kapsar; kapanış iptali asılı çözümü keser', async () => {
    const asiliCozum = (): Promise<readonly string[]> => new Promise(() => undefined);
    const tasiyici = async (): Promise<KesifTasiyiciYaniti> => { throw new Error('çağrılmamalı'); };
    const kapi = new KesifKapisi({ kokler: [KOK], cozumle: asiliCozum, tasiyici, zamanAsimiMs: 20 });
    expect(await kod(kapi.jsonGetir(`${KOK}domain/a.com`))).toBe('zaman_asimi');
    const dis = new AbortController();
    const uzun = new KesifKapisi({ kokler: [KOK], cozumle: asiliCozum, tasiyici });
    const p = uzun.jsonGetir(`${KOK}domain/a.com`, { sinyal: dis.signal });
    setTimeout(() => dis.abort(new Error('kapanis')), 5);
    await expect(p).rejects.toThrow('kapanis');
  });

  it('Retry-After saniye ya da HTTP tarihi; bozuk değer yok sayılır', async () => {
    const simdi = Date.parse('2026-11-24T09:00:00Z');
    expect(retryAfterSn('120', simdi)).toBe(120);
    expect(retryAfterSn('Tue, 24 Nov 2026 15:00:00 GMT', simdi)).toBe(21_600);
    expect(retryAfterSn('Tue, 24 Nov 2026 08:00:00 GMT', simdi)).toBe(0);
    expect(retryAfterSn('-5', simdi)).toBeUndefined();
    expect(retryAfterSn('yarın', simdi)).toBeUndefined();
    const { kapi } = kur({ [`${KOK}domain/hiz.com`]: { durum: 429, retryAfter: new Date(Date.now() + 3_600_000).toUTCString() } });
    const hata = await kapi.jsonGetir(`${KOK}domain/hiz.com`).catch((h: unknown) => h);
    expect(hata).toMatchObject({ kod: 'hiz_siniri' });
    expect((hata as KesifAgHatasi).bekleSn).toBeGreaterThan(3500);
  });
});

describe('kesifIstegiYap (yerel kendinden imzalı https)', () => {
  let dizin: string;
  let sunucu: Server;
  let cert: string;
  let port: number;
  const basliklar: Record<string, string | undefined>[] = [];

  beforeAll(async () => {
    dizin = mkdtempSync(join(tmpdir(), 'ofis-kesif-'));
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=rdap.sahte.test',
      '-addext', 'subjectAltName=DNS:rdap.sahte.test', '-keyout', join(dizin, 'k.pem'), '-out', join(dizin, 'c.pem'),
    ], { stdio: 'ignore' });
    cert = readFileSync(join(dizin, 'c.pem'), 'utf8');
    sunucu = createServer({ key: readFileSync(join(dizin, 'k.pem')), cert }, (istek, yanit) => {
      basliklar.push({ accept: istek.headers.accept, cookie: istek.headers.cookie, ua: istek.headers['user-agent'] });
      if (istek.url === '/yon') { yanit.writeHead(302, { location: 'https://rdap.sahte.test/hedef' }); yanit.end(); return; }
      if (istek.url === '/buyuk') { yanit.writeHead(200); yanit.end('x'.repeat(5000)); return; }
      yanit.writeHead(200, { 'content-type': 'application/rdap+json' });
      yanit.end('{"ok":true}');
    });
    await new Promise<void>((coz) => sunucu.listen(0, '127.0.0.1', () => coz()));
    port = (sunucu.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((coz) => { sunucu.close(() => coz()); sunucu.closeAllConnections(); });
    rmSync(dizin, { recursive: true, force: true });
  });

  const istek = (yol: string, azamiBayt = 1000) => kesifIstegiYap({
    url: new URL(`https://rdap.sahte.test:${port}${yol}`), adres: '127.0.0.1', basliklar: KESIF_BASLIKLARI,
    sinyal: AbortSignal.timeout(5000), azamiBayt, ca: cert,
  });

  it('200 gövdeyi okur, sabit başlıkları gönderir; 302\'de Location döner, izlemez', async () => {
    const ok = await istek('/x');
    expect(ok.durum).toBe(200);
    expect(new TextDecoder().decode(ok.govde)).toBe('{"ok":true}');
    expect(basliklar.at(-1)).toEqual({ accept: KESIF_BASLIKLARI['accept'], cookie: undefined, ua: 'meanval-ofis-kesif' });
    const yon = await istek('/yon');
    expect(yon).toMatchObject({ durum: 302, konum: 'https://rdap.sahte.test/hedef' });
    expect(basliklar).toHaveLength(2);
  });

  it('azami baytı aşan gövde asiri_buyuk', async () => {
    await expect(istek('/buyuk')).rejects.toMatchObject({ kod: 'asiri_buyuk' });
  });
});
