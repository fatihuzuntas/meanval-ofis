import { describe, expect, it } from 'vitest';
import { GUN_MS, HAFTALIK_MS, SAAT_MS, sonrakiTarama, uyariBelirle, vadesiGeldi, type TaramaDurumu } from '../../src/kesif/takvim.js';

const TABAN: TaramaDurumu = {
  sonDenemeAt: 1_000, desteklenmiyor: false, sonDurum: 'tamam', kalanGun: 200, ardisikHata: 0, hataKodu: null, bekleSn: null,
};

describe('keşif takvimi', () => {
  it('hiç gözlem yoksa hemen', () => {
    expect(sonrakiTarama({ ...TABAN, sonDenemeAt: null })).toBe(0);
    expect(vadesiGeldi({ ...TABAN, sonDenemeAt: null }, 0)).toBe(true);
  });

  it('uzak bitiş haftalık; 45 günden az (geçmiş dahil) ve bulunamadi günlük', () => {
    expect(sonrakiTarama(TABAN)).toBe(1_000 + HAFTALIK_MS);
    expect(sonrakiTarama({ ...TABAN, kalanGun: 45 })).toBe(1_000 + HAFTALIK_MS);
    expect(sonrakiTarama({ ...TABAN, kalanGun: 44 })).toBe(1_000 + GUN_MS);
    expect(sonrakiTarama({ ...TABAN, kalanGun: -1 })).toBe(1_000 + GUN_MS);
    expect(sonrakiTarama({ ...TABAN, sonDurum: 'bulunamadi', kalanGun: null })).toBe(1_000 + GUN_MS);
    expect(sonrakiTarama({ ...TABAN, desteklenmiyor: true, sonDurum: null })).toBe(1_000 + HAFTALIK_MS);
  });

  it('hata geri çekilmesi 1 sa, 6 sa, 24 sa; hız sınırı Retry-After (en çok 24 sa)', () => {
    const hata = { ...TABAN, sonDurum: 'hata' as const, hataKodu: 'erisilemedi' as const };
    expect(sonrakiTarama({ ...hata, ardisikHata: 1 })).toBe(1_000 + SAAT_MS);
    expect(sonrakiTarama({ ...hata, ardisikHata: 2 })).toBe(1_000 + 6 * SAAT_MS);
    expect(sonrakiTarama({ ...hata, ardisikHata: 5 })).toBe(1_000 + GUN_MS);
    expect(sonrakiTarama({ ...hata, hataKodu: 'hiz_siniri', ardisikHata: 1, bekleSn: 120 })).toBe(1_000 + 120_000);
    expect(sonrakiTarama({ ...hata, hataKodu: 'hiz_siniri', ardisikHata: 1, bekleSn: 999_999 })).toBe(1_000 + GUN_MS);
    expect(vadesiGeldi({ ...hata, ardisikHata: 1 }, 1_000 + SAAT_MS - 1)).toBe(false);
  });

  it('uyarı sınırları: 44 ve 45 gün, −1', () => {
    expect(uyariBelirle(44)).toBe('yaklasiyor');
    expect(uyariBelirle(45)).toBe('yok');
    expect(uyariBelirle(0)).toBe('yaklasiyor');
    expect(uyariBelirle(-1)).toBe('gecti');
    expect(uyariBelirle(null)).toBe('bilinmiyor');
  });
});
