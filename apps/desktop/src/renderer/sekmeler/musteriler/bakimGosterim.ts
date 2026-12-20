// Bakım (yıllık ücret) etiket ve tonları; Müşteriler, Vadeler ve Onay kutusu ortak kullanır.
import type { BakimHizmetAdimi, BakimIhlalKodu, BakimKalemTuru, BakimRozeti, BakimTakvimAdimi } from '@ofis/contracts';
import type { Ton } from '../../tasarim/ton.js';

export const BAKIM_ROZET_ETIKETLERI: Readonly<Record<BakimRozeti, string>> = {
  tamam: 'Yıllık ücret tamam',
  ihlal: 'Yıllık ücret ihlali',
  ertelendi: 'Hatırlatma kuruldu',
  kapsam_disi: 'Kapsam dışı',
  kok_eksik: 'Bakım kökü eksik',
};

export const BAKIM_ROZET_TONU: Readonly<Record<BakimRozeti, Ton>> = {
  tamam: 'iyi',
  ihlal: 'hata',
  ertelendi: 'durgun',
  kapsam_disi: 'durgun',
  kok_eksik: 'uyari',
};

export const BAKIM_IHLAL_ETIKETLERI: Readonly<Record<BakimIhlalKodu | 'kok_eksik', string>> = {
  bakim_yok: 'Bakım satırı yok',
  tutar_yok: 'Bakım tutarı yok',
  donem_alacagi_yok: 'Bu dönem için alacak açılmamış',
  donem_tahsil_edilmedi: 'Biten dönem tahsil edilmedi',
  kok_eksik: 'Bakım kökü (başlangıç tarihi) eksik',
};

export const TAKVIM_ADIMI_ETIKETLERI: Readonly<Record<BakimTakvimAdimi, string>> = {
  fiyat_onerisi: 'Fiyat önerisi',
  taslak: 'Yenileme taslağı',
  hatirlatma: 'Hatırlatma',
  vade: 'Vade günü',
  gecikme_7: '7 gün gecikti',
  gecikme_30: '30 gün gecikti',
  tahsilat_taslagi: 'Tahsilat taslağı',
  saglayicida_yenile: 'Sağlayıcıda yenile',
  gozlem_dogrular: 'Gözlem doğrular',
  musteriye_haber: 'Hatırlat: yenileme yaklaşıyor',
  musteriye_haber_tekrar: 'Hatırlat: son hafta',
  bitis_gecti: 'Bitiş geçti',
};

export const TAKVIM_ADIMI_TONU: Readonly<Record<BakimTakvimAdimi, Ton>> = {
  fiyat_onerisi: 'surec',
  taslak: 'surec',
  hatirlatma: 'uyari',
  vade: 'uyari',
  gecikme_7: 'hata',
  gecikme_30: 'hata',
  tahsilat_taslagi: 'surec',
  saglayicida_yenile: 'uyari',
  gozlem_dogrular: 'surec',
  musteriye_haber: 'surec',
  musteriye_haber_tekrar: 'uyari',
  bitis_gecti: 'hata',
};

export const KALEM_TURU_ETIKETLERI: Readonly<Record<BakimKalemTuru, string>> = {
  bakim: 'Bakım',
  biz_oder_yansit: 'Biz öder, yansıt',
  musteri_oder: 'Müşteri ya da üçüncü kişi öder',
};

/** hizmetId → takvim adımı; sonuç bilinmeyen hizmet için undefined. */
export function adimHaritasi(adimlar: readonly BakimHizmetAdimi[] | undefined): ReadonlyMap<string, BakimHizmetAdimi> {
  return new Map((adimlar ?? []).map((a) => [a.hizmetId, a]));
}

/** müşteriId → rozet. */
export function rozetHaritasi(
  musteriler: readonly { musteriId: string; rozet: BakimRozeti }[] | undefined,
): ReadonlyMap<string, BakimRozeti> {
  return new Map((musteriler ?? []).map((m) => [m.musteriId, m.rozet]));
}
