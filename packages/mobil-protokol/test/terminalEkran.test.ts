// Terminal ekranı yükleri: terminal.ekran.iste, terminal.tus, terminal.kapat (tel → mac), terminal.ekran (mac → tel).
import { describe, expect, it } from 'vitest';
import {
  birlesimHamAnahtari, CANLI_TURLER, kimlikUret, MacYukSemasi, TelYukSemasi, TERMINAL_TUSLARI, TUR_SINIFI, type MacYuk,
} from '../src/index.js';

const ID = kimlikUret();
const T = '12345678-1234-1234-1234-123456789abc';
const ekran = { tur: 'terminal.ekran', modRev: 0, termId: T, satirlar: ['Do you trust this folder?', '❯ 1. Yes'], sutun: 120, zaman: 5 };

describe('terminal.ekran.iste ve terminal.kapat', () => {
  it.each(['terminal.ekran.iste', 'terminal.kapat'])('%s kabul ve red', (tur) => {
    expect(TelYukSemasi.safeParse({ tur, islemId: ID, gorevId: T }).success).toBe(true);
    for (const y of [
      { tur, islemId: ID, gorevId: 'g1' }, { tur, islemId: 'kisa', gorevId: T }, { tur, islemId: ID },
      { tur, islemId: ID, gorevId: T, fazla: 1 },
    ]) expect(TelYukSemasi.safeParse(y).success).toBe(false);
    expect(TUR_SINIFI[tur as 'terminal.kapat']).toBe('anlik');
  });
});

describe('terminal.tus', () => {
  it('yalnız sabit tuş kümesi; ham metin yok', () => {
    for (const tus of TERMINAL_TUSLARI) expect(TelYukSemasi.safeParse({ tur: 'terminal.tus', islemId: ID, gorevId: T, tus }).success).toBe(true);
    for (const tus of ['6', 'a', '\r', 'enter ', 'ctrl-d', '']) {
      expect(TelYukSemasi.safeParse({ tur: 'terminal.tus', islemId: ID, gorevId: T, tus }).success).toBe(false);
    }
    expect(TelYukSemasi.safeParse({ tur: 'terminal.tus', islemId: ID, gorevId: T, tus: 'enter', metin: 'x' }).success).toBe(false);
    expect(TUR_SINIFI['terminal.tus']).toBe('anlik');
  });
});

describe('terminal.ekran', () => {
  it('kabul: boş, imleçli, sınırda', () => {
    expect(MacYukSemasi.safeParse({ ...ekran, satirlar: [] }).success).toBe(true);
    expect(MacYukSemasi.safeParse({ ...ekran, imlecSatir: 79 }).success).toBe(true);
    expect(MacYukSemasi.safeParse({ ...ekran, satirlar: Array.from({ length: 80 }, () => 'x'.repeat(300)), sutun: 300 }).success).toBe(true);
  });

  it.each([
    { ...ekran, satirlar: Array.from({ length: 81 }, () => '') },
    { ...ekran, satirlar: ['x'.repeat(301)] },
    { ...ekran, sutun: 0 }, { ...ekran, sutun: 301 },
    { ...ekran, imlecSatir: 80 }, { ...ekran, imlecSatir: -1 },
    { ...ekran, termId: 'g1' }, { ...ekran, modRev: undefined }, { ...ekran, zaman: -1 }, { ...ekran, fazla: 1 },
  ])('red: %j', (y) => {
    expect(MacYukSemasi.safeParse(y).success).toBe(false);
  });

  it('durum sınıfında, canlı (saklanmaz), canlı zarf birleşmez', () => {
    const y: MacYuk = MacYukSemasi.parse(ekran);
    expect(TUR_SINIFI['terminal.ekran']).toBe('durum');
    expect(CANLI_TURLER.has('terminal.ekran')).toBe(true);
    expect(birlesimHamAnahtari(y)).toBeNull();
  });
});
