// Cep terminal satırında meşgul alanları (TERMINAL_MESGUL_GONDER): kapalıyken yük ve push aynı; açıkken alanlar
// yalnız canlı, gizli olmayan satırda; teslim sorunu geçişinde tek içeriksiz push.
import type { TerminalHedef } from '@ofis/contracts';
import { IsListeYukuSemasi, type TerminalIsi } from '@ofis/mobil-protokol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import type { KimlikCevirici } from '../../src/mobil/anliklar.js';
import type { Zamanlayici } from '../../src/mobil/baglanti.js';
import { MasaIsleri } from '../../src/mobil/masaIsleri.js';
import { TERMINAL_MESGUL_GONDER } from '../../src/mobil/terminalIsleri.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { TerminalMobilDurumu } from '../../src/terminal/mobilDurum.js';
import { ACIK_ARAC_BILDIRIM_MS, TESLIM_BEKLEME_MS } from '../../src/terminal/mobilMesgul.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const SID = '22222222-2222-4222-8222-222222222222';
const PROJE_ADI = 'Kukla Proje';
const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: PROJE_ADI };
const kimlik: KimlikCevirici = { sun: (_t, id) => id, coz: (_t, g) => g, ad: (_t, _id, a) => a };
const MESGUL_ALANLARI = ['sonOlay', 'acikArac', 'sirada', 'dongu', 'teslimSorunu'] as const;

class ElleZamanlayici implements Zamanlayici {
  simdi = 1_000_000;
  #isler: { an: number; fn: () => void; iptal: boolean }[] = [];
  sonra = (ms: number, fn: () => void): (() => void) => {
    const is = { an: this.simdi + ms, fn, iptal: false };
    this.#isler.push(is);
    return () => { is.iptal = true; };
  };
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
let pushIzni: boolean;
/** Yalnız teslim push'ları (60 sn'lik tur "Claude bitirdi" push'u ayrı sınanır). */
const teslimPushlari = (): Push[] => pushlar.filter((p) => p.anahtar.startsWith('terminal-teslim|'));
const kapatilacak: { kapat(): void }[] = [];

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  z0 = new ElleZamanlayici();
  kayitModu = { acik: false, rev: 0 };
  pushlar = [];
  pushIzni = true;
  durum = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => z0.simdi, acilistaKesilen: 0, sonra: z0.sonra });
});

afterEach(() => {
  for (const k of kapatilacak.splice(0)) k.kapat();
  db.kapat();
  TERMINAL_MESGUL_GONDER.acik = false;
});

function masa(): MasaIsleri {
  const m = new MasaIsleri({
    db, depo: { is: () => null }, kayitModu, kimlik, isTtlSaat: () => 24, rev: () => 1, saat: () => z0.simdi,
    gonder: () => Promise.resolve('k'), cihazId: () => 'cihaz', bagli: () => true,
    pushIzni: () => pushIzni, push: (d) => { pushlar.push(d); return Promise.resolve(true); }, zamanlayici: z0,
    log: () => undefined, yanitla: null, ekler: null, terminal: durum,
  });
  kapatilacak.push(m);
  return m;
}

const k = (olay: 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'Stop', aracAdi?: string): void => {
  durum.olay(T1, { olay, sessionId: SID, ...(aracAdi === undefined ? {} : { aracAdi }) });
};
const akit = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const satir = (m: MasaIsleri): TerminalIsi | undefined => IsListeYukuSemasi.parse(m.liste()).terminaller?.[0];

/** Canlı terminal: Bash 60 sn'dir açık, iki mesaj sırada. */
function mesgulKur(): void {
  durum.acildi({ termId: T1, hedef: proje, hassasiyet: 'is', uzaktan: false, baslangic: z0.simdi });
  k('SessionStart');
  k('UserPromptSubmit');
  k('PreToolUse', 'Bash');
  durum.girdi(T1, '\r');
  durum.girdi(T1, '\r');
  z0.ilerle(ACIK_ARAC_BILDIRIM_MS);
}

/** Boştaki terminale iş girişinden mesaj; UPS gelmez. */
async function teslimSorunu(): Promise<void> {
  k('Stop');
  durum.teslimBekle(T1, 'mesaj');
  durum.girdi(T1, '\r');
  z0.ilerle(TESLIM_BEKLEME_MS);
  await akit();
}

it('bayrak kapalı: satırda meşgul alanı yok, teslim push\'u gitmez', async () => {
  const m = masa();
  mesgulKur();
  const t = satir(m);
  for (const ad of MESGUL_ALANLARI) expect(t).not.toHaveProperty(ad);
  await teslimSorunu();
  expect(durum.oturumlar(0, 10)[0]?.teslimSorunu).toBe(true);
  for (const ad of MESGUL_ALANLARI) expect(satir(m)).not.toHaveProperty(ad);
  expect(teslimPushlari()).toEqual([]);
});

it('bayrak açık: canlı satırda alanlar ve şema geçer; kayıt modunda ve biten satırda yok', () => {
  TERMINAL_MESGUL_GONDER.acik = true;
  const m = masa();
  mesgulKur();
  expect(satir(m)).toMatchObject({
    durum: 'calisiyor', sonOlay: 1_000_000, acikArac: { ad: 'Bash', baslangic: 1_000_000 }, sirada: 2,
  });
  kayitModu.acik = true;
  const gizli = satir(m);
  expect(gizli).toMatchObject({ gizli: true });
  for (const ad of MESGUL_ALANLARI) expect(gizli).not.toHaveProperty(ad);
  kayitModu.acik = false;
  new TerminalDepo(db).ekle({
    termId: T1, sessionId: SID, hedefTur: 'proje', hedefId: 'kukla', hesapId: 'claude-ana', hassasiyet: 'is',
    durum: 'bitti', baslangic: z0.simdi, bitis: z0.simdi,
  });
  durum.kapandi(T1, 'bitti', true);
  const biten = satir(m);
  expect(biten).toMatchObject({ durum: 'bitti' });
  for (const ad of MESGUL_ALANLARI) expect(biten).not.toHaveProperty(ad);
});

it('dongu yalnız calisiyor satırında gider', () => {
  TERMINAL_MESGUL_GONDER.acik = true;
  const m = masa();
  mesgulKur();
  k('Stop'); k('Stop'); k('Stop');
  expect(satir(m)).toMatchObject({ durum: 'calisiyor', dongu: true });
  durum.olay(T1, { olay: 'PermissionRequest', sessionId: SID });
  expect(satir(m)).toMatchObject({ durum: 'onayBekliyor' });
  expect(satir(m)).not.toHaveProperty('dongu');
});

it('teslim sorunu geçişinde tek push; aynı durumda yinelenmez', async () => {
  TERMINAL_MESGUL_GONDER.acik = true;
  const m = masa();
  mesgulKur();
  await teslimSorunu();
  expect(satir(m)).toMatchObject({ durum: 'yanitBekliyor', teslimSorunu: true });
  expect(teslimPushlari()).toEqual([{
    anahtar: expect.stringMatching(new RegExp(`^terminal-teslim\\|${T1}\\|\\d+$`)) as unknown as string,
    tur: 'is', baslik: `${PROJE_ADI}: Claude mesajı almadı`, govde: '', etiket: `is-${T1}`,
  }]);
  durum.girdi(T1, 'x');
  k('PreToolUse', 'Read');
  z0.ilerle(ACIK_ARAC_BILDIRIM_MS);
  await akit();
  expect(teslimPushlari()).toHaveLength(1);
});

it('kayıt modunda ya da push izni yokken teslim push\'u gitmez', async () => {
  TERMINAL_MESGUL_GONDER.acik = true;
  masa();
  mesgulKur();
  kayitModu.acik = true;
  await teslimSorunu();
  expect(pushlar).toEqual([]);
  kayitModu.acik = false;
  pushIzni = false;
  k('UserPromptSubmit');
  await teslimSorunu();
  expect(durum.oturumlar(0, 10)[0]?.teslimSorunu).toBe(true);
  expect(pushlar).toEqual([]);
});
