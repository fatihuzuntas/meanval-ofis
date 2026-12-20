// Boşta otomatik kapanış: Stop ya da SessionStart (boş terminal) sonrası 30 dk girdi/kanca olayı yoksa ve onay beklemiyorsa kapatılır (sahte saat).
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOSTA_TARAMA_MS, BostaKapatici, TERMINAL_BOSTA_KAPAT_ACIK, TERMINAL_BOSTA_KAPAT_DK, TERMINAL_BOSTA_KAPAT_MS,
} from '../../src/terminal/bostaKapat.js';

const T = '11111111-1111-4111-8111-111111111111';
const DK = 60_000;

function kur() {
  let simdi = 1_000_000;
  const onayda = vi.fn<(termId: string) => boolean>(() => false);
  const kapat = vi.fn<(termId: string) => void>(() => undefined);
  const k = new BostaKapatici({ saat: () => simdi, onayda, kapat });
  return { k, onayda, kapat, ilerle: (ms: number) => { simdi += ms; } };
}

afterEach(() => { vi.useRealTimers(); });

describe('BostaKapatici', () => {
  it('boşta otomatik kapatma devre dışı', () => {
    expect(TERMINAL_BOSTA_KAPAT_ACIK).toBe(false);
  });

  it('süre sabiti 30 dk', () => {
    expect(TERMINAL_BOSTA_KAPAT_DK).toBe(30);
    expect(TERMINAL_BOSTA_KAPAT_MS).toBe(30 * DK);
  });

  it('Stop sonrası 30 dk dolunca kapatır; dolmadan kapatmaz', () => {
    const s = kur();
    s.k.acildi(T);
    s.k.olay(T, { olay: 'Stop', sessionId: T });
    s.ilerle(30 * DK - 1);
    expect(s.k.tara()).toEqual([]);
    s.ilerle(1);
    expect(s.k.tara()).toEqual([T]);
    expect(s.kapat).toHaveBeenCalledExactlyOnceWith(T);
  });

  it('girdi ve yeni kanca olayı süreyi sıfırlar; son olay Stop değilse kapatmaz', () => {
    const s = kur();
    s.k.acildi(T);
    s.k.olay(T, { olay: 'Stop', sessionId: T });
    s.ilerle(20 * DK);
    s.k.girdi(T);
    s.ilerle(20 * DK);
    expect(s.k.tara()).toEqual([]);
    s.k.olay(T, { olay: 'UserPromptSubmit', sessionId: T });
    s.ilerle(60 * DK);
    expect(s.k.tara()).toEqual([]);
    s.k.olay(T, { olay: 'Stop', sessionId: T });
    s.ilerle(30 * DK);
    expect(s.k.tara()).toEqual([T]);
  });

  it('hiç istem almamış boş terminal (son olay SessionStart) 30 dk sonra kapanır; girdi süreyi sıfırlar', () => {
    const s = kur();
    s.k.acildi(T);
    s.k.olay(T, { olay: 'SessionStart', sessionId: T });
    s.ilerle(20 * DK);
    s.k.girdi(T);
    s.ilerle(30 * DK - 1);
    expect(s.k.tara()).toEqual([]);
    s.ilerle(1);
    expect(s.k.tara()).toEqual([T]);
    expect(s.kapat).toHaveBeenCalledExactlyOnceWith(T);
  });

  it('hiç kanca olayı olmayan (açılış) ve onay bekleyen terminal kapatılmaz', () => {
    const s = kur();
    s.k.acildi(T);
    s.ilerle(90 * DK);
    expect(s.k.tara()).toEqual([]);
    s.k.olay(T, { olay: 'Stop', sessionId: T });
    s.onayda.mockReturnValue(true);
    s.ilerle(31 * DK);
    expect(s.k.tara()).toEqual([]);
    expect(s.kapat).not.toHaveBeenCalled();
  });

  it('kapanınca iz silinir; kapanmazsa bir süre sonra yeniden denenir', () => {
    const s = kur();
    s.k.acildi(T);
    s.k.olay(T, { olay: 'Stop', sessionId: T });
    s.ilerle(30 * DK);
    expect(s.k.tara()).toEqual([T]);
    s.ilerle(DK);
    expect(s.k.tara()).toEqual([]);
    s.ilerle(30 * DK);
    expect(s.k.tara()).toEqual([T]);
    s.k.kapandi(T);
    s.ilerle(60 * DK);
    expect(s.k.tara()).toEqual([]);
    expect(s.kapat).toHaveBeenCalledTimes(2);
  });

  it('baslat dakikada bir tarar, durdurunca durur', () => {
    vi.useFakeTimers();
    const s = kur();
    s.k.acildi(T);
    s.k.olay(T, { olay: 'Stop', sessionId: T });
    const dur = s.k.baslat();
    s.ilerle(30 * DK);
    vi.advanceTimersByTime(BOSTA_TARAMA_MS);
    expect(s.kapat).toHaveBeenCalledTimes(1);
    dur();
    s.ilerle(60 * DK);
    vi.advanceTimersByTime(BOSTA_TARAMA_MS * 5);
    expect(s.kapat).toHaveBeenCalledTimes(1);
  });
});
