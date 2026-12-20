// Maske inceltme: tutar OLMAYAN ay adlı tarih, saat, süre, e-posta ve alan adı korunur; para bitişiğinde ya da
// finans sözcüğü geçen cümlede istisna uygulanmaz (varsayılan red sürer).
import { describe, expect, it } from 'vitest';
import { TUTAR_GIZLI, tutarMaskele } from '../../src/intake/finans.js';

const KORUNAN: Readonly<Record<string, readonly string[]>> = {
  'ay adlı tarih': ['15 Aralık', '3 Ocak 2027', '15 Aralıkta', "15 Aralık'ta", '15 aralik', '1 Şubat', "3 Ocak 2027'de", '30 EYLÜL'],
  saat: ['14:30', 'saat 9', "saat 9'da", 'saat 14:30', '09:05', "14:30'da"],
  süre: ['30 gün', '2 hafta', '6 ay', '1 yıl', '30 günde', '6 ayda', '30 gun', '1 yil', '1 yıl 2 ay', '2 hafta 3 gün'],
  'e-posta': ['info2@site2go.com', 'ali.veli99@ornek.com.tr'],
  // Rakamlı alan adı korunmaz (Fable 1: "45bin.yarisi" alan adı sayılıyordu); harfli olan korunur.
  'alan adı': ['sitego.com', 'www.ajans.net', "sitego.com'a", 'kanarya-alanadi.com.tr'],
};

describe('maske istisnaları: tutar olmayan biçimler korunur', () => {
  for (const [tur, ornekler] of Object.entries(KORUNAN)) {
    it.each(ornekler)(`${tur}: "%s" olduğu gibi kalır`, (ifade) => {
      expect(tutarMaskele(`teslim ${ifade} olsun`)).toBe(`teslim ${ifade} olsun`);
    });
  }

  it('cümle sınırı: finans sözcüğü başka cümledeyse tarih korunur, tutar maskelenir', () => {
    expect(tutarMaskele('Başlangıç 15 Aralık. Fiyat 20 bin')).toBe(`Başlangıç 15 Aralık. Fiyat ${TUTAR_GIZLI}`);
    expect(tutarMaskele('Teslim 3 Ocak 2027\n45000 TL')).toBe(`Teslim 3 Ocak 2027\n${TUTAR_GIZLI}`);
  });

  it('istisna olmayan benzerler korunmaz', () => {
    // "-lık" ekli süre hizmet bedelidir (Fable 2); alan adında yalnız tutar etiketi ("x2.tl", "15k.com") reddedilir (dalga 14).
    for (const m of ['6 ayakkabı', '3.ay', 'x2.tl', '32 Aralık', '25:00', 'saat 25', '3 sayfa', 'Bölüm 2', '2 haftalık', '6 aylık',
      '1 yıllık', '15k.com', '2024.net', "45bin.com'a"]) {
      expect(tutarMaskele(m)).toContain(TUTAR_GIZLI);
    }
    for (const m of ['site2go.com', 'www.ajans24.net', "site2go.com'a"]) expect(tutarMaskele(m)).toBe(m);
  });
});

/** Karşı örnekler: istisna para bitişiğinde ya da finans bağlamında uygulanmaz, rakam kalmaz. */
const KARSI: readonly string[] = [
  '15 bin', '30 güne 5000', 'ayda 750', '15 Aralık 5000 TL', '₺ 15 Aralık', '15 Aralık TL', '15k 3 Ocak', '5000 30 gün',
  '2 hafta $', 'saat 9 bin', '6 ay 2 milyon', '1 yıl 3k',
  'fiyat 30 gün geçerli', 'ücret 2 haftada', 'tutar 15 Aralık', 'ilk taksit 15 Aralıkta', 'ödeme 3 Ocak 2027',
  'kalanı 15 Aralıkta ödenecek', 'bütçe 6 ay', 'kapora 14:30 itibarıyla', 'peşinat saat 9', 'indirim 1 yıl', 'KDV 2 hafta',
  'fiyat için info2@site2go.com', 'bütçe site2go.com üzerinden', 'ODEME 1 YIL',
];

describe('maske istisnaları: karşı örnekler maskelenir', () => {
  it.each(KARSI)('"%s" içinde rakam kalmaz', (ifade) => {
    const m = tutarMaskele(ifade);
    expect(m).toContain(TUTAR_GIZLI);
    expect(m).not.toMatch(/\d/);
  });

  it('yalnız finans bitişiğindeki istisna düşer; aynı satırdaki bağımsız cümle etkilenmez', () => {
    expect(tutarMaskele('30 güne 5000')).toBe(`${TUTAR_GIZLI} güne ${TUTAR_GIZLI}`);
    expect(tutarMaskele('kişi 15 Aralık')).toBe('kişi 15 Aralık');
  });
});
