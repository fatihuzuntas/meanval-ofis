// Telefon durumu meşgul alanları: sıradaki mesaj, Stop döngüsü, teslim sorunu, açık araç duyurusu, araç adıyla onay
// çözme, seyrek son olay bildirimi ve kapanışta sayaç iptali (elle zamanlayıcı, gerçek bekleme yok).
import type { TerminalHedef, TerminalKancaOlayi } from '@ofis/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { TerminalMobilDurumu, type TerminalMobilDegisimi, type TerminalMobilOturumu } from '../../src/terminal/mobilDurum.js';
import {
  ACIK_ARAC_BILDIRIM_MS, DONGU_SESSIZLIK_MS, SON_OLAY_BILDIRIM_MS, TESLIM_BEKLEME_MS,
} from '../../src/terminal/mobilMesgul.js';

const SID = '22222222-2222-4222-8222-222222222222';
const T1 = '11111111-1111-4111-8111-111111111111';
const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'Kukla Proje' };

class Saat {
  simdi = 1_000_000;
  #isler: { an: number; fn: () => void; iptal: boolean }[] = [];
  sonra = (ms: number, fn: () => void): (() => void) => {
    const is = { an: this.simdi + ms, fn, iptal: false };
    this.#isler.push(is);
    return () => { is.iptal = true; };
  };
  get bekleyen(): number { return this.#isler.filter((i) => !i.iptal).length; }
  ilerle(ms: number): void {
    const hedef = this.simdi + ms;
    for (;;) {
      const sira = this.#isler.filter((i) => !i.iptal && i.an <= hedef).sort((a, b) => a.an - b.an)[0];
      if (sira === undefined) break;
      this.#isler = this.#isler.filter((i) => i !== sira);
      this.simdi = sira.an;
      sira.fn();
    }
    this.simdi = hedef;
  }
}

let saat: Saat;
let durum: TerminalMobilDurumu;
let degisimler: TerminalMobilDegisimi[];

beforeEach(() => {
  const db = dbAc(':memory:');
  migrationUygula(db);
  saat = new Saat();
  durum = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => saat.simdi, acilistaKesilen: 0, sonra: saat.sonra });
  degisimler = [];
  durum.dinle((d) => { degisimler.push(d); });
  durum.acildi({ termId: T1, hedef: proje, hassasiyet: 'is', uzaktan: false, baslangic: saat.simdi });
  durum.olay(T1, olay('SessionStart'));
  degisimler.length = 0;
});

function olay(ad: TerminalKancaOlayi['olay'], ek: Partial<TerminalKancaOlayi> = {}): TerminalKancaOlayi {
  return { olay: ad, sessionId: SID, ...ek };
}
const k = (ad: TerminalKancaOlayi['olay'], ek: Partial<TerminalKancaOlayi> = {}): void => { durum.olay(T1, olay(ad, ek)); };
const oturum = (): TerminalMobilOturumu => durum.oturumlar(0, 10).find((o) => o.termId === T1)!;
const enter = (): void => { durum.girdi(T1, '\r'); };
/** Boşa getirir (tek Stop, döngü değil). */
const bosa = (): void => { k('UserPromptSubmit'); k('Stop'); };

describe('sıradaki mesaj', () => {
  it('meşgulken Enter sırayı artırır, UPS boşaltır; boşta iki Enter + UPS → 1 kalır, son PostToolUse boşaltır', () => {
    k('UserPromptSubmit');
    enter();
    enter();
    expect(oturum().sirada).toBe(2);
    k('UserPromptSubmit');
    expect(oturum().sirada).toBeUndefined();
    k('Stop');
    enter();
    enter();
    k('UserPromptSubmit');
    expect(oturum()).toMatchObject({ durum: 'calisiyor', sirada: 1 });
    k('PostToolUse');
    expect(oturum().sirada).toBeUndefined();
  });

  it('Stop sırayı boşaltır', () => {
    k('UserPromptSubmit');
    enter();
    k('Stop');
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor' });
    expect(oturum().sirada).toBeUndefined();
  });
});

describe('Stop döngüsü', () => {
  it('Stop, Stop(etkin), Stop(etkin) → calisiyor + dongu; tek "bir tur daha" işaretlenmez', () => {
    k('UserPromptSubmit');
    k('Stop');
    k('Stop', { stopKancasiEtkin: true });
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor' });
    expect(oturum().dongu).toBeUndefined();
    k('Stop', { stopKancasiEtkin: true });
    expect(oturum()).toMatchObject({ durum: 'calisiyor', dongu: true });
    const son = degisimler.at(-1);
    expect(son?.tur === 'durum' && son.oturum.dongu).toBe(true);
  });

  it('etkin alanı olmadan art arda 3 Stop döngüdür; arada PreToolUse sayacı sıfırlar', () => {
    k('Stop');
    k('Stop');
    k('PreToolUse', { aracAdi: 'Bash' });
    k('Stop');
    k('Stop');
    expect(oturum().dongu).toBeUndefined();
    k('Stop');
    expect(oturum()).toMatchObject({ durum: 'calisiyor', dongu: true });
  });

  it('90 sn sessizlik döngüyü bitirir; arada olay gelirse bitirmez; UPS ve tek Esc çıkarır', () => {
    const donguye = (): void => { k('Stop'); k('Stop'); k('Stop'); };
    donguye();
    saat.ilerle(DONGU_SESSIZLIK_MS - 1);
    k('PreToolUse', { aracAdi: 'Bash' });
    saat.ilerle(1);
    expect(oturum().dongu).toBe(true);
    k('Stop');
    saat.ilerle(DONGU_SESSIZLIK_MS);
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor' });
    expect(oturum().dongu).toBeUndefined();
    donguye();
    k('UserPromptSubmit');
    expect(oturum().dongu).toBeUndefined();
    donguye();
    durum.girdi(T1, '\x1b');
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor' });
    expect(oturum().dongu).toBeUndefined();
  });

  it('döngü sonrası tek olay (Notification) sayacı uzatır, kalıcı bırakmaz; son olaydan 90 sn sonra biter', () => {
    k('UserPromptSubmit');
    k('Stop');
    k('Stop', { stopKancasiEtkin: true });
    k('Stop', { stopKancasiEtkin: true });
    saat.ilerle(60_000);
    k('Notification');
    saat.ilerle(DONGU_SESSIZLIK_MS - 60_000);
    expect(oturum()).toMatchObject({ durum: 'calisiyor', dongu: true });
    saat.ilerle(60_000 - 1);
    expect(oturum().dongu).toBe(true);
    saat.ilerle(1);
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor' });
    expect(oturum().dongu).toBeUndefined();
    expect(saat.bekleyen).toBe(0);
  });

  it('döngüde bekleyen tur sıraya geçer, teslim alarmı kalkar', () => {
    bosa();
    durum.teslimBekle(T1, 'mesaj');
    enter();
    k('Stop');
    k('Stop', { stopKancasiEtkin: true });
    k('Stop', { stopKancasiEtkin: true });
    expect(oturum()).toMatchObject({ durum: 'calisiyor', dongu: true, sirada: 1 });
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum().teslimSorunu).toBeUndefined();
  });
});

describe('teslim', () => {
  it('boşta izli mesaj + 8 sn UPS yok → yanitBekliyor + teslimSorunu ve yayın', () => {
    bosa();
    durum.teslimBekle(T1, 'mesaj');
    enter();
    expect(oturum().durum).toBe('calisiyor');
    degisimler.length = 0;
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor', teslimSorunu: true, guncellendi: saat.simdi });
    expect(degisimler).toHaveLength(1);
    k('UserPromptSubmit');
    expect(oturum().teslimSorunu).toBeUndefined();
  });

  it('UPS 8 sn içinde gelirse alarm yok; meşgulken izli mesaj alarm vermez, sıraya girer', () => {
    bosa();
    durum.teslimBekle(T1, 'mesaj');
    enter();
    saat.ilerle(TESLIM_BEKLEME_MS - 1);
    k('UserPromptSubmit');
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum()).toMatchObject({ durum: 'calisiyor' });
    expect(oturum().teslimSorunu).toBeUndefined();
    durum.teslimBekle(T1, 'mesaj');
    enter();
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum()).toMatchObject({ durum: 'calisiyor', sirada: 1 });
    expect(oturum().teslimSorunu).toBeUndefined();
  });

  it('izsiz boşta Enter + 8 sn → sessizce yanitBekliyor', () => {
    bosa();
    enter();
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum().durum).toBe('yanitBekliyor');
    expect(oturum().teslimSorunu).toBeUndefined();
  });

  it("'kesme': sirada > 0 iken 8 sn UPS yok → teslimSorunu, sıra boşalır; sirada 0 iken hiçbir şey", () => {
    k('UserPromptSubmit');
    enter();
    durum.girdi(T1, '\x1b');
    durum.teslimBekle(T1, 'kesme');
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor', sirada: 1 });
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor', teslimSorunu: true });
    expect(oturum().sirada).toBeUndefined();
    k('UserPromptSubmit');
    durum.girdi(T1, '\x1b');
    const bekleyen = saat.bekleyen;
    durum.teslimBekle(T1, 'kesme');
    expect(saat.bekleyen).toBe(bekleyen);
  });
});

describe('teslim: açılış, Stop kancası, oturum yenileme', () => {
  it('SessionStart sonrası (tur yok) ilk izli mesaj boşta sayılır: 8 sn UPS yok → teslimSorunu, sıra takılmaz', () => {
    durum.teslimBekle(T1, 'mesaj');
    enter();
    expect(oturum().sirada).toBeUndefined();
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor', teslimSorunu: true });
    expect(oturum().sirada).toBeUndefined();
  });

  it('SessionStart sonrası UPS 8 sn içinde gelirse alarm yok; tur başladıktan sonra Enter yine sıraya girer', () => {
    durum.teslimBekle(T1, 'mesaj');
    enter();
    k('UserPromptSubmit');
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum().teslimSorunu).toBeUndefined();
    enter();
    expect(oturum()).toMatchObject({ durum: 'calisiyor', sirada: 1 });
  });

  it('Stop kancası sürdürürken verilen alarm araç ya da etkin Stop görülünce kalkar; mesaj sırada sayılır', () => {
    bosa();
    durum.teslimBekle(T1, 'mesaj');
    enter();
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum().teslimSorunu).toBe(true);
    k('PreToolUse', { aracAdi: 'Bash' });
    expect(oturum()).toMatchObject({ durum: 'calisiyor', sirada: 1 });
    expect(oturum().teslimSorunu).toBeUndefined();
    bosa();
    durum.teslimBekle(T1, 'mesaj');
    enter();
    saat.ilerle(TESLIM_BEKLEME_MS);
    k('Stop', { stopKancasiEtkin: true });
    expect(oturum().durum).toBe('yanitBekliyor');
    expect(oturum().teslimSorunu).toBeUndefined();
  });

  it('aynı oturumun SessionStart\'ı (compact) alarmı kaldırır; bekleyen /compact Enter\'ı sıraya geçmez', () => {
    bosa();
    durum.teslimBekle(T1, 'mesaj');
    enter();
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum().teslimSorunu).toBe(true);
    k('SessionStart');
    expect(oturum().teslimSorunu).toBeUndefined();
    enter();
    k('SessionStart');
    expect(oturum().sirada).toBeUndefined();
    saat.ilerle(TESLIM_BEKLEME_MS);
    expect(oturum()).toMatchObject({ durum: 'yanitBekliyor' });
    expect(oturum().teslimSorunu).toBeUndefined();
  });
});

describe('açık araç duyurusu', () => {
  it('60 sn dolunca tek bildirim ve acikArac; PostToolUse temizler; hızlı Pre/Post çiftleri bildirim üretmez', () => {
    k('UserPromptSubmit');
    degisimler.length = 0;
    k('PreToolUse', { aracAdi: 'Bash' });
    const bas = saat.simdi;
    for (let i = 0; i < 5; i += 1) {
      saat.ilerle(1_000);
      k('PreToolUse', { aracAdi: 'Read' });
      k('PostToolUse', { aracAdi: 'Read' });
    }
    expect(degisimler).toHaveLength(0);
    expect(oturum().acikArac).toBeUndefined();
    saat.ilerle(ACIK_ARAC_BILDIRIM_MS);
    expect(degisimler).toHaveLength(1);
    expect(oturum().acikArac).toEqual({ ad: 'Bash', baslangic: bas });
    k('PostToolUse', { aracAdi: 'Bash' });
    expect(degisimler).toHaveLength(2);
    expect(oturum().acikArac).toBeUndefined();
  });
});

describe('onay çözme', () => {
  it('PreToolUse onayı hiç çözmez; başka adlı aracın PostToolUse\'u çözmez, onay aracınınki çözer', () => {
    k('UserPromptSubmit');
    k('PreToolUse', { aracAdi: 'Bash' });
    k('PreToolUse', { aracAdi: 'Read' });
    k('PermissionRequest', { aracAdi: 'Bash' });
    saat.ilerle(60_000);
    k('PreToolUse', { aracAdi: 'Grep' });
    expect(durum.yazilabilirlik(T1)).toBe('onayda');
    k('PostToolUse', { aracAdi: 'Read' });
    expect(durum.yazilabilirlik(T1)).toBe('onayda');
    expect(oturum().durum).toBe('onayBekliyor');
    k('PostToolUseFailure', { aracAdi: 'Bash' });
    expect(durum.yazilabilirlik(T1)).toBe('hazir');
  });

  it('araç adı bilinmiyorsa PostToolUse eskisi gibi çözer; Stop her zaman çözer', () => {
    k('UserPromptSubmit');
    k('PermissionRequest');
    k('PostToolUse', { aracAdi: 'Read' });
    expect(durum.yazilabilirlik(T1)).toBe('hazir');
    k('PermissionRequest', { aracAdi: 'Bash' });
    k('Stop');
    expect(durum.yazilabilirlik(T1)).toBe('hazir');
  });
});

it('yalnız sonOlay ilerleyince en çok 60 sn\'de bir bildirim, guncellendi değişmez', () => {
  k('UserPromptSubmit');
  k('PreToolUse', { aracAdi: 'Bash' });
  k('PostToolUse', { aracAdi: 'Bash' });
  degisimler.length = 0;
  const guncellendi = oturum().guncellendi;
  for (let i = 0; i < 12; i += 1) {
    saat.ilerle(10_000);
    k('PreToolUse', { aracAdi: 'Read' });
    k('PostToolUse', { aracAdi: 'Read' });
  }
  expect(degisimler.length).toBeGreaterThanOrEqual(1);
  expect(degisimler.length).toBeLessThanOrEqual(Math.ceil(120_000 / SON_OLAY_BILDIRIM_MS));
  for (const d of degisimler) expect(d.tur === 'durum' && d.oturum.guncellendi).toBe(guncellendi);
  expect(oturum().sonOlay).toBe(saat.simdi);
});

it('kapandi sayaçları iptal eder; sonradan bildirim yok', () => {
  bosa();
  durum.teslimBekle(T1, 'mesaj');
  enter();
  k('PreToolUse', { aracAdi: 'Bash' });
  k('Stop'); k('Stop'); k('Stop');
  durum.kapandi(T1, 'bitti', true);
  degisimler.length = 0;
  expect(saat.bekleyen).toBe(0);
  saat.ilerle(DONGU_SESSIZLIK_MS * 2);
  expect(degisimler).toEqual([]);
});
