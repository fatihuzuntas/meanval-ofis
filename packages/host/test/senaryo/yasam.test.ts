// Senaryo PLT-07, PLT-09, KIS-04, KIS-05: host yaşam döngüsü (sürüm, sürüm düşürme, sinyal), Google bağlantısının
// kaldırılması ve kasa anahtarı okunamazken kişisel yüz. Gerçek `hostBaslat` + soket ya da sahte dikişler; ağ yok.
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MetodSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { dbAc } from '../../src/db.js';
import { GoogleApi } from '../../src/google/api.js';
import { GoogleOAuth } from '../../src/google/oauth.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { takvimServisiKur } from '../../src/kisisel/takvim/servis.js';
import { cliCalistir, dosyaSurumu, HOST_SURUMU, hostBaslat, type CalisanHost } from '../../src/main.js';
import { MIGRATIONLAR, migrationUygula } from '../../src/migrations/index.js';
import { yollariBelirle } from '../../src/yollar.js';
import { googleKur, ISTEMCI_ID, kasaErisimiKur, SahteEventKit, tarayiciDonusu } from '../kisisel/takvim/kurulum.js';
import { baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from '../entegrasyon/yardimci.js';

vi.setConfig({ testTimeout: 60_000 });

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'sya-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

type Sonuc = Record<string, unknown>;
// printf 'alt/a.js\0x\0main.js\0abc\0' | shasum -a 256
const DIST_SURUM_VEKTORU = 'icerik-2ef199854404ae96';
// printf 'alt/a.js\0x\0main.js\0abc\0@ofis/contracts/index.js\0c\0' | shasum -a 256
const WORKSPACE_SURUM_VEKTORU = 'icerik-a1101730ce6f9f38';
const kod = (r: Sonuc): unknown => (r['hata'] as { kod?: string } | undefined)?.kod;

describe('PLT-07 host sürümü, sürüm düşürme, geliştirme/üretim ayrımı', () => {
  it('kusur 30: host gerçek derleme sürümünü (giriş dosyası özeti) el sıkışmada bildirir', async () => {
    const giris = fileURLToPath(new URL('../../src/main.ts', import.meta.url));
    const ozet = createHash('sha256').update(await readFile(giris)).digest('hex').slice(0, 16);
    expect(HOST_SURUMU).toBe(`icerik-${ozet}`);
    expect(HOST_SURUMU).not.toBe('0.0.0');
    // Biçim masaüstü `hostGirisSurumu` ile aynı sabit vektör (apps/desktop/test/hostBaslatici.test.ts).
    const dosya = join(kok, 'giris.mjs');
    await import('node:fs/promises').then((f) => f.writeFile(dosya, 'abc'));
    expect(dosyaSurumu(dosya)).toBe('icerik-ba7816bf8f01cfea');
    expect(dosyaSurumu(join(kok, 'yok.mjs'))).toBeNull();

    // F8: tsc çıktısında (geliştirme, `.js` girişi) sürüm tüm dist `.js` ağacını yansıtır; paket/, .d.ts, .map girmez.
    const dist = join(kok, 'dist');
    const yaz = async (yol: string, icerik: string): Promise<void> => {
      await mkdir(join(dist, yol, '..'), { recursive: true });
      await writeFile(join(dist, yol), icerik);
    };
    await yaz('main.js', 'abc');
    await yaz('alt/a.js', 'x');
    await yaz('alt/a.d.ts', 'yok sayılır');
    await yaz('alt/a.js.map', 'yok sayılır');
    await yaz('paket/host.mjs', 'yok sayılır');
    // Sabit vektör: apps/desktop/test/hostBaslatici.test.ts ile aynı.
    expect(dosyaSurumu(join(dist, 'main.js'))).toBe(DIST_SURUM_VEKTORU);
    await yaz('alt/a.js', 'y');
    expect(dosyaSurumu(join(dist, 'main.js'))).not.toBe(DIST_SURUM_VEKTORU);
    await yaz('alt/a.js', 'x');
    await yaz('paket/host.mjs', 'değişti');
    await yaz('alt/a.d.ts', 'değişti');
    expect(dosyaSurumu(join(dist, 'main.js'))).toBe(DIST_SURUM_VEKTORU);

    const k = await kurulumHazirla(kok, (p) => `surum: 4\nofis: {ad: T}\nkurumlar: {meanval: {ad: M}}\nprojeler: {p: {kurum: meanval, yol: ${p}}}\n`);
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    const cagir = await baglan(host, temizlik);
    expect(await cagir('ofis.durum', {})).toMatchObject({ ok: true, result: { hostVersion: HOST_SURUMU } });
  });

  // Fable dalga 6 bulgu 6: geliştirmede host'un yüklediği `@ofis/*` dist ağaçları da sürüme girer.
  it('F8: geliştirme sürümü workspace bağımlılıklarının dist `.js` ağacını da kapsar', async () => {
    const paketKok = join(kok, 'host');
    const yaz = async (yol: string, icerik: string): Promise<void> => {
      await mkdir(join(paketKok, yol, '..'), { recursive: true });
      await writeFile(join(paketKok, yol), icerik);
    };
    await yaz('dist/main.js', 'abc');
    await yaz('dist/alt/a.js', 'x');
    await yaz('package.json', JSON.stringify({ dependencies: { '@ofis/contracts': 'workspace:*', zod: '^4' } }));
    await yaz('node_modules/@ofis/contracts/dist/index.js', 'c');
    await yaz('node_modules/@ofis/contracts/dist/index.d.ts', 'yok sayılır');
    await yaz('node_modules/zod/dist/index.js', 'yok sayılır');
    const giris = join(paketKok, 'dist', 'main.js');
    // Sabit vektör: apps/desktop/test/hostBaslatici.test.ts ile aynı.
    expect(dosyaSurumu(giris)).toBe(WORKSPACE_SURUM_VEKTORU);
    await yaz('node_modules/@ofis/contracts/dist/index.js', 'd');
    expect(dosyaSurumu(giris)).not.toBe(WORKSPACE_SURUM_VEKTORU);
    await yaz('node_modules/@ofis/contracts/dist/index.js', 'c');
    await yaz('node_modules/zod/dist/index.js', 'değişti');
    expect(dosyaSurumu(giris)).toBe(WORKSPACE_SURUM_VEKTORU);
  });

  it('yeni şemalı ofis.db ile eski host iz bırakmadan reddeder; kayıt modu ezilmez, tekrar denemede de aynı', async () => {
    const veri = join(kok, 'veri');
    const y = yollariBelirle({ veri });
    await import('../../src/yollar.js').then((m) => m.ozelDizinHazirla(veri));
    const db = dbAc(y.ofisDb);
    migrationUygula(db);
    db.run('INSERT INTO kayit_modu(id, acik, rev) VALUES (1, 1, 7) ON CONFLICT(id) DO UPDATE SET acik = 1, rev = 7');
    db.exec(`PRAGMA user_version = ${MIGRATIONLAR.length + 1}`);
    db.kapat();
    for (let deneme = 0; deneme < 2; deneme++) {
      await expect(hostBaslat({ veri })).rejects.toThrow(/bu host'tan yeni/);
      for (const iz of [y.hostToken, y.hostSock, y.hostPid]) expect(existsSync(iz)).toBe(false);
    }
    const sonra = dbAc(y.ofisDb);
    expect(sonra.get('SELECT acik, rev FROM kayit_modu WHERE id = 1')).toEqual({ acik: 1, rev: 7 });
    expect(sonra.get<{ user_version: number }>('PRAGMA user_version')?.user_version).toBe(MIGRATIONLAR.length + 1);
    sonra.kapat();
  });

  it('kusur 41: sözleşmedeki her metot üretim host’unda kayıtlı (kaydı olmayan metot sözleşmede kalmaz)', async () => {
    const kayitli = new Set<string>();
    const orijinal = IpcSunucusu.prototype.metotKaydet;
    const casus = vi.spyOn(IpcSunucusu.prototype, 'metotKaydet').mockImplementation(function (this: IpcSunucusu, ...a) {
      kayitli.add(a[0]);
      return orijinal.apply(this, a);
    });
    try {
      const k = await kurulumHazirla(kok, (p) => `surum: 4\nofis: {ad: T}\nkurumlar: {meanval: {ad: M}}\nprojeler: {p: {kurum: meanval, yol: ${p}}}\n`);
      await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    } finally {
      casus.mockRestore();
    }
    expect(MetodSemasi.options.filter((m) => !kayitli.has(m))).toEqual([]);
  });

  it('geliştirme ve üretim varsayılan olarak ayrı veri dizini, soket ve token kullanır', () => {
    const ortam = {};
    const uretim = yollariBelirle({ ev: kok, ortam });
    const gelistirme = yollariBelirle({ ev: kok, ortam, gelistirme: true });
    expect(gelistirme.veri).not.toBe(uretim.veri);
    expect(gelistirme.hostToken).not.toBe(uretim.hostToken);
    expect(gelistirme.hostSock).not.toBe(uretim.hostSock);
  });
});

/** Sahte süreç: sinyal dinleyicileri `once` ile, çıkış kodu kaydedilir. */
function sahteSurec() {
  const sinyaller = new EventEmitter();
  const cikislar: number[] = [];
  return { sinyaller, cikislar, sinyal: (ad: 'SIGTERM' | 'SIGINT', fn: () => void) => void sinyaller.once(ad, fn), cik: (k: number) => void cikislar.push(k) };
}

describe('PLT-09 kapanış: açılış sırasında SIGTERM', () => {
  it('kusur 44: açılış sürerken gelen SIGTERM kaybolmaz; açılış bitince düzenli kapanış ve çıkış 0', async () => {
    const s = sahteSurec();
    let ac: (h: CalisanHost) => void = () => undefined;
    const kapat = vi.fn(async () => undefined);
    const calisma = cliCalistir({
      argv: [], nodeSurumu: '24.1.0', sinyal: s.sinyal, cik: s.cik, hata: () => undefined,
      baslat: () => new Promise<CalisanHost>((coz) => { ac = coz; }),
    });
    await new Promise((coz) => setTimeout(coz, 10));
    // Açılış sırasında dinleyici kurulu olmalı (yoksa gerçek süreç varsayılan ölümle temizliksiz çıkar).
    expect(s.sinyaller.listenerCount('SIGTERM')).toBe(1);
    s.sinyaller.emit('SIGTERM');
    expect(kapat).not.toHaveBeenCalled();
    ac({ kapat, kapanisAsamasi: () => null, servisler: { orkestra: { aktifSayisi: 0 } }, yollar: { hostSock: '/yok' } } as unknown as CalisanHost);
    await calisma;
    await vi.waitFor(() => expect(s.cikislar).toEqual([0]));
    expect(kapat).toHaveBeenCalledTimes(1);
  });

  it('gerçek host: SIGTERM sonrası token, soket ve pid dosyaları silinir', async () => {
    const s = sahteSurec();
    const veri = join(kok, 'veri');
    await cliCalistir({
      argv: ['--veri-dizini', veri], nodeSurumu: '24.1.0', sinyal: s.sinyal, cik: s.cik, hata: () => undefined,
      baslat: (sec) => hostBaslat({ ...sec, yapilandirma: undefined } as never),
    });
    const y = yollariBelirle({ veri });
    expect(existsSync(y.hostToken)).toBe(true);
    s.sinyaller.emit('SIGTERM');
    await vi.waitFor(() => expect(s.cikislar).toEqual([0]));
    for (const iz of [y.hostToken, y.hostSock, y.hostPid]) expect(existsSync(iz)).toBe(false);
  });
});

/** Yenileme isteğini askıda tutan ve her yenilemede yeni (dönüşümlü) yenileme jetonu döndüren ağ. */
function askidaAg(gercek: FetchSarmal) {
  let birak: () => void = () => undefined;
  const d = { askida: false, kapi: null as Promise<void> | null, birak: () => birak() };
  const ag = {
    hedefTemelUrl: (h: string) => gercek.hedefTemelUrl(h),
    cagir: async (url: string, o: { govde?: string }) => {
      const yenileme = new URLSearchParams(o.govde ?? '').get('grant_type') === 'refresh_token';
      if (yenileme && d.kapi !== null) { d.askida = true; await d.kapi; }
      const y = await gercek.cagir(url, o as never);
      if (!yenileme) return y;
      return Response.json({ ...(await y.json() as object), refresh_token: '1//DONUSUMLU-YENI-JETON' });
    },
  } as unknown as FetchSarmal;
  return { ag, d, kilitle: () => { d.kapi = new Promise<void>((c) => { birak = c; }); } };
}

describe('KIS-04 Google bağlantısı kaldırılırken süren senkron', () => {
  async function kur() {
    let an = Date.parse('2026-11-23T06:00:00Z');
    const g = await googleKur(() => an);
    const a = askidaAg(g.sahte.ag());
    const oauth = new GoogleOAuth({ ag: a.ag, sirlar: g.sirlar, istemciId: () => ISTEMCI_ID, simdi: () => an });
    const kasa = kasaErisimiKur(join(kok, 'kisisel.db'));
    const ek = new SahteEventKit();
    ek.durum = 'izin_yok';
    const servis = takvimServisiKur({
      kasa: () => kasa, ayar: () => ({ etkin: true }), eventKit: ek.calistir, macAcikMi: () => true,
      google: { oauth, api: new GoogleApi(a.ag, oauth), sirlar: g.sirlar }, simdi: () => an, log: () => undefined,
    });
    temizlik.push(async () => { await servis.kapat(); kasa.db.kapat(); await g.sahte.kapat(); });
    const { url } = await servis.googleBaglan();
    await tarayiciDonusu(url);
    await vi.waitFor(() => expect(servis.liste().google.baglantilar).toHaveLength(1));
    const id = servis.liste().google.baglantilar[0]?.id ?? '';
    await servis.yenile();
    return { g, a, oauth, kasa, servis, id, ilerle: (ms: number) => { an += ms; } };
  }

  it('kusur 33: kaldırma süren yenilemeden önce bitse de dönüşümlü jeton yazılmaz, erişim jetonu bellekte kalmaz', async () => {
    const t = await kur();
    t.ilerle(2 * 3600_000);
    t.a.kilitle();
    const yenile = t.servis.yenile().catch(() => undefined);
    await vi.waitFor(() => expect(t.a.d.askida).toBe(true));
    expect(t.servis.googleKaldir(t.id)).toBe(true);
    t.a.d.birak();
    await yenile;
    expect(t.g.sirlar.jetonlar.size).toBe(0);
    await expect(t.oauth.erisimJetonu(t.id)).rejects.toMatchObject({ kod: 'yeniden_baglan' });
    const tablolar = t.kasa.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'calendar_%'");
    for (const { name } of tablolar) expect(t.kasa.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${name}`)?.n).toBe(0);
  });

  it('kusur 34: jeton silinemezse bağlantı kaydı silinmez (yetim jeton yok, kaldırma yeniden denenebilir)', async () => {
    const t = await kur();
    const sil = vi.spyOn(t.g.sirlar, 'jetonSil').mockImplementationOnce(() => { throw new Error('Keychain kilitli'); });
    expect(() => t.servis.googleKaldir(t.id)).toThrow();
    expect(sil).toHaveBeenCalledTimes(1);
    expect(t.servis.liste().google.baglantilar.map((b) => b.id)).toEqual([t.id]);
    expect(t.g.sirlar.jetonlar.size).toBe(1);
    expect(t.servis.googleKaldir(t.id)).toBe(true);
    expect(t.g.sirlar.jetonlar.size).toBe(0);
    expect(t.servis.liste().google.baglantilar).toEqual([]);
  });
});

describe('KIS-05 kasa anahtarı okunamıyor', () => {
  const yaml = (p: string): string => `surum: 4
ofis: {ad: Test Ofis}
kurumlar: {meanval: {ad: Meanval}, kisisel: {ad: Kişisel}}
projeler: {crm-vitrin: {kurum: meanval, durum: aktif, yol: ${p}}}
telegram: {etkin: false}
kisisel:
  takvim: {etkin: true}
  notlar: {etkin: true}
  finans: {etkin: true}
`;

  for (const tur of ['null', 'firlatir'] as const) {
    it(`anahtar ${tur}: kişisel paneller kapalı-güvenli, sahne çalışır, kasa dosyası bayt bayt aynı`, async () => {
      const k = await kurulumHazirla(kok, yaml);
      const s = sahteleriKur();
      const temel = hostSecenekleri(k, s);
      const servis = { ...temel.servis, eventKit: async () => JSON.stringify({ surum: 1, durum: 'izin_yok' }),
        googleSirlar: { jetonOku: () => null, jetonYaz: () => undefined, jetonSil: () => undefined, istemciSirri: () => null } };
      const ilk = await hostAc({ ...temel, servis: { ...servis, kasaAnahtari: new BellekAnahtarSaglayici() } }, temizlik);
      await ilkKurulumuOnayla(await baglan(ilk, temizlik));
      await vi.waitFor(() => expect(ilk.servisler.kasa.al()?.durum).toBe('acik'), { timeout: 10_000 });
      await ilk.kapat();
      const kasaYolu = yollariBelirle({ veri: k.veri }).kisiselDb;
      const once = createHash('sha256').update(await readFile(kasaYolu)).digest('hex');

      const yaz = vi.fn();
      const anahtar = { oku: () => { if (tur === 'firlatir') throw new Error('Keychain kilitli'); return null; }, yaz };
      const host = await hostAc({ ...temel, servis: { ...servis, kasaAnahtari: anahtar } }, temizlik);
      const cagir = await baglan(host, temizlik);
      // Modül etkin ama kasa kilitli: "kapalı" değil `kasa_kilitli` (panel doğru nedeni ve çözümü gösterir).
      expect(kod(await cagir('takvim.liste', {}))).toBe('kasa_kilitli');
      expect(kod(await cagir('takvim.yenile', {}))).toBe('kasa_kilitli');
      expect(kod(await cagir('not.liste', {}))).toBe('kasa_kilitli');
      // Kişisel finans modül etkin ama kasa kilitli: içeriksiz `kasa_kilitli` (kapalı-güvenli; senaryodaki
      // `finans_kapali` modül kapalıyken döner).
      expect(kod(await cagir('kfinans.liste', { baslangic: '2026-11-01', bitis: '2026-11-30' }))).toBe('kasa_kilitli');
      expect(await cagir('kisisel.ozet', {})).not.toMatchObject({ hata: { kod: 'ic_hata' } });
      expect(await cagir('sahne.yerlesim', {})).toMatchObject({ ok: true });
      expect(await cagir('simdi.durum', {})).toMatchObject({ ok: true });
      await host.kapat();
      expect(yaz).not.toHaveBeenCalled();
      expect(createHash('sha256').update(await readFile(kasaYolu)).digest('hex')).toBe(once);
    });
  }
});
