import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { klonla, repoKimligiCoz } from '../../src/calistir/klon.js';
import { eskiLoglariBuda, logAc, logDizini, logDondur, sonSatirlar } from '../../src/calistir/log.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';

let dizin: string;
beforeEach(async () => { dizin = await mkdtemp(join(tmpdir(), 'calistir-lk-')); });
afterEach(async () => { await rm(dizin, { recursive: true, force: true }); });

describe('log (plan §5.3)', () => {
  it('kimlik yol ayırıcı taşıyamaz; dosya 0600 ve O_APPEND', async () => {
    expect(() => logDizini(dizin, '../x', 'dev')).toThrow();
    expect(() => logDizini(dizin, 'p', 'a/b')).toThrow();
    const { yol, fd } = await logAc(dizin, 'proje', 'dev', Date.UTC(2026, 10, 22));
    const { closeSync, writeSync } = await import('node:fs');
    writeSync(fd, 'bir\n');
    closeSync(fd);
    expect(yol.startsWith(join(dizin, 'calistir', 'proje', 'dev'))).toBe(true);
    expect((await stat(yol)).mode & 0o777).toBe(0o600);
    const ikinci = await logAc(dizin, 'proje', 'dev', Date.UTC(2026, 10, 22));
    closeSync(ikinci.fd);
    expect(ikinci.yol).not.toBe(yol);
  });

  it('son satırlar redakte edilir, ANSI temizlenir, pencere kesikliği bildirilir', async () => {
    const yol = join(dizin, 'a.log');
    await writeFile(yol, 'ilk\n\u001b[32myeşil\u001b[0m\nGITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789\nson\n');
    const s = await sonSatirlar(yol, 3);
    expect(s.satirlar[0]).toBe('yeşil');
    expect(s.satirlar[1]).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(s.satirlar[2]).toBe('son');
    expect(s.kesik).toBe(true);
    expect((await sonSatirlar(yol, 100)).kesik).toBe(false);
    expect(await sonSatirlar(join(dizin, 'yok.log'), 5)).toEqual({ satirlar: [], kesik: false });
  });

  it('10 MB sınırında kopyala-kes; profil başına son 5 dosya', async () => {
    const d = join(dizin, 'p');
    await mkdir(d);
    for (let i = 0; i < 7; i++) {
      const y = join(d, `eski-${i}.log`);
      await writeFile(y, 'x');
      await utimes(y, 1000 + i, 1000 + i);
    }
    const etkin = join(d, 'etkin.log');
    await writeFile(etkin, 'a'.repeat(2000));
    expect(await logDondur(etkin, Date.now(), 4000)).toBe(false);
    await appendFile(etkin, 'b'.repeat(3000));
    expect(await logDondur(etkin, Date.now(), 4000)).toBe(true);
    expect((await stat(etkin)).size).toBe(0);
    const kalan = (await readdir(d)).filter(a => a.endsWith('.log'));
    expect(kalan).toHaveLength(5);
    expect(kalan).toContain('etkin.log');
    expect(kalan.some(a => a.startsWith('etkin.'))).toBe(true);
    await eskiLoglariBuda(d, [etkin], 2);
    expect((await readdir(d)).length).toBe(2);
  });
});

/** Sahte gh/git: klon hedefini ve uzak URL'yi yönetir (ağ yok). */
function sahteGit(uzaklar: Map<string, string>, davranis: { basarisiz?: boolean; yanlisUzak?: boolean; sshHost?: Record<string, string> } = {}) {
  const cagrilar: string[][] = [];
  const calistir: KomutCalistirici = async (dosya, argumanlar) => {
    cagrilar.push([dosya, ...argumanlar]);
    if (dosya === '/bin/zsh') {
      const [, , , repo = '', hedef = ''] = argumanlar;
      await mkdir(join(hedef, '.git'), { recursive: true });
      await writeFile(join(hedef, 'README.md'), 'yarım');
      if (davranis.basarisiz) return { kod: 1, cikti: 'fatal: bağlantı koptu token=ghp_abcdefghijklmnopqrstuvwxyz0123456789' };
      await writeFile(join(hedef, '.git', 'uzak'), `https://github.com/${davranis.yanlisUzak ? 'baska/repo' : repo}.git`);
      return { kod: 0, cikti: '' };
    }
    if (dosya === '/usr/bin/git') {
      const yol = argumanlar[1] ?? '';
      const url = uzaklar.get(yol) ?? await readFile(join(yol, '.git', 'uzak'), 'utf8').catch(() => undefined);
      return url ? { kod: 0, cikti: `${url}\n` } : { kod: 2, cikti: '' };
    }
    if (dosya === '/usr/bin/ssh' && argumanlar[0] === '-G') {
      // `ssh -G <takma ad>`: bağlanmadan çözülen yapılandırma (hostname satırı).
      const host = davranis.sshHost?.[argumanlar[1] ?? ''];
      return host === undefined ? { kod: 255, cikti: '' } : { kod: 0, cikti: `user git\nhostname ${host}\nport 22\n` };
    }
    return { kod: -1, cikti: '' };
  };
  return { calistir, cagrilar };
}

describe('klonla (plan §22.4, M2 kabul 5)', () => {
  it('repo kimliği URL çözümü', () => {
    expect(repoKimligiCoz('https://github.com/OrnekKullanici/Yalova-Ilkeder.git\n')).toBe('ornekkullanici/yalova-ilkeder');
    expect(repoKimligiCoz('git@github.com:a/b.git')).toBe('a/b');
    expect(repoKimligiCoz('ssh://git@github.com/a/b')).toBe('a/b');
    expect(repoKimligiCoz('https://gitlab.com/a/b')).toBeNull();
  });

  it('yarıda kalan klon temizlenir, hedef oluşmaz; yeniden deneme güvenli ve çift klon olmaz', async () => {
    const uzaklar = new Map<string, string>();
    const kok = join(dizin, 'klonlar');
    const hata = await klonla({ repo: 'sahip/proje', klonKoku: kok, calistir: sahteGit(uzaklar, { basarisiz: true }).calistir });
    expect(hata.durum).toBe('klon_hatasi');
    if (hata.durum === 'klon_hatasi') expect(hata.hata).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    expect(await readdir(kok)).toEqual([]);

    // Çökmüş eski deneme (host öldü): bizim önekli geçici dizin kalmış.
    await mkdir(join(kok, '.proje.klonlaniyor-0123456789ab'), { recursive: true });
    await mkdir(join(kok, '.proje.baskasinin'), { recursive: true });
    const ok = await klonla({ repo: 'sahip/proje', klonKoku: kok, calistir: sahteGit(uzaklar).calistir });
    expect(ok).toEqual({ durum: 'hazir', yol: join(kok, 'proje'), yeniKlon: true });
    expect((await readdir(kok)).sort()).toEqual(['.proje.baskasinin', 'proje']);

    const g = sahteGit(uzaklar);
    const tekrar = await klonla({ repo: 'SAHIP/proje', klonKoku: kok, calistir: g.calistir });
    expect(tekrar).toEqual({ durum: 'hazir', yol: join(kok, 'proje'), yeniKlon: false });
    expect(g.cagrilar.some(c => c[0] === '/bin/zsh')).toBe(false);
  });

  it('git-siz ya da başka repoya ait mevcut klasör ezilmez; öneri ad verilir', async () => {
    const kok = join(dizin, 'k');
    await mkdir(join(kok, 'proje'), { recursive: true });
    await writeFile(join(kok, 'proje', 'onemli.txt'), 'dokunma');
    const uzaklar = new Map<string, string>();
    const g = sahteGit(uzaklar);
    const c = await klonla({ repo: 'sahip/proje', klonKoku: kok, calistir: g.calistir });
    expect(c).toMatchObject({ durum: 'cakisma', neden: 'gitsiz', oneriAd: 'proje-2' });
    expect(await readFile(join(kok, 'proje', 'onemli.txt'), 'utf8')).toBe('dokunma');
    expect(g.cagrilar.some(x => x[0] === '/bin/zsh')).toBe(false);

    await mkdir(join(kok, 'diger', '.git'), { recursive: true });
    uzaklar.set(join(kok, 'diger'), 'git@github.com:baska/diger.git');
    expect(await klonla({ repo: 'sahip/diger', klonKoku: kok, calistir: g.calistir })).toMatchObject({ durum: 'cakisma', neden: 'baska_repo' });

    const yeni = await klonla({ repo: 'sahip/proje', hedefAd: 'proje-2', klonKoku: kok, calistir: sahteGit(uzaklar).calistir });
    expect(yeni).toEqual({ durum: 'hazir', yol: join(kok, 'proje-2'), yeniKlon: true });
  });

  it('klonun uzak kimliği uyuşmazsa geçici silinir; geçersiz ad reddedilir', async () => {
    const kok = join(dizin, 'u');
    const r = await klonla({ repo: 'sahip/proje', klonKoku: kok, calistir: sahteGit(new Map(), { yanlisUzak: true }).calistir });
    expect(r.durum).toBe('klon_hatasi');
    expect(await readdir(kok)).toEqual([]);
    expect((await klonla({ repo: 'sahip/proje', hedefAd: '..', klonKoku: kok, calistir: sahteGit(new Map()).calistir })).durum).toBe('klon_hatasi');
  });
});

describe('kusur 15: SSH takma adlı remote', () => {
  it('git@github-ark: ve ssh://git@github.com-x/ biçimleri tanınır; noktalı kurumsal sunucu tanınmaz', () => {
    expect(repoKimligiCoz('git@github-ark:ark/ark-web.git')).toBe('ark/ark-web');
    expect(repoKimligiCoz('ssh://git@github.com-ark/ark/ark-web')).toBe('ark/ark-web');
    expect(repoKimligiCoz('git@github-ent.sirket.com:ark/ark-web.git')).toBeNull();
  });
});

describe('bulgu 8: SSH takma adı hedefi doğrulanmadan GitHub sayılmaz', () => {
  async function takmaAdliKlasor(alt: string, url: string): Promise<{ kok: string; uzaklar: Map<string, string> }> {
    const kok = join(dizin, alt);
    await mkdir(join(kok, 'ark-web', '.git'), { recursive: true });
    return { kok, uzaklar: new Map([[join(kok, 'ark-web'), url]]) };
  }

  it('kurumsal sunucuya çözülen takma ad altında aynı owner/repo: klasör çakışması (mevcut kod kabul edilmez)', async () => {
    const { kok, uzaklar } = await takmaAdliKlasor('kurum', 'git@github-kurum:ark/ark-web.git');
    const g = sahteGit(uzaklar, { sshHost: { 'github-kurum': 'git.sirket.com' } });
    expect(await klonla({ repo: 'ark/ark-web', klonKoku: kok, calistir: g.calistir }))
      .toMatchObject({ durum: 'cakisma', neden: 'takma_ad_dogrulanamadi', oneriAd: 'ark-web-2' });
    expect(g.cagrilar).toContainEqual(['/usr/bin/ssh', '-G', 'github-kurum']);
  });

  it('ssh -G çözemezse de çakışma; github.com\'a çözülen takma ad aynı klasörü yeniden kullanır', async () => {
    const a = await takmaAdliKlasor('cozulemez', 'git@github-ark:ark/ark-web.git');
    expect(await klonla({ repo: 'ark/ark-web', klonKoku: a.kok, calistir: sahteGit(a.uzaklar).calistir }))
      .toMatchObject({ durum: 'cakisma', neden: 'takma_ad_dogrulanamadi' });
    const b = await takmaAdliKlasor('dogru', 'ssh://git@github.com-ark/ark/ark-web');
    expect(await klonla({ repo: 'ark/ark-web', klonKoku: b.kok, calistir: sahteGit(b.uzaklar, { sshHost: { 'github.com-ark': 'github.com' } }).calistir }))
      .toEqual({ durum: 'hazir', yol: join(b.kok, 'ark-web'), yeniKlon: false });
  });
});
