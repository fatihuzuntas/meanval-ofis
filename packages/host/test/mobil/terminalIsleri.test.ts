// Cep `is.liste` terminal satırları ve terminal push'ları: bayrak kapalıyken yük bayt bayt aynı ve hiçbir yan etki
// yok; açıkken içeriksiz satırlar, kayıt modunda gizli satır, 30 sn onay push'u, bitiş ve kesilme push'u.
import { randomUUID } from 'node:crypto';
import type { TerminalHedef, TerminalHassasiyeti } from '@ofis/contracts';
import { IsListeYukuSemasi, MasaIsiSemasi, type MacYuk } from '@ofis/mobil-protokol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import type { KimlikCevirici } from '../../src/mobil/anliklar.js';
import type { Zamanlayici } from '../../src/mobil/baglanti.js';
import { MASA_ISLERI_GONDER, MasaIsleri } from '../../src/mobil/masaIsleri.js';
import { TERMINAL_AYRINTI_GONDER, TERMINAL_CEP_GONDER, TERMINAL_ONAY_PUSH_MS, TerminalIsleri } from '../../src/mobil/terminalIsleri.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { TerminalMobilDurumu } from '../../src/terminal/mobilDurum.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '33333333-3333-4333-8333-333333333333';
const SID = '22222222-2222-4222-8222-222222222222';
const PROJE_ADI = 'Kukla Gizli Proje Adı';
const KONU = 'Banka-Dokumu';
const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: PROJE_ADI };
const kisisel: TerminalHedef = { tur: 'kisisel', konu: KONU };
/** Eski Cep'in `is.liste` şeması (terminaller anahtarı yok). */
const EskiIsListe = z.strictObject({ tur: z.literal('is.liste'), modRev: z.int(), rev: z.int(), isler: z.array(MasaIsiSemasi) });
const kimlik: KimlikCevirici = { sun: (_t, id) => id, coz: (_t, g) => g, ad: (_t, _id, a) => a };

class ElleZamanlayici implements Zamanlayici {
  simdi = 1_000_000;
  kurulan = 0;
  #isler: { an: number; fn: () => void; iptal: boolean }[] = [];
  sonra(ms: number, fn: () => void): () => void {
    this.kurulan += 1;
    const is = { an: this.simdi + ms, fn, iptal: false };
    this.#isler.push(is);
    return () => { is.iptal = true; };
  }
  ilerle(ms: number): void {
    this.simdi += ms;
    const hazir = this.#isler.filter((i) => !i.iptal && i.an <= this.simdi);
    this.#isler = this.#isler.filter((i) => !hazir.includes(i));
    for (const i of hazir) i.fn();
  }
}

type Push = { anahtar: string; tur: 'is'; baslik: string; govde: string; etiket: string };

let db: Db;
let z0: ElleZamanlayici;
let durum: TerminalMobilDurumu;
let kayitModu: { acik: boolean; rev: number };
let pushlar: Push[];
let pushSonucu: boolean;
let pushIzni: boolean;
let gonderilen: MacYuk[];
const kapatilacak: { kapat(): void }[] = [];

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  z0 = new ElleZamanlayici();
  kayitModu = { acik: false, rev: 0 };
  pushlar = [];
  pushSonucu = true;
  pushIzni = true;
  gonderilen = [];
  durum = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => z0.simdi, acilistaKesilen: 0 });
});

afterEach(() => {
  for (const k of kapatilacak.splice(0)) k.kapat();
  db.kapat();
  TERMINAL_AYRINTI_GONDER.acik = true;
  TERMINAL_CEP_GONDER.acik = true;
  MASA_ISLERI_GONDER.acik = true;
});

function masa(terminal: TerminalMobilDurumu | undefined = durum): MasaIsleri {
  const m = new MasaIsleri({
    db, depo: { is: () => null }, kayitModu, kimlik, isTtlSaat: () => 24, rev: () => 1, saat: () => z0.simdi,
    gonder: (y) => { gonderilen.push(y); return Promise.resolve('k'); }, cihazId: () => 'cihaz', bagli: () => true,
    pushIzni: () => pushIzni, push: (d) => { pushlar.push(d); return Promise.resolve(pushSonucu); }, zamanlayici: z0,
    log: () => undefined, yanitla: null, ekler: null, ...(terminal === undefined ? {} : { terminal }),
  });
  kapatilacak.push(m);
  return m;
}

const ac = (termId = T1, hedef: TerminalHedef = proje, hassasiyet: TerminalHassasiyeti = 'is'): void => {
  durum.acildi({ termId, hedef, hassasiyet, uzaktan: true, baslangic: z0.simdi });
};
const onay = (termId = T1): void => { durum.olay(termId, { olay: 'PermissionRequest', sessionId: SID }); };
const coz = (termId = T1): void => { durum.olay(termId, { olay: 'PostToolUse', sessionId: SID }); };
const turBitir = (): void => { durum.olay(T1, { olay: 'Stop', sessionId: SID }); };
const turBaslat = (): void => { durum.olay(T1, { olay: 'UserPromptSubmit', sessionId: SID }); };
const akit = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('terminal ayrıntı bayrağı', () => {
  const adres = 'https://claude.ai/code/session_Abcd1234';

  it('kapalıyken yeni durum ve adres yükün baytlarını değiştirmez', () => {
    TERMINAL_AYRINTI_GONDER.acik = false;
    const m = masa();
    ac();
    const once = JSON.stringify(m.liste());
    durum.cikti(T1, adres.length + 1, adres + ' ');
    turBitir();
    expect(JSON.stringify(m.liste())).toBe(once);
    turBaslat();
    z0.ilerle(60_000);
    turBitir();
    expect(pushlar).toEqual([]);
  });

  it('adres yalnız gizli olmayan canlı satırda gönderilir', () => {
    TERMINAL_AYRINTI_GONDER.acik = true;
    const m = masa();
    ac();
    durum.cikti(T1, adres.length + 1, adres + ' ');
    turBitir();
    const oku = () => IsListeYukuSemasi.parse(m.liste()).terminaller?.[0];
    expect(oku()).toMatchObject({ adres, durum: 'yanitBekliyor', uzaktan: true });
    kayitModu.acik = true;
    expect(oku()).toMatchObject({ gizli: true, uzaktan: false });
    expect(oku()).not.toHaveProperty('adres');
    kayitModu.acik = false;
    new TerminalDepo(db).ekle({
      termId: T1, sessionId: SID, hedefTur: 'proje', hedefId: 'kukla', hesapId: 'claude-ana', hassasiyet: 'is',
      durum: 'bitti', baslangic: z0.simdi, bitis: z0.simdi,
    });
    durum.kapandi(T1, 'bitti', true);
    expect(oku()).toMatchObject({ durum: 'bitti', uzaktan: false });
    expect(oku()).not.toHaveProperty('adres');
  });

  it('en az 60 sn süren her tur için bir kez içeriksiz push gönderir', () => {
    TERMINAL_AYRINTI_GONDER.acik = true;
    masa();
    ac();
    z0.ilerle(59_999);
    turBitir();
    expect(pushlar).toEqual([]);
    turBaslat();
    z0.ilerle(50_000);
    onay();
    z0.ilerle(10_000);
    coz();
    turBitir();
    turBitir();
    expect(pushlar).toEqual([expect.objectContaining({ baslik: `${PROJE_ADI}: Claude bitirdi`, govde: '' })]);
    turBaslat();
    z0.ilerle(60_000);
    turBitir();
    expect(pushlar).toHaveLength(2);
    expect(pushlar[0]?.anahtar).not.toBe(pushlar[1]?.anahtar);
    turBaslat();
    kayitModu.acik = true;
    z0.ilerle(60_000);
    turBitir();
    expect(pushlar).toHaveLength(2);
  });
});

describe('bayrak kapalı', () => {
  beforeEach(() => { TERMINAL_CEP_GONDER.acik = false; });
  it('liste terminal kaynağı verilmemiş hâlle bayt bayt aynı; eski şema geçer; yan etki yok', async () => {
    db.run(`INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES ('g1', ?, 'kullanici', 'iş', 'gm', 'suruyor', 'is')`, z0.simdi);
    const m = masa();
    ac();
    onay();
    const yuk = m.liste();
    expect(JSON.stringify(yuk)).toBe(JSON.stringify(masa(undefined).liste()));
    expect('terminaller' in yuk).toBe(false);
    expect(EskiIsListe.safeParse(yuk).success).toBe(true);
    z0.ilerle(60_000);
    durum.kapandi(T1, 'bitti', false);
    await akit();
    expect(pushlar).toEqual([]);
    expect(z0.kurulan).toBe(0);
  });

  it('MASA_ISLERI_GONDER kapalıyken terminal bayrağı açık olsa da anahtar yok', () => {
    TERMINAL_CEP_GONDER.acik = true;
    MASA_ISLERI_GONDER.acik = false;
    const m = masa();
    ac();
    expect('terminaller' in m.liste()).toBe(false);
    expect(z0.kurulan).toBe(0);
  });
});

describe('bayrak açık', () => {
  beforeEach(() => { TERMINAL_CEP_GONDER.acik = true; });

  it('boş terminaller bile eski şemayı kırar (belgeleyici)', () => {
    const yuk = masa().liste();
    expect(yuk.terminaller).toEqual([]);
    expect(EskiIsListe.safeParse(yuk).success).toBe(false);
  });

  it('yeni şema geçer; durumlar ve uzaktan doğru; değişim listeyi tetikler', () => {
    const m = masa();
    ac(T1);
    ac(T2, kisisel);
    onay(T2);
    expect(z0.kurulan).toBeGreaterThan(0);
    const yuk = IsListeYukuSemasi.parse(m.liste());
    expect(yuk.terminaller).toEqual(expect.arrayContaining([
      { termId: T1, durum: 'calisiyor', gizli: false, hedefTur: 'proje', projeId: 'kukla', uzaktan: true, olusturuldu: 1_000_000, guncellendi: 1_000_000 },
      { termId: T2, durum: 'onayBekliyor', gizli: false, hedefTur: 'kisisel', uzaktan: true, olusturuldu: 1_000_000, guncellendi: 1_000_000 },
    ]));
    // Servis kapanışta DB'yi önce yazar, sonra dinleyiciye bildirir.
    new TerminalDepo(db).ekle({
      termId: T1, sessionId: SID, hedefTur: 'proje', hedefId: 'kukla', hesapId: 'claude-ana', hassasiyet: 'is', durum: 'bitti',
      baslangic: z0.simdi, bitis: z0.simdi,
    });
    durum.kapandi(T1, 'bitti', true);
    const son = IsListeYukuSemasi.parse(m.liste()).terminaller?.find((t) => t.termId === T1);
    expect(son).toMatchObject({ durum: 'bitti', uzaktan: false });
  });

  it('kayıt modunda satır içeriksiz, uzaktan false; push yok', async () => {
    const m = masa();
    ac();
    kayitModu.acik = true;
    onay();
    const [satir] = IsListeYukuSemasi.parse(m.liste()).terminaller ?? [];
    expect(Object.keys(satir ?? {}).sort()).toEqual(['durum', 'gizli', 'guncellendi', 'olusturuldu', 'termId', 'uzaktan']);
    expect(satir).toMatchObject({ gizli: true, uzaktan: false, durum: 'onayBekliyor' });
    z0.ilerle(TERMINAL_ONAY_PUSH_MS);
    durum.kapandi(T1, 'bitti', false);
    await akit();
    expect(pushlar).toEqual([]);
  });

  it('sızıntı yok: konu, proje adı, soru, başlık, sessionId ve hesap', () => {
    const m = masa();
    ac(T1);
    ac(T2, kisisel);
    new TerminalDepo(db).ekle({
      termId: randomUUID(), sessionId: SID, hedefTur: 'kisisel', hedefId: 'k_0123456789abcdef', hesapId: 'claude-gizli-hesap',
      hassasiyet: 'ozel', durum: 'bitti', baslangic: z0.simdi - 10, bitis: z0.simdi - 5,
    });
    const metin = JSON.stringify(m.liste());
    for (const yasak of [KONU, PROJE_ADI, 'Gizli', SID, 'claude-gizli-hesap', 'k_0123', 'soru', 'baslik']) expect(metin).not.toContain(yasak);
  });

  it("onay push'u 30 sn sonra bir kez; 29 sn'de çözülürse hiç; ikinci bölüm ikinci push", async () => {
    masa();
    ac();
    onay();
    z0.ilerle(TERMINAL_ONAY_PUSH_MS - 1000);
    coz();
    z0.ilerle(60_000);
    await akit();
    expect(pushlar).toEqual([]);
    onay();
    z0.ilerle(TERMINAL_ONAY_PUSH_MS);
    z0.ilerle(TERMINAL_ONAY_PUSH_MS);
    await akit();
    expect(pushlar).toHaveLength(1);
    expect(pushlar[0]).toMatchObject({ tur: 'is', govde: '', etiket: `is-${T1}`, baslik: 'Kukla Gizli Proje Adı: terminal onay bekliyor' });
    expect(pushlar[0]?.anahtar).toMatch(new RegExp(`^terminal-onay\\|${T1}\\|\\d+$`));
    coz();
    onay();
    z0.ilerle(TERMINAL_ONAY_PUSH_MS);
    await akit();
    expect(pushlar).toHaveLength(2);
    expect(pushlar[1]?.anahtar).not.toBe(pushlar[0]?.anahtar);
    for (const p of pushlar) expect(p.baslik.length).toBeLessThanOrEqual(60);
  });

  it("uzun araçta onay sonrası çıktı kanıtı satırı ≤ 5 sn'de calisiyor yapar, 30 sn push'u iptal olur; yalnız yanıp sönme push'u engellemez", async () => {
    const m = masa();
    ac();
    onay();
    // Diyalog: ~0,6 sn'de bir 40 B; onay 10 sn sonra, PTY girdisi yok (claude.ai'den onay gibi).
    for (let t = 0; t < 10_000; t += 600) { z0.ilerle(600); durum.cikti(T1, 40); }
    const onayAni = z0.simdi;
    for (let t = 0; t < 5_000; t += 100) { z0.ilerle(100); durum.cikti(T1, 45); }
    const satir = IsListeYukuSemasi.parse(m.liste()).terminaller?.find((s) => s.termId === T1);
    expect(satir?.durum).toBe('calisiyor');
    expect((satir?.guncellendi ?? 0) - onayAni).toBeLessThanOrEqual(5_000);
    z0.ilerle(60_000);
    await akit();
    expect(pushlar).toEqual([]);
    onay();
    for (let t = 0; t < TERMINAL_ONAY_PUSH_MS; t += 600) { z0.ilerle(600); durum.cikti(T1, 40); }
    await akit();
    expect(pushlar).toHaveLength(1);
    expect(pushlar[0]?.baslik).toBe(`${PROJE_ADI}: terminal onay bekliyor`);
  });

  it("~1 sn'lik çıktı patlaması takvim saniyesi sınırına düşse de onayı çözmez; push 30 sn'de gider", async () => {
    const m = masa();
    ac();
    // PR saniyenin 950. ms'sinde; patlama 30/550/1060 ms sonra (eski kova kuralı 3 saniye sayardı).
    z0.ilerle(1_950 - (z0.simdi % 1000));
    onay();
    let once = 0;
    for (const t of [30, 550, 1_060]) { z0.ilerle(t - once); once = t; durum.cikti(T1, 600); }
    expect(IsListeYukuSemasi.parse(m.liste()).terminaller?.find((s) => s.termId === T1)?.durum).toBe('onayBekliyor');
    z0.ilerle(TERMINAL_ONAY_PUSH_MS);
    await akit();
    expect(pushlar).toHaveLength(1);
  });

  it('uzun proje adı başlığı 60 karakteri aşmaz', async () => {
    masa();
    durum.acildi({ termId: T1, hedef: { tur: 'proje', projeId: 'kukla', ad: 'x'.repeat(200) }, hassasiyet: 'is', uzaktan: false, baslangic: 1 });
    onay();
    z0.ilerle(TERMINAL_ONAY_PUSH_MS);
    durum.kapandi(T1, 'bitti', false);
    await akit();
    expect(pushlar).toHaveLength(2);
    for (const p of pushlar) expect(p.baslik.length).toBeLessThanOrEqual(60);
  });

  it('özel projede proje adı, kişiselde konu adı başlıkta', async () => {
    masa();
    ac(T1, proje, 'ozel');
    ac(T2, kisisel);
    onay(T1);
    onay(T2);
    z0.ilerle(TERMINAL_ONAY_PUSH_MS);
    durum.kapandi(T1, 'bitti', false);
    durum.kapandi(T2, 'bitti', false);
    await akit();
    expect(pushlar.map((p) => p.baslik)).toEqual([
      `${PROJE_ADI}: terminal onay bekliyor`, `${KONU}: terminal onay bekliyor`,
      `${PROJE_ADI}: terminal oturumu bitti`, `${KONU}: terminal oturumu bitti`,
    ]);
  });

  it("bitti push'u; kullanıcı kapatması, güven reddi ve pushIzni false → yok", async () => {
    masa();
    ac();
    durum.kapandi(T1, 'bitti', false);
    await akit();
    expect(pushlar).toEqual([{ anahtar: `terminal-bitti|${T1}|1000000`, tur: 'is', govde: '', etiket: `is-${T1}`, baslik: `${PROJE_ADI}: terminal oturumu bitti` }]);
    ac();
    durum.kapandi(T1, 'bitti', true);
    ac();
    durum.kapandi(T1, 'guvenReddi', false);
    pushIzni = false;
    ac();
    durum.kapandi(T1, 'bitti', false);
    await akit();
    expect(pushlar).toHaveLength(1);
  });

  it('kesilmeBildir bir kez gider; push false dönünce yeniden denenir', async () => {
    const kaynak = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => z0.simdi, acilistaKesilen: 3 });
    const m = masa(kaynak);
    pushSonucu = false;
    await m.gonder(true);
    expect(pushlar).toHaveLength(1);
    pushSonucu = true;
    await m.gonder(false);
    expect(pushlar).toHaveLength(1);
    await m.gonder(true);
    await m.gonder(true);
    expect(pushlar).toHaveLength(2);
    expect(pushlar[1]).toEqual({ anahtar: 'terminal-kesildi|1000000', tur: 'is', govde: '', etiket: 'is-terminal', baslik: '3 terminal oturumu kesildi' });
    expect(gonderilen.some((y) => y.tur === 'is.liste')).toBe(true);
  });

  it('tek kesilen oturumda tekil başlık; bayrak kapalıyken yok', async () => {
    const kaynak = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => z0.simdi, acilistaKesilen: 1 });
    const ti = new TerminalIsleri({
      kaynak, kayitModu, kimlik, saat: () => z0.simdi, zamanlayici: z0, pushIzni: () => true,
      push: (d) => { pushlar.push(d); return Promise.resolve(true); }, degisti: () => undefined, masaAcik: () => true, log: () => undefined,
    });
    kapatilacak.push(ti);
    TERMINAL_CEP_GONDER.acik = false;
    await ti.kesilmeBildir();
    expect(pushlar).toEqual([]);
    TERMINAL_CEP_GONDER.acik = true;
    await ti.kesilmeBildir();
    expect(pushlar.map((p) => p.baslik)).toEqual(['Terminal oturumu kesildi']);
  });

  it('kapat zamanlayıcıyı ve dinlemeyi bırakır', async () => {
    const m = masa();
    ac();
    onay();
    m.kapat();
    z0.ilerle(TERMINAL_ONAY_PUSH_MS);
    durum.kapandi(T1, 'bitti', false);
    await akit();
    expect(pushlar).toEqual([]);
  });
});
