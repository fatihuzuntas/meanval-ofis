// Meşgul durumunun saf kuralları: açık araç eşleşmesi, üst sınır, araç etiketi, görünüm eşiği, döngü sayımı.
import type { TerminalKancaOlayi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import {
  ACIK_ARAC_BILDIRIM_MS, ACIK_ARAC_EN_COK, aracEtiketi, bosMesgul, gorunumAnahtari, mesgulGirdi, mesgulGorunumu, mesgulOlay,
  mesgulTeslimBekle, teslimDoldu, type MesgulHal,
} from '../../src/terminal/mobilMesgul.js';

const SID = '22222222-2222-4222-8222-222222222222';
const olay = (ad: TerminalKancaOlayi['olay'], ek: Partial<TerminalKancaOlayi> = {}): TerminalKancaOlayi => ({ olay: ad, sessionId: SID, ...ek });
const MESGUL: MesgulHal = { hazir: true, onayda: false, yanitta: false };
const BOSTA: MesgulHal = { hazir: true, onayda: false, yanitta: true };

describe('açık araçlar', () => {
  it('PostToolUse aynı adlı SON kaydı siler; undefined ad undefined ile eşleşir; eşleşme yoksa dokunmaz', () => {
    const m = bosMesgul();
    mesgulOlay(m, olay('PreToolUse', { aracAdi: 'Bash' }), 1);
    mesgulOlay(m, olay('PreToolUse'), 2);
    mesgulOlay(m, olay('PreToolUse', { aracAdi: 'Bash' }), 3);
    mesgulOlay(m, olay('PostToolUse', { aracAdi: 'Bash' }), 4);
    expect(m.araclar).toEqual([{ ad: 'Bash', baslangic: 1 }, { ad: undefined, baslangic: 2 }]);
    mesgulOlay(m, olay('PostToolUse', { aracAdi: 'Read' }), 5);
    expect(m.araclar).toHaveLength(2);
    mesgulOlay(m, olay('PostToolUseFailure'), 6);
    expect(m.araclar).toEqual([{ ad: 'Bash', baslangic: 1 }]);
  });

  it(`en çok ${ACIK_ARAC_EN_COK} araç tutulur, en eski düşer`, () => {
    const m = bosMesgul();
    for (let i = 0; i <= ACIK_ARAC_EN_COK; i += 1) mesgulOlay(m, olay('PreToolUse', { aracAdi: `A${i}` }), i);
    expect(m.araclar).toHaveLength(ACIK_ARAC_EN_COK);
    expect(m.araclar[0]).toEqual({ ad: 'A1', baslangic: 1 });
  });

  it('son araç kapanınca sıra boşalır; Stop ve UserPromptSubmit araçları temizler', () => {
    const m = bosMesgul();
    m.sirada = 2;
    mesgulOlay(m, olay('PreToolUse', { aracAdi: 'Bash' }), 1);
    mesgulOlay(m, olay('PreToolUse', { aracAdi: 'Read' }), 2);
    mesgulOlay(m, olay('PostToolUse', { aracAdi: 'Read' }), 3);
    expect(m.sirada).toBe(2);
    mesgulOlay(m, olay('PostToolUse', { aracAdi: 'Bash' }), 4);
    expect(m.sirada).toBe(0);
    mesgulOlay(m, olay('PreToolUse', { aracAdi: 'Bash' }), 5);
    mesgulOlay(m, olay('Stop'), 6);
    expect(m.araclar).toEqual([]);
  });
});

it('aracEtiketi: undefined ve tanınmayan biçim Araç, mcp__ MCP, düz ad kendisi', () => {
  expect(aracEtiketi(undefined)).toBe('Araç');
  expect(aracEtiketi('mcp__gmail__send_email')).toBe('MCP');
  expect(aracEtiketi('Bash')).toBe('Bash');
  expect(aracEtiketi('Task')).toBe('Task');
  expect(aracEtiketi('a b')).toBe('Araç');
  expect(aracEtiketi('x'.repeat(41))).toBe('Araç');
  expect(aracEtiketi('')).toBe('Araç');
});

it('görünüm: açık araç 60 sn eşiğinden sonra, sirada > 0, döngü ve teslim işaretleri', () => {
  const m = bosMesgul();
  expect(mesgulGorunumu(m, 0)).toEqual({});
  mesgulOlay(m, olay('PreToolUse', { aracAdi: 'mcp__coolify__deploy' }), 1_000);
  expect(mesgulGorunumu(m, 1_000 + ACIK_ARAC_BILDIRIM_MS - 1)).toEqual({ sonOlay: 1_000 });
  const anahtar = gorunumAnahtari(m, 1_000);
  expect(mesgulGorunumu(m, 1_000 + ACIK_ARAC_BILDIRIM_MS)).toEqual({ sonOlay: 1_000, acikArac: { ad: 'MCP', baslangic: 1_000 } });
  expect(gorunumAnahtari(m, 1_000 + ACIK_ARAC_BILDIRIM_MS)).not.toBe(anahtar);
  m.sirada = 3;
  m.dongude = true;
  m.teslimSorunu = true;
  expect(mesgulGorunumu(m, 1_000)).toEqual({ sonOlay: 1_000, sirada: 3, dongu: true, teslimSorunu: true });
});

it('Stop döngüsü: tek "bir tur daha" işaretlenmez, iki etkin Stop ya da üç ilerlemesiz Stop döngüdür', () => {
  const m = bosMesgul();
  expect(mesgulOlay(m, olay('Stop'), 1)).toEqual({ yanitta: true, dongu: 'iptal' });
  expect(mesgulOlay(m, olay('Stop', { stopKancasiEtkin: true }), 2).yanitta).toBe(true);
  expect(mesgulOlay(m, olay('Stop', { stopKancasiEtkin: true }), 3)).toEqual({ yanitta: false, dongu: 'kur' });
  expect(m.dongude).toBe(true);
  mesgulOlay(m, olay('UserPromptSubmit'), 4);
  expect(m.dongude).toBe(false);
  mesgulOlay(m, olay('Stop'), 5);
  mesgulOlay(m, olay('Stop'), 6);
  mesgulOlay(m, olay('PreToolUse', { aracAdi: 'Bash' }), 7);
  mesgulOlay(m, olay('Stop'), 8);
  expect(m.dongude).toBe(false);
});

it('girdi ve teslim: meşgulde sıra artar (9 sınırı), boşta izli teslim kurulur, onayda değişmez', () => {
  const m = bosMesgul();
  for (let i = 0; i < 12; i += 1) mesgulGirdi(m, 'enter', MESGUL);
  expect(m.sirada).toBe(9);
  expect(mesgulGirdi(m, 'enter', { ...MESGUL, onayda: true })).toEqual({});
  expect(mesgulTeslimBekle(m, 'mesaj', BOSTA)).toEqual({});
  expect(mesgulGirdi(m, 'enter', BOSTA)).toEqual({ teslim: { izli: true } });
  expect(m.turBekleyen).toBe(true);
  expect(mesgulGirdi(m, 'enter', BOSTA)).toEqual({ teslim: { izli: false } });
  expect(mesgulTeslimBekle(m, 'kesme', BOSTA)).toEqual({ teslim: { izli: true } });
  teslimDoldu(m, true);
  expect(m).toMatchObject({ teslimSorunu: true, sirada: 0, turBekleyen: false });
  expect(mesgulTeslimBekle(m, 'kesme', BOSTA)).toEqual({});
  expect(mesgulGirdi(m, 'enter', { hazir: false, onayda: false, yanitta: true })).toEqual({});
});

it('PreToolUse onay çözme etkisi üretmez; döngüde son araç kapanınca sessizlik sayacı yeniden kurulur', () => {
  const m = bosMesgul();
  mesgulOlay(m, olay('PermissionRequest'), 10_000);
  expect(mesgulOlay(m, olay('PreToolUse', { aracAdi: 'Read' }), 60_000)).toEqual({ teslim: 'iptal' });
  m.dongude = true;
  mesgulOlay(m, olay('PreToolUse', { aracAdi: 'Bash' }), 61_000);
  expect(mesgulOlay(m, olay('PostToolUse', { aracAdi: 'Read' }), 62_000)).toEqual({});
  expect(mesgulOlay(m, olay('PostToolUse', { aracAdi: 'Bash' }), 63_000)).toEqual({ dongu: 'kur' });
});
