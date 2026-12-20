// L2a baslat/ birim regresyonları (D6 bulguları): hesap dizini sabitleme (adaptorler.ts:109),
// artefakt adayları (m3.ts:145), panel adresi (m3.ts:71), özellik yoklaması (m3.ts:185), atıf izi
// (m3.ts:128), kapanış iptali (izlenen.ts:25), kasa açılış kuralı ve sahne kayıt modu süzgeci.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { OfisYamlSemasi, type KosuTanimi, type OfisYaml } from '@ofis/contracts';
import { kosuHesapDizini } from '../../src/baslat/adaptorler.js';
import { artefaktAdaylari, kosuArtefaktAdaylari } from '../../src/baslat/artefaktAday.js';
import { iptalliGh, KapanisHatasi, SurenIsler } from '../../src/baslat/izlenen.js';
import { kasaGerekliMi } from '../../src/baslat/kasa.js';
import { m3Kur } from '../../src/baslat/m3.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { coolifyPanelUrl, isBildirimiBekliyor, m5Kur } from '../../src/baslat/m5.js';
import { codexOzellikleriAyristir, ozellikYoklayiciKur } from '../../src/baslat/ozellikYoklama.js';
import { kisiselSuz } from '../../src/baslat/sahne.js';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { varsayilanGhCalistirici } from '../../src/github/ghIstemci.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { commitAt, depoKur, git, kumKur, temelOrtam } from '../git/yardimci.js';

vi.setConfig({ testTimeout: 30_000 });
const kok = mkdtempSync(join(tmpdir(), 'obb-'));
afterAll(() => rmSync(kok, { recursive: true, force: true }));

function yaml(ek: Record<string, unknown> = {}): OfisYaml {
  return OfisYamlSemasi.parse({ surum: 4, ofis: { ad: 'T' }, kurumlar: { meanval: { ad: 'M' }, kisisel: { ad: 'K' } }, ...ek });
}

describe('kosuArtefaktAdaylari (D7 m3.ts:158)', () => {
  const t = (cwd: string): KosuTanimi => ({
    runId: 'r1', calisanId: 'c', hesapId: 'h', cwd, ekDizinler: [], model: 'm', erisim: 'tam', kalkan: true,
    prompt: 'p', ekTalimat: '', tavan: { maxTurns: 1, zamanAsimiDk: 1 },
  });
  it('dosya olayı varsa kullanıcının aynı pencerede güncellediği görsel aday olmaz; oturum dizini eklenir', async () => {
    const proje = join(kok, 'sahiplik');
    const ev = join(kok, 'ev');
    const brain = join(ev, '.gemini', 'antigravity-cli', 'brain', 'oturum-1');
    mkdirSync(join(proje, 'public'), { recursive: true });
    mkdirSync(brain, { recursive: true });
    mkdirSync(join(ev, '.gemini', 'antigravity-cli', 'brain', 'baska'), { recursive: true });
    for (const ad of ['kosu.png', 'kullanici.png']) writeFileSync(join(proje, 'public', ad), 'x');
    writeFileSync(join(brain, 'cikti.png'), 'x');
    writeFileSync(join(ev, '.gemini', 'antigravity-cli', 'brain', 'baska', 'eski.png'), 'x');
    const pencere = { baslangicMs: Date.now() - 1000, bitisMs: Date.now() + 60_000 };
    const codex = await kosuArtefaktAdaylari('codex', t(proje), pencere, { degisenYollar: ['public/kosu.png'] }, ev);
    expect(codex).toEqual({ adaylar: [join(proje, 'public', 'kosu.png')], kokler: [proje] });
    const agy = await kosuArtefaktAdaylari('agy', t(proje), pencere, { oturumId: 'oturum-1' }, ev);
    expect(agy.kokler).toEqual([proje, brain]);
    expect(agy.adaylar).toContain(join(brain, 'cikti.png'));
    expect(agy.adaylar.some((y) => y.includes('baska'))).toBe(false);
    expect((await kosuArtefaktAdaylari('agy', t(proje), pencere, { oturumId: '../x' }, ev)).kokler).toEqual([proje]);
  });
});

describe('kosuHesapDizini (D6 adaptorler.ts:109)', () => {
  const dizin = join(kok, 'hesap-ek1');
  mkdirSync(dizin);
  const veri = yaml({
    hesaplar: [
      { id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' },
      { id: 'claude-ek1', saglayici: 'claude', home: dizin },
      { id: 'claude-ek2', saglayici: 'claude', home: join(kok, 'yok') },
    ],
  });
  it('varsayılan hesap → env yok; ek hesap → kendi dizini', () => {
    expect(kosuHesapDizini(veri, 'claude-ana')).toBeUndefined();
    expect(kosuHesapDizini(veri, 'claude-ek1')).toBe(dizin);
  });
  it('kaldırılmış hesap ya da kullanılamayan dizin varsayılana düşmez, açık hata verir', () => {
    expect(() => kosuHesapDizini(veri, 'claude-silindi')).toThrow(/yapılandırmada yok/);
    expect(() => kosuHesapDizini(veri, 'claude-ek2')).toThrow(/kullanılamıyor/);
  });
});

describe('artefaktAdaylari (D6 m3.ts:145)', () => {
  it('.git/node_modules/derleme dizinleri gezilmez; yalnız pencerede değişen çıktı türleri aday olur', async () => {
    const proje = join(kok, 'proje');
    const pencere = { baslangicMs: Date.now() - 1000, bitisMs: Date.now() + 60_000 };
    for (const d of ['.git/objects', 'node_modules/x', '.next/static/media', 'public']) mkdirSync(join(proje, d), { recursive: true });
    for (let i = 0; i < 600; i++) writeFileSync(join(proje, 'node_modules/x', `f${i}.png`), 'x');
    writeFileSync(join(proje, '.next/static/media/derleme.png'), 'x');
    writeFileSync(join(proje, '.git/objects/a.png'), 'x');
    writeFileSync(join(proje, 'public/hero.png'), 'x');
    writeFileSync(join(proje, 'public/not.txt'), 'x');
    writeFileSync(join(proje, 'public/eski.png'), 'x');
    utimesSync(join(proje, 'public/eski.png'), new Date(0), new Date(0));
    expect(await artefaktAdaylari(proje, pencere)).toEqual([join(proje, 'public/hero.png')]);
  });
});

describe('coolifyPanelUrl (D6 m3.ts:71)', () => {
  const veri = yaml({
    ortamlar: { coolify: [{ id: 'ana', kurum: 'meanval', url: 'https://coolify.example.com', sir: 'ofis.coolify.ana' }] },
    projeler: { site: { kurum: 'meanval', canli: { coolify: { panel: 'ana', uuid: 'u1' } } } },
  });
  it('hedef panel kimliği ya da projenin paneli; bilinmeyen → undefined', () => {
    expect(coolifyPanelUrl(veri, 'ana', null)).toBe('https://coolify.example.com/');
    expect(coolifyPanelUrl(veri, 'deploy-hedefi', 'site')).toBe('https://coolify.example.com/');
    expect(coolifyPanelUrl(veri, 'deploy-hedefi', null)).toBeUndefined();
    expect(coolifyPanelUrl(null, 'ana', null)).toBeUndefined();
  });
});

describe('ozellikYoklayiciKur (D6 m3.ts:185)', () => {
  it('codex: features list + --version + --help; prompt yok; agy bin yok/runtime yok → null', async () => {
    expect(codexOzellikleriAyristir('image_generation   stable   true\nweb_search  beta  false\n')).toEqual(['image_gen']);
    expect(codexOzellikleriAyristir('image_generation stable false')).toEqual([]);
    const cagrilar: string[][] = [];
    const yokla = ozellikYoklayiciKur({ binler: { codex: '/opt/codex' } }, async (_bin, args) => {
      cagrilar.push([...args]);
      if (args[0] === '--version') return { kod: 0, cikti: 'codex-cli 0.130.0' };
      if (args[0] === '--help') return { kod: 0, cikti: '--search  Enable live web search' };
      return { kod: 0, cikti: 'image_generation stable true\ncomputer_use stable false' };
    }, kok);
    expect(await yokla('codex')).toMatchObject({
      surum: '0.130.0', ozellikler: expect.arrayContaining(['image_gen', 'web_search']),
      denetlenen: expect.arrayContaining(['image_gen', 'computer_use', 'web_search']),
    });
    expect(cagrilar).toEqual([['features', 'list'], ['--version'], ['--help']]);
    expect(await yokla('agy')).toBeNull();
    expect(await ozellikYoklayiciKur(null)('codex')).toBeNull();
  });
});

describe('kasa ve sahne kuralları', () => {
  it('kasa: kişisel modül ya da abonelik bayrağı (lead kararı b)', () => {
    expect(kasaGerekliMi(yaml())).toBe(false);
    expect(kasaGerekliMi(yaml({ abonelik: { etkin: true } }))).toBe(true);
    expect(kasaGerekliMi(yaml({ abonelik: { etkin: false } }))).toBe(false);
    expect(kasaGerekliMi(yaml({ kisisel: { finans: { etkin: true } } }))).toBe(true);
  });
  it('kayıt modu süzgeci kişisel kurumu, odasını, çalışanını ve projesini çıkarır', () => {
    const g = kisiselSuz({
      kurumlar: [{ id: 'meanval', ad: 'M' }, { id: 'kisisel', ad: 'K' }],
      odalar: [{ id: 'o1', ad: 'Satış' }, { id: 'ev', ad: 'Ev', kurum: 'kisisel' }],
      calisanlar: [{ id: 'c1', oda: 'o1' }, { id: 'asistan', oda: 'ev' }],
      projeler: [{ id: 'p1', kurum: 'meanval', durum: 'aktif' }, { id: 'p2', kurum: 'kisisel', durum: 'aktif' }],
    });
    expect(g).toEqual({
      kurumlar: [{ id: 'meanval', ad: 'M' }], odalar: [{ id: 'o1', ad: 'Satış' }],
      calisanlar: [{ id: 'c1', oda: 'o1' }], projeler: [{ id: 'p1', kurum: 'meanval', durum: 'aktif' }],
    });
  });
});

describe('kapanış iptali (D6 izlenen.ts:25)', () => {
  it('kapanışta yeni iş reddedilir; bekleme dolunca süren gh çağrısı iptal edilir', async () => {
    const suren = new SurenIsler();
    let cagri = 0;
    const gh = iptalliGh(() => { cagri++; return new Promise(() => undefined); }, suren.sinyal);
    const is = suren.izle(() => gh(['api', 'user']));
    const sonuc = is.catch((h: unknown) => h);
    const t0 = Date.now();
    expect(await suren.kapat(50, 50)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(await sonuc).toBeInstanceOf(KapanisHatasi);
    await expect(suren.izle(() => Promise.resolve(1))).rejects.toBeInstanceOf(KapanisHatasi);
    await expect(gh(['api', 'user'])).rejects.toBeInstanceOf(KapanisHatasi);
    expect(cagri).toBe(1);
  });
});

describe('görev bitiş bildirimi tam tikten bağımsız (D7 index.ts:283)', () => {
  it('çalışma/Coolify yokken de yeni gorev.bitti olayı bildirim tikine girer (süreçsiz)', async () => {
    const db = dbAc(':memory:');
    migrationUygula(db);
    const imlec = () => db.get<{ t: number }>("SELECT observed_at AS t FROM env_snapshot WHERE kind = 'm5_bildirim' AND target = 'is_imleci'")?.t;
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const yazici = new OlayYazici(db, { araMs: 1, hataOlunca: () => undefined });
      const m5 = m5Kur({
        db, sunucu: { metotKaydet: () => undefined } as never, yazici, etkin: () => null, kosularDizini: join(kok, 'kosular'),
        ofisYamlYolu: join(kok, 'ofis.yaml'), sirOku: () => null,
        bildirim: { depo: {} as never, politika: { izin: () => null } as never, yazici }, dikis: {},
      });
      const durdur = m5.tikBaslat(() => false);
      expect(isBildirimiBekliyor(db)).toBe(false);
      db.run("INSERT INTO event(ts, type, payload) VALUES (1, 'gorev.bitti', '{\"gorevId\":\"g1\"}')");
      expect(isBildirimiBekliyor(db)).toBe(true);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(imlec()).toBeGreaterThan(0);
      expect(isBildirimiBekliyor(db)).toBe(false);
      await durdur();
      yazici.kapat();
    } finally {
      vi.useRealTimers();
      db.kapat();
    }
  });
});

describe('kapanışta gh alt süreci (W8b GhCalistirici iptali)', () => {
  it('iptal sinyali varsayılan çalıştırıcıya geçer; gh süreci öldürülür', async () => {
    const betik = join(kok, 'sahte-gh');
    const pidDosyasi = join(kok, 'gh.pid');
    writeFileSync(betik, `#!/bin/sh\necho $$ > '${pidDosyasi}'\nexec sleep 30\n`, { mode: 0o700 });
    const suren = new SurenIsler();
    const gh = iptalliGh(varsayilanGhCalistirici(betik), suren.sinyal);
    const is = suren.izle(() => gh(['api', 'user'])).catch((h: unknown) => h);
    // Kabuk dosyayı önce boş açar: varlık değil, okunabilir pid beklenir (boş içerik → pid 0 = süreç grubu).
    // Yük altında sh başlatması 1 sn'yi aşabilir; bekleme payı geniş tutulur.
    const pid = await vi.waitFor(() => {
      expect(existsSync(pidDosyasi)).toBe(true);
      const deger = Number(readFileSync(pidDosyasi, 'utf8').trim());
      expect(deger).toBeGreaterThan(1);
      return deger;
    }, { timeout: 10_000, interval: 20 });
    expect(await suren.kapat(20, 1000)).toBe(false);
    expect(await is).toBeInstanceOf(KapanisHatasi);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 10_000, interval: 20 });
  });
});

describe('atıf izi kalkandan bağımsız (D6 m3.ts:128)', () => {
  it('kalkan kapalı koşuda AI atıflı commit → run.attribution_hit olayı + koşu satırı', async () => {
    const kum = kumKur('obb-atif-');
    const env = temelOrtam(kum);
    const depo = depoKur(kum, 'depo', env);
    commitAt(depo, 'a.txt', 'feat: ilk', env);
    const veriDizini = join(kok, 'veri');
    mkdirSync(veriDizini);
    const db = dbAc(join(veriDizini, 'ofis.db'));
    migrationUygula(db);
    const yazici = new OlayYazici(db);
    db.exec(`INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('g1', 1, 'kullanici', 'p', 'c1', 'suruyor');
      INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s1', 'g1', 0, 'c1', 'p', 'suruyor');
      INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
        VALUES ('k1', 's1', 1, 'claude', 'claude-ana', '${depo}', 'h', 'calisiyor');`);
    const m3 = m3Kur({
      db, yazici, yollar: { veri: veriDizini, hostSock: join(veriDizini, 's.sock'), gitKanca: join(veriDizini, 'kanca'), ofisYaml: join(veriDizini, 'ofis.yaml') },
      sunucu: { kancaTokenUret: () => 'x', kancaTokenIptal: () => undefined, metotKaydet: () => undefined, kayitModu: new KayitModu() },
      etkin: () => null, kayitModuAcik: () => false, log: () => undefined,
    });
    const t = {
      runId: 'k1', calisanId: 'c1', hesapId: 'claude-ana', cwd: depo, ekDizinler: [], model: 'sonnet', erisim: 'tam',
      kalkan: false, prompt: 'p', ekTalimat: '', tavan: { maxTurns: 1, zamanAsimiDk: 1 },
    } satisfies KosuTanimi;
    try {
      await m3.kancalar.once?.(t);
      commitAt(depo, 'b.txt', 'feat: ikinci\n\nCo-Authored-By: Gemini <noreply@google.com>', env);
      await m3.kancalar.sonra?.(t, { durum: 'tamam', rapor: '' } as Parameters<NonNullable<typeof m3.kancalar.sonra>>[1]);
      expect(db.get('SELECT attribution_hit FROM run WHERE id = ?', 'k1')).toEqual({ attribution_hit: 1 });
      const olay = db.get<{ payload: string }>("SELECT payload FROM event WHERE type = 'run.attribution_hit'");
      expect(JSON.parse(olay?.payload ?? '{}')).toMatchObject({ runId: 'k1', commitSayisi: 1 });
      expect(git(depo, ['log', '--oneline'], env).trim().split('\n')).toHaveLength(2);
    } finally {
      await m3.kapat();
      yazici.kapat();
      db.kapat();
      rmSync(kum.kok, { recursive: true, force: true });
    }
  });
});
