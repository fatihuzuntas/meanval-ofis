// Telefon durumu tur sınırları: yeni oturumda meşgul kaydının sıfırlanması, döngüde açık araç varken sessizlik
// sayılmaması, koşullu durdur denetimi ve Enter sayacı (elle zamanlayıcı, gerçek bekleme yok).
import type { TerminalHedef, TerminalKancaOlayi } from '@ofis/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { TerminalMobilDurumu, type TerminalMobilOturumu } from '../../src/terminal/mobilDurum.js';
import { ACIK_ARAC_BILDIRIM_MS, DONGU_SESSIZLIK_MS, TESLIM_BEKLEME_MS } from '../../src/terminal/mobilMesgul.js';

const SID = '22222222-2222-4222-8222-222222222222';
const SID2 = '33333333-3333-4333-8333-333333333333';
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

beforeEach(() => {
  const db = dbAc(':memory:');
  migrationUygula(db);
  saat = new Saat();
  durum = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => saat.simdi, acilistaKesilen: 0, sonra: saat.sonra });
  durum.acildi({ termId: T1, hedef: proje, hassasiyet: 'is', uzaktan: false, baslangic: saat.simdi });
  durum.olay(T1, olay('SessionStart'));
});

function olay(ad: TerminalKancaOlayi['olay'], ek: Partial<TerminalKancaOlayi> = {}): TerminalKancaOlayi {
  return { olay: ad, sessionId: SID, ...ek };
}
const k = (ad: TerminalKancaOlayi['olay'], ek: Partial<TerminalKancaOlayi> = {}): void => { durum.olay(T1, olay(ad, ek)); };
const oturum = (): TerminalMobilOturumu => durum.oturumlar(0, 10).find((o) => o.termId === T1)!;
const enter = (): void => { durum.girdi(T1, '\r'); };
/** Stop(etkin) üçlüsüyle döngüye sokar. */
const donguye = (): void => { k('UserPromptSubmit'); k('Stop'); k('Stop', { stopKancasiEtkin: true }); k('Stop', { stopKancasiEtkin: true }); };

describe('yeni oturum', () => {
  it('yeni sessionId sırayı, aracı, döngüyü ve teslim sayacını sıfırlar; aynı oturum (compact) dokunmaz', () => {
    donguye();
    enter();
    k('PreToolUse', { aracAdi: 'Bash' });
    expect(oturum()).toMatchObject({ dongu: true, sirada: 1 });
    k('SessionStart');
    expect(oturum()).toMatchObject({ dongu: true, sirada: 1 });
    durum.olay(T1, olay('SessionStart', { sessionId: SID2 }));
    const o = oturum();
    expect(o.dongu).toBeUndefined();
    expect(o.sirada).toBeUndefined();
    saat.ilerle(ACIK_ARAC_BILDIRIM_MS + DONGU_SESSIZLIK_MS);
    expect(oturum().acikArac).toBeUndefined();
  });

  it('bekleyen teslim sayacı yeni oturumda iptal olur: alarm çıkmaz', () => {
    k('UserPromptSubmit');
    k('Stop');
    durum.teslimBekle(T1, 'mesaj');
    enter();
    durum.olay(T1, olay('SessionStart', { sessionId: SID2 }));
    saat.ilerle(TESLIM_BEKLEME_MS * 2);
    expect(oturum().teslimSorunu).toBeUndefined();
  });
});

describe('döngü sessizliği ve açık araç', () => {
  it('açık araç varken 90 sn sessizlik döngüyü bitirmez; araç kapanınca sayaç yeniden kurulur', () => {
    donguye();
    enter();
    k('PreToolUse', { aracAdi: 'Bash' });
    saat.ilerle(DONGU_SESSIZLIK_MS * 3);
    expect(oturum()).toMatchObject({ durum: 'calisiyor', dongu: true, sirada: 1 });
    k('PostToolUse', { aracAdi: 'Bash' });
    saat.ilerle(DONGU_SESSIZLIK_MS - 1);
    expect(oturum().dongu).toBe(true);
    saat.ilerle(1);
    expect(oturum().dongu).toBeUndefined();
    expect(oturum().durum).toBe('yanitBekliyor');
  });
});

describe('koşullu durdur', () => {
  it('aynı açık araç sürüyorsa tutar; araç değişti, onay açıldı ya da tur bittiyse tutmaz', () => {
    k('UserPromptSubmit');
    const bas = saat.simdi;
    k('PreToolUse', { aracAdi: 'Bash' });
    expect(durum.durdurKosuluTutar(T1, { acikArac: bas })).toBe(true);
    expect(durum.durdurKosuluTutar(T1, { acikArac: bas - 1 })).toBe(false);
    expect(durum.durdurKosuluTutar(T1, { dongu: true })).toBe(false);
    expect(durum.durdurKosuluTutar(T1, {})).toBe(false);
    k('PermissionRequest', { aracAdi: 'Bash' });
    expect(durum.durdurKosuluTutar(T1, { acikArac: bas })).toBe(false);
    k('PostToolUse', { aracAdi: 'Bash' });
    saat.ilerle(1);
    k('PreToolUse', { aracAdi: 'Bash' });
    expect(durum.durdurKosuluTutar(T1, { acikArac: bas })).toBe(false);
    k('Stop');
    expect(durum.durdurKosuluTutar(T1, { acikArac: saat.simdi })).toBe(false);
    expect(durum.durdurKosuluTutar('yok', { dongu: true })).toBe(false);
  });

  it('döngü sürüyorsa tutar, döngü bitince tutmaz', () => {
    donguye();
    expect(durum.durdurKosuluTutar(T1, { dongu: true })).toBe(true);
    saat.ilerle(DONGU_SESSIZLIK_MS);
    expect(durum.durdurKosuluTutar(T1, { dongu: true })).toBe(false);
  });
});

it('Enter sayacı yalnız gönderen girdide artar; paste içi satır sonu sayılmaz', () => {
  expect(durum.enterSayaci(T1)).toBe(0);
  durum.girdi(T1, '\x1b[200~a\rb\x1b[201~');
  durum.girdi(T1, 'x');
  expect(durum.enterSayaci(T1)).toBe(0);
  enter();
  expect(durum.enterSayaci(T1)).toBe(1);
  expect(durum.enterSayaci('yok')).toBeUndefined();
});
