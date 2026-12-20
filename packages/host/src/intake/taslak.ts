// Taslak yardımcıları: boş taslak, alan açıklamaları, soru grupları ve eksik alan seçimi.
import { INTAKE_ALAN_ADLARI, INTAKE_SORU_METINLERI, type IntakeAlanAdi, type IntakeSoru, type IntakeTaslagi } from '@ofis/contracts';

/** Tüm alanlar "bilinmiyor"; yalnız kurum varsayılan Meanval. */
export function bosTaslak(): IntakeTaslagi {
  const taslak: Record<string, unknown> = {};
  for (const ad of INTAKE_ALAN_ADLARI) taslak[ad] = { deger: null, kaynak: 'cikarim', durum: 'bilinmiyor' };
  // Varsayılan kurum Meanval'dir (v4 §26.3); kullanıcı "Diğer" ile değiştirebilir.
  taslak.kurum = { deger: { secim: 'meanval' }, kaynak: 'cikarim', durum: 'dolu' };
  return taslak as IntakeTaslagi;
}

/** Modele verilen alan sözlüğü (ad: değer biçimi). */
export const ALAN_ACIKLAMALARI: Readonly<Record<IntakeAlanAdi, string>> = {
  customerId: 'string, mevcut müşteri kimliği (yalnız kullanıcı verirse)',
  musteriAd: 'string, müşteri/kişi adı',
  firma: 'string, firma adı',
  mevcutMusteri: 'boolean, mevcut müşteri mi',
  kurum: '{secim:"meanval"|"diger", kurumId?:string}',
  iletisimKisi: 'string, iletişim kurulacak kişi',
  email: 'string, e-posta',
  telefon: 'string, telefon',
  iletisimTercihi: 'string, tercih edilen iletişim yolu',
  baslik: 'string, işin başlığı',
  aciklama: 'string, işin kısa açıklaması',
  sayfalar: 'string[], sayfa/bölüm listesi',
  ornekler: 'string[], örnek/referans siteler',
  kapsamDisi: 'string[], kapsam dışı işler',
  fiyat: '{tutarKurus:int (kuruş; 15.000 TL = 1500000), paraBirimi:"TRY"|"USD"|"EUR"…, aciklama?:string}',
  odemePlani: '[{key:string, tutarKurus:int, paraBirimi:string, vade:"YYYY-MM-DD"|null, aciklama:string|null}]',
  hizmetFiyataDahil: 'boolean, domain/hosting/bakım tutarı proje fiyatına dahil mi',
  baslangic: '"YYYY-MM-DD" ya da kullanıcının göreli ifadesi olduğu gibi (örn. "önümüzdeki pazartesi")',
  bitis: '"YYYY-MM-DD" ya da kullanıcının göreli ifadesi olduğu gibi',
  yenilenenHizmetler: '[{key, type:"domain"|"hosting"|"bakim"|"diger", label, provider|null, periodStart|null, periodEnd|null, tutarKurus|null, paraBirimi|null}]',
  domain: '{alanAdi:string, registrar:string|null, sahibi:string|null, bitis:"YYYY-MM-DD"|null}',
  coolifyHedefi: '{panelId:string|null, applicationUuid:string|null, hedefNotu:string|null}',
  gecerlilik: '{gun:int|null, tarih:"YYYY-MM-DD"|null}, teklif geçerliliği',
  proje: '{projeAdi:string, yerelKlasor:string|null, repo:string|null, durum:"gecici"|"aktif"}',
  musteridenBeklenenler: '[{soru:string, yanit:string|null, tarih:"YYYY-MM-DD"|null, sorumlu:string|null}]',
};

/** Soru sırası: ilişkili alanlar bir arada (en çok üç soru bir gruptan gelir). */
export const SORU_GRUPLARI: readonly (readonly IntakeAlanAdi[])[] = [
  ['musteriAd', 'firma', 'mevcutMusteri'],
  ['email', 'telefon', 'iletisimKisi'],
  ['baslik', 'aciklama', 'sayfalar'],
  ['fiyat', 'hizmetFiyataDahil', 'odemePlani'],
  ['baslangic', 'bitis', 'gecerlilik'],
  ['yenilenenHizmetler', 'domain', 'coolifyHedefi'],
  ['proje', 'musteridenBeklenenler', 'kapsamDisi'],
  ['iletisimTercihi', 'ornekler', 'customerId'],
];

export const SORU_METINLERI = INTAKE_SORU_METINLERI;

/**
 * Yeni müşteride ("Mevcut müşteri: Hayır") müşteri kimliği beklenmez; eksik sayılmaz, sorulmaz.
 * Dönem sonu boş yenilenen hizmet ve vadesi boş taksit dolu olsa da eksiktir (kayıt ister; form yeniden sorar).
 */
export function eksikMi(taslak: IntakeTaslagi, ad: IntakeAlanAdi): boolean {
  if (ad === 'customerId' && taslak.mevcutMusteri.deger === false) return false;
  if (ad === 'yenilenenHizmetler' && (taslak.yenilenenHizmetler.deger ?? []).some((h) => h.periodEnd === null)) return true;
  // Vadesi boş taksit iş kabul kaydında geçmez: eksik sayılır, form planı yeniden sorar.
  if (ad === 'odemePlani' && (taslak.odemePlani.deger ?? []).some((o) => o.vade === null)) return true;
  return taslak[ad].durum === 'bilinmiyor';
}

export function eksikAlanlar(taslak: IntakeTaslagi): IntakeAlanAdi[] {
  return INTAKE_ALAN_ADLARI.filter((ad) => eksikMi(taslak, ad));
}

/**
 * Taslak form soruları (0 token): ilk eksik alanı içeren gruptan en çok üç ilişkili alan.
 * Fiyat bilinmiyorsa taksit planı sorulmaz (kesinleştirilemez, §20.2).
 */
export function formSorulari(taslak: IntakeTaslagi, en = 3): IntakeSoru[] {
  for (const grup of SORU_GRUPLARI) {
    const bos = grup.filter((ad) => eksikMi(taslak, ad) && !(ad === 'odemePlani' && taslak.fiyat.durum !== 'dolu'));
    if (bos.length > 0) return bos.slice(0, en).map((ad) => ({ alan: ad, soru: SORU_METINLERI[ad] }));
  }
  return [];
}
