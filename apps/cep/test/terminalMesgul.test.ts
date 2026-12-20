import type { TerminalIsi } from '@ofis/mobil-protokol';
import { expect, it } from 'vitest';
import { dikkatIster, kesKosulu, kesOnerilir, mesgulRozeti, mesgulSatirlari, sureMetni } from '../src/cekirdek/terminalMesgul.js';

const DK = 60_000;
const SIMDI = 10_000_000;
const t = (ek: Partial<TerminalIsi> = {}): TerminalIsi => ({
  termId: '12345678-1234-1234-1234-123456789abc', durum: 'calisiyor', gizli: false, hedefTur: 'proje', projeId: 'ofis',
  uzaktan: true, olusturuldu: 1, guncellendi: 2, ...ek,
});

it('sureMetni', () => {
  expect(sureMetni(0)).toBe('1 dk');
  expect(sureMetni(59 * DK)).toBe('59 dk');
  expect(sureMetni(60 * DK)).toBe('1 sa 0 dk');
  expect(sureMetni(125 * DK)).toBe('2 sa 5 dk');
});

it('mesgulSatirlari kuralları ve sırası', () => {
  expect(mesgulSatirlari(t({ dongu: true }), SIMDI)).toEqual(["Döngüde: bir Stop kancası Claude'u yeniden başlatıyor"]);
  expect(mesgulSatirlari(t({ acikArac: { ad: 'Bash', baslangic: SIMDI - 40 * DK } }), SIMDI)).toEqual(["Bash 40 dk'dır sürüyor"]);
  expect(mesgulSatirlari(t({ sirada: 2 }), SIMDI)).toEqual(['Claude meşgul · mesajın sırada (2)']);
  expect(mesgulSatirlari(t({ durum: 'onayBekliyor', sirada: 1 }), SIMDI)).toEqual(['Claude meşgul · mesajın sırada (1)']);
  expect(mesgulSatirlari(t({ durum: 'yanitBekliyor', sirada: 3 }), SIMDI)).toEqual(['Mesajın sırada (3)']);
  expect(mesgulSatirlari(t({ dongu: true, acikArac: { ad: 'Task', baslangic: SIMDI - 2 * DK }, sirada: 1 }), SIMDI)).toHaveLength(3);
});

it('Son hareket yalnız 3 dk eşiğinde ve araç/döngü yokken', () => {
  expect(mesgulSatirlari(t({ sonOlay: SIMDI - 2 * DK }), SIMDI)).toEqual([]);
  expect(mesgulSatirlari(t({ sonOlay: SIMDI - 3 * DK }), SIMDI)).toEqual(['Son hareket 3 dk önce']);
  expect(mesgulSatirlari(t({ sonOlay: SIMDI - 9 * DK, dongu: true }), SIMDI)).toHaveLength(1);
  expect(mesgulSatirlari(t({ durum: 'yanitBekliyor', sonOlay: SIMDI - 9 * DK }), SIMDI)).toEqual([]);
});

it('gizli ve biten satırda satır yok', () => {
  expect(mesgulSatirlari(t({ gizli: true, sirada: 2 }), SIMDI)).toEqual([]);
  expect(mesgulSatirlari(t({ durum: 'bitti', sirada: 2 }), SIMDI)).toEqual([]);
});

it('kesOnerilir', () => {
  const arac = (dk: number): TerminalIsi['acikArac'] => ({ ad: 'Bash', baslangic: SIMDI - dk * DK });
  expect(kesOnerilir(t({ acikArac: arac(9) }), SIMDI)).toBe(false);
  expect(kesOnerilir(t({ sirada: 1, acikArac: arac(4) }), SIMDI)).toBe(false);
  expect(kesOnerilir(t({ sirada: 1, acikArac: arac(5) }), SIMDI)).toBe(true);
  expect(kesOnerilir(t({ sirada: 1, dongu: true }), SIMDI)).toBe(true);
  expect(kesOnerilir(t({ durum: 'onayBekliyor', sirada: 1, dongu: true }), SIMDI)).toBe(false);
  expect(kesOnerilir(t({ gizli: true, sirada: 1, dongu: true }), SIMDI)).toBe(false);
});

it('mesgulRozeti ve dikkatIster', () => {
  expect(mesgulRozeti(t({ dongu: true }))).toEqual({ etiket: 'Döngüde', ton: 'uyari' });
  expect(mesgulRozeti(t())).toBeNull();
  expect(dikkatIster(t(), SIMDI)).toBe(false);
  expect(dikkatIster(t({ dongu: true }), SIMDI)).toBe(true);
  expect(dikkatIster(t({ durum: 'yanitBekliyor', teslimSorunu: true }), SIMDI)).toBe(true);
});

it('kesKosulu gördüğü açık aracın başlangıcını ve döngüyü taşır', () => {
  expect(kesKosulu(t({ acikArac: { ad: 'Bash', baslangic: 123 } }))).toEqual({ acikArac: 123 });
  expect(kesKosulu(t({ dongu: true }))).toEqual({ dongu: true });
  expect(kesKosulu(t({ dongu: true, acikArac: { ad: 'Bash', baslangic: 5 } }))).toEqual({ acikArac: 5, dongu: true });
});
