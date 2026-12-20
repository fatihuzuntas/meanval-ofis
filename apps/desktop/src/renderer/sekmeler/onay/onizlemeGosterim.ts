// Onay diyaloğu ve kart hatası için saf gösterim: Türkçe alan etiketi, para biçimi ve Showcase hata metinleri.
import type { OneriOnizleme } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { kurGunuMetni, kurMetni } from '../../ortak/kurGosterim.js';
import { hataKoduMetni } from '../../durum/hataMetinleri.js';

const ALAN_ETIKETLERI: Readonly<Record<string, string>> = {
  kind: 'Teklif türü', title: 'Başlık', sections: 'Kalem sayısı', valid_until: 'Geçerlilik', parent_proposal_id: 'Üst teklif', duzeltme_etiketi: 'Düzeltme etiketi', installments: 'Taksit sayısı', first_due_date: 'İlk vade', last_due_date: 'Son vade', surum: 'Katalog sürümü', hucreler: 'Hücre sayısı',
  type: 'Belge türü', total_minor: 'Toplam', payments: 'Alacak sayısı', note: 'Not',
  invoice_exempt: 'Fatura muafiyeti', invoice_exempt_reason: 'Muafiyet gerekçesi',
  invoice_no: 'Belge numarası', invoice_date: 'Belge tarihi', ettn: 'ETTN',
  vat_rate_bp: 'KDV oranı (baz puan)', vat_amount_minor: 'KDV tutarı', cancel_reason: 'İptal gerekçesi',
  amount_minor: 'Tutar',
  remainder_minor: 'Kalan parça',
  currency: 'Para birimi',
  period_start: 'Dönem başlangıcı',
  period_end: 'Dönem bitişi',
  period_years: 'Dönem (yıl)',
  anchor_date: 'Bakım kök tarihi',
  included_until: 'Bakıma dahil bitiş',
  annual_fee_deferred_until: 'Hatırlatma tarihi',
  annual_fee_deferral_reason: 'Hatırlatma notu',
  status: 'Durum',
  odeme_sil: 'Silinecek alacak', sebep: 'Silme sebebi',
  teklif: 'Teklif', teklif_toplam: 'Teklif toplamı', teklif_gecerlilik: 'Geçerlilik', teklif_durum: 'Teklif durumu',
  paid_date: 'Ödeme tarihi',
  collection_ref: 'Dekont',
  'service.amount_minor': 'Bakım satırı yıllık tutarı',
  'service.period_start': 'Bakım satırı dönem başlangıcı',
  'service.period_end': 'Bakım satırı dönem bitişi',
  kalan: 'Sonraki karta kalan', backend: 'Backend', faturali: 'Faturalı iş',
  settled_try_minor: 'Alınan TL', fx_rate: 'Kur', fx_rate_e4: 'Kur', fx_rate_date: 'Kur günü', fx_source: 'Kur kaynağı',
  covered_minor: 'Karşılanan tutar', shortfall_minor: 'Eksik kalan', description_html: 'Açıklama',
  relationship: 'İlişki', provider: 'Sağlayıcı', account_owner: 'Hesap sahibi', payer: 'Ödeyen', charge_mode: 'Yansıtma', is_active: 'Etkin',
  identifier: 'Tanımlayıcı', service_type: 'Hizmet türü', label: 'Etiket', yeni_hizmet: 'Yeni hizmet', yeni_musteri: 'Yeni müşteri',
  hizmet_guncelle: 'Hizmet güncelleme', hizmet_ekle: 'Yeni hizmet', diger_satirlar: 'Diğer satırlar',
  acik_odeme_notu: 'Uyarı: pasife alınan hizmetin açık ödemesi var (ödeme ayrı "Sil" kartıyla silinir)',
  alacak_tutari_notu: 'Not: alacaklara etkisi',
  musteri_aktif_notu: 'Not: müşteri durumu', pasif_musteri_notu: 'Uyarı: pasif müşteride kalanlar',
  musteri_adi: 'Müşteri', acik_ana_taslak_adedi: 'Uyarı: müşterinin açık ana teklif taslağı (İş Kabul de açmış olabilir)',
};
/** Onay diyaloğunda vurgulanan alanlar (ör. aynı müşteride ikinci ana taslak). */
const UYARI_ALANLARI: ReadonlySet<string> = new Set([
  'acik_ana_taslak_adedi', 'acik_odeme_notu', 'alacak_tutari_notu', 'musteri_aktif_notu', 'pasif_musteri_notu',
]);
const KUR_KAYNAKLARI: Readonly<Record<string, string>> = { tcmb_satis: 'TCMB döviz satış', tcmb: 'TCMB döviz satış', elle: 'Elle girildi' };
const KUR_ALANLARI: ReadonlySet<string> = new Set(['fx_rate', 'fx_rate_e4']);
const TUTAR_ALANLARI: ReadonlySet<string> = new Set(['amount_minor', 'remainder_minor', 'service.amount_minor', 'total_minor', 'vat_amount_minor', 'settled_try_minor', 'covered_minor', 'shortfall_minor']);
/** Alacağın biriminden bağımsız, her zaman TL olan tutar alanları. */
const TL_ALANLARI: ReadonlySet<string> = new Set(['settled_try_minor']);
/** Onay diyaloğunda gösterilecek "true/false" değerleri. */
const MANTIK_ALANLARI: ReadonlySet<string> = new Set(['faturali', 'invoice_exempt', 'is_active']);
/** Showcase sabit değerleri Türkçe gösterilir (ilişki, sahiplik, yansıtma, müşteri ve teklif durumu). */
const SABIT_DEGERLER: Readonly<Record<string, string>> = {
  dogrudan: 'Doğrudan', ortak_uzerinden: 'Ortak üzerinden', ic_marka: 'İç marka', biz: 'Biz', musteri: 'Müşteri', bilinmiyor: 'Bilinmiyor',
  teklif: 'Teklif', aktif: 'Aktif', pasif: 'Pasif', tamamlandi: 'Tamamlandı',
  taslak: 'Taslak', gonderildi: 'Gönderildi', kabul: 'Kabul', red: 'Red',
  ayri: 'Ayrı', bakima_dahil: 'Bakıma dahil', yok: 'Yok', dogrulanacak: 'Doğrulanacak',
};
const SABIT_ALANLAR: ReadonlySet<string> = new Set(['relationship', 'account_owner', 'payer', 'charge_mode', 'teklif_durum']);
const GUN = /^\d{4}-\d{2}-\d{2}$/;
/** Yalnız tarih alanları biçimlenir; belge numarası gibi serbest metin onaya giden haliyle gösterilir. */
const TARIH_ALANLARI: ReadonlySet<string> = new Set([
  'invoice_date', 'period_start', 'period_end', 'anchor_date', 'included_until', 'annual_fee_deferred_until', 'paid_date',
  'service.period_start', 'service.period_end', 'valid_until', 'teklif_gecerlilik', 'first_due_date', 'last_due_date',
]);

export interface GosterimSatiri { etiket: string; onceki: string; yeni: string; uyari?: true }

/** Önizleme alanlarını okunur satırlara çevirir; tutar kuruştan para birimiyle biçimlenir. */
export function onizlemeSatirlari(o: OneriOnizleme, kartParaBirimi: string | null): GosterimSatiri[] {
  const alanlar = o.degisiklik.alanlar;
  // Birim değişiminde eski tutar eski birimle, yeni tutar yeni birimle biçimlenir (15.000 TL → 100 $).
  const birim = alanlar.find((a) => a.alan === 'currency');
  const yeniPara = birim?.yeni ?? kartParaBirimi ?? 'TRY';
  const oncekiPara = birim?.onceki ?? yeniPara;
  const deger = (alan: string, v: string | null, para: string): string => {
    if (v === null) return '—';
    if (TUTAR_ALANLARI.has(alan) && /^\d+$/.test(v)) return paraMetni(Number(v), TL_ALANLARI.has(alan) ? 'TRY' : para);
    if (KUR_ALANLARI.has(alan) && /^\d+$/.test(v)) return kurMetni(Number(v));
    if (alan === 'kind' && v === 'ana') return 'Ana teklif';
    if (alan === 'fx_source') return KUR_KAYNAKLARI[v] ?? v;
    if (alan === 'fx_rate_date' && GUN.test(v)) return kurGunuMetni(v);
    if (alan === 'status' && v === 'odendi') return 'Ödendi';
    if (alan === 'status') return SABIT_DEGERLER[v] ?? v;
    if (SABIT_ALANLAR.has(alan)) return SABIT_DEGERLER[v] ?? v;
    if (MANTIK_ALANLARI.has(alan) && (v === 'true' || v === 'false')) return v === 'true' ? 'Evet' : 'Hayır';
    return TARIH_ALANLARI.has(alan) && GUN.test(v) ? tarihMetni(v) : v;
  };
  return alanlar.map((a) => ({
    etiket: ALAN_ETIKETLERI[a.alan] ?? a.alan, onceki: deger(a.alan, a.onceki, oncekiPara), yeni: deger(a.alan, a.yeni, yeniPara),
    ...(UYARI_ALANLARI.has(a.alan) ? { uyari: true as const } : {}),
  }));
}

const KART_HATA_METINLERI: Readonly<Record<string, string>> = {
  maintenance_period_exists: 'Bu dönemin bakım alacağı Showcase\'te zaten var; eşitleme sonrası kartı yeniden gözden geçir.',
  period_not_on_anchor: 'Dönem sınırları kök tarihine oturmuyor; kök ve dönem tarihlerini düzelt.',
  period_out_of_window: 'Bu dönem için şu an alacak açılamaz (yalnız önceki, mevcut ya da 45 gün içindeki dönem).',
  period_included: 'Bu dönem bakıma dahil; alacak açılmaz.',
  payment_not_open: 'Alacak artık açık değil; eşitleme sonrası kartı yeniden gözden geçir.',
  anchor_missing: 'Bakım satırında kök tarihi yok; önce kökü ata.',
  relationship_not_direct: 'Müşteri ilişkisi doğrudan değil; bakım alacağı açılmaz.',
  deferral_out_of_range: 'Hatırlatma tarihi yarından sonra ve en çok bir yıl içinde olmalı.',
  currency_unsupported: 'Satırın para birimi desteklenmiyor (TRY, USD, EUR); hizmeti Showcase\'te kontrol et.',
  revision_conflict: 'Kayıt Showcase\'te değişti; önizlemeyi yenile.',
  onizleme_bayat: 'Kayıt değişti; önizlemeyi yenile.',
  maintenance_service_exists: 'Müşterinin zaten etkin bir bakım satırı var.',
  anchor_immutable: 'Bakım alacağı olan satırın kökü değiştirilemez.',
  included_not_on_anchor: 'Bakıma dahil bitiş bir dönem bitişine denk gelmeli.',
  amount_missing: 'Tutar eksik.',
  paid_date_out_of_range: 'Ödeme tarihi gelecekte ya da 2015 öncesinde olamaz.',
  split_amount_invalid: 'İlk parça toplamdan küçük ve sıfırdan büyük olmalı.',
  settlement_same_currency: 'Alacak zaten TL; alınan TL ile kapatılmaz. Tahsilatı TL olarak girme.',
  settlement_mismatch: 'Alınan TL, kur ve karşılık birbirini tutmuyor; tutarı ve kuru kontrol et.',
  settlement_out_of_range: 'Alınan TL alacağın karşılığından çok farklı; tutarı ya da kuru kontrol et.',
  open_payment_exists: 'Hizmetin açık ödemesi var; yansıtma "yok"/"bakıma dahil" yapılamaz ve tutar girilemez. Önce açık ödemeyi sil.',
  ownership_invalid: 'Hesap sahibi, ödeyen ve yansıtma birbiriyle tutarsız; sahiplik alanlarını düzelt.',
  identifier_conflict: 'Bu alan adı başka bir etkin hizmette zaten ayrı ya da doğrulanacak yansıtılıyor.',
  slug_conflict: 'Bu kısa ad (slug) başka bir müşteride var; farklı bir ad seç.',
  invalid_request: 'Showcase isteği geçersiz buldu; alanları (alan adı, sahiplik, tutar) kontrol edip kartı yeniden aç.',
  customer_archived: 'Müşteri arşivli; Ofis\'ten düzeltme yazılamaz.',
  payment_not_found: 'Ödeme Showcase\'te bulunamadı; eşitleme sonrası kartı yeniden gözden geçir.',
  payment_already_invoiced: 'Ödemeye fatura bağlı; faturalı ödeme silinemez.',
  payment_proposal_linked: 'Ödeme bir teklif taksidine bağlı; Ofis\'ten silinemez.',
  payment_has_splits: 'Ödemenin kısmi tahsilat parçaları var; silinemez.',
  proposal_not_found: 'Teklif Showcase\'te bulunamadı; eşitleme sonrası kartı yeniden gözden geçir.',
  proposal_installments_exist: 'Teklifin taksitleri var; toplam, para birimi ya da durum bu kartla değiştirilemez.',
  fx_date_out_of_range: 'Kur günü ödeme gününden önce ve yakın bir tarih olmalı.',
};

/**
 * Önizleme hatası: `yansima_eski`te host'un açıklaması gösterilir (Showcase v6 eksik mi, yansıma mı bayat; yerel onay ya
 * da "Dolar olarak alındı" yolu). Diğer kodlarda ortak Türkçe metin.
 */
export function onizlemeHataMetni(s: { kod: string; mesaj: string }): string {
  return s.kod === 'yansima_eski' && s.mesaj.trim() !== '' ? s.mesaj : hataKoduMetni(s.kod) ?? s.mesaj;
}

/** Kart üzerindeki son işlem hatasının Türkçe metni; bilinmeyen kod olduğu gibi gösterilir. */
export function kartHataMetni(kod: string): string {
  return KART_HATA_METINLERI[kod] ?? hataKoduMetni(kod) ?? `İşlem durumu: ${kod}`;
}
