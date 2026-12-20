import { describe, expect, it } from 'vitest';
import { kalanGunMetni, kurusaCevir, paraMetni, tarihMetni, zamanMetni } from '../../src/renderer/ortak/bicim.js';
import { kurumKisayolu, kurumListesi, secimKimlikleri, TUMU, VARSAYILAN_KURUMLAR } from '../../src/renderer/ortak/kurumlar.js';

describe('para ve tarih gösterimi', () => {
  it('para tr-TR currency ile biçimlenir ve para birimleri ayrı kalır', () => {
    expect(paraMetni(1500050, 'TRY')).toBe(new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(15000.5));
    expect(paraMetni(100, 'USD')).toContain('$');
    expect(paraMetni(100, 'EUR')).toContain('€');
    expect(paraMetni(null, 'TRY')).toBe('Tutar yok');
  });

  it('takvim tarihi İstanbul saatiyle gün kaymadan gösterilir', () => {
    expect(tarihMetni('2026-12-31')).toMatch(/31/);
    expect(tarihMetni('2026-01-01')).toMatch(/1.*2026/);
    expect(tarihMetni(null)).toBe('Tarih yok');
    // 31 Ara 22:30 UTC = 1 Oca 01:30 İstanbul
    expect(zamanMetni(Date.UTC(2026, 11, 31, 22, 30))).toMatch(/1 Oca 2027/);
  });

  it('kalan gün ve kuruş çevirisi', () => {
    expect(kalanGunMetni(0)).toBe('Bugün');
    expect(kalanGunMetni(-3)).toBe('3 gün gecikti');
    expect(kalanGunMetni(5)).toBe('5 gün kaldı');
    expect(kalanGunMetni(null)).toBe('Tarih eksik');
    expect(kurusaCevir('15.000,50')).toBe(1500050);
    expect(kurusaCevir('1500')).toBe(150000);
    expect(kurusaCevir('12,5')).toBe(1250);
    expect(kurusaCevir('abc')).toBeNull();
    expect(kurusaCevir('-5')).toBeNull();
    // Kayan nokta kuruşu kaydırmaz; güvenli tamsayıyı aşan değer reddedilir.
    expect(kurusaCevir('40.000.000.000.000,02')).toBe(4_000_000_000_000_002);
    expect(kurusaCevir('0,07')).toBe(7);
    expect(kurusaCevir('1.005')).toBe(100_500);
    expect(kurusaCevir('90.071.992.547.409,93')).toBeNull();
  });
});

describe('kurum seçici', () => {
  it('⌘1–⌘6 Tümü ve kurumları seçer; varsayılan liste yalnız meanval + kisisel', () => {
    const ids = secimKimlikleri(VARSAYILAN_KURUMLAR);
    expect(ids).toEqual([TUMU, 'meanval', 'kisisel']);
    expect(ids[0]).toBe(TUMU);
    const tus = (key: string, ek = {}) => ({ key, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...ek });
    expect(kurumKisayolu(tus('1'))).toBe(0);
    expect(kurumKisayolu(tus('6'))).toBe(5);
    expect(kurumKisayolu(tus('7'))).toBeNull();
    expect(kurumKisayolu(tus('1', { metaKey: false }))).toBeNull();
    expect(kurumKisayolu(tus('1', { shiftKey: true }))).toBeNull();
  });

  it('verideki bilinmeyen kurum listeye eklenir, bilinenler tekrarlanmaz', () => {
    const liste = kurumListesi(new Map([['ortak-proje', 'Ortak Proje'], ['meanval', 'Meanval']]));
    expect(liste.filter((k) => k.id === 'meanval')).toHaveLength(1);
    expect(liste.at(-1)?.ad).toBe('Ortak Proje');
  });
});
