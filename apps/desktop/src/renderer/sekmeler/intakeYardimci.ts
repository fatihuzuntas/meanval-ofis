// İş Kabul saf yardımcıları: alan etiketleri, değer gösterimi, eksik alan rozeti, müşteri seçimi.
import {
  INTAKE_ALAN_ETIKETLERI, INTAKE_DURUM_ETIKETLERI, type IntakeAlanAdi, type IntakeDurumu, type IntakeOnizleme,
  type IntakeTaslagi,
} from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../ortak/bicim.js';

export { duzeltmeSorulari, formBaslangici } from './intakeHizmet.js';

/** Alan etiketleri host önizleme satırlarıyla aynı kaynaktan (contracts). */
export const ALAN_ETIKETLERI: Readonly<Record<IntakeAlanAdi, string>> = INTAKE_ALAN_ETIKETLERI;

/** Ham alan anahtarı (`odemePlani[0]` dahil) kullanıcıya etiketle gösterilir; bilinmeyen anahtar sızmaz. */
export function alanEtiketi(ham: string): string {
  const ad = ham.replace(/\[\d+\]$/, '');
  return Object.hasOwn(ALAN_ETIKETLERI, ad) ? ALAN_ETIKETLERI[ad as IntakeAlanAdi] : 'Diğer alan';
}

/** Host'un form moduna geçiş nedeni (`limit` / `hata` / `gecersiz`) insan dilinde. */
export const MOD_NEDENI_ETIKETLERI: Readonly<Record<string, string>> = {
  limit: 'sağlayıcı limiti doldu',
  hata: 'model şu an yanıt veremedi',
  gecersiz: 'model yanıtı anlaşılamadı',
};

export function formModuMetni(neden: string | undefined): string {
  const etiket = neden === undefined ? undefined : MOD_NEDENI_ETIKETLERI[neden];
  return `Form modu${etiket === undefined ? '' : ` (${etiket})`}. Aşağıdaki alanları doldurun (sağlayıcı çağrılmaz).`;
}

/**
 * Yanıttan sonra sohbete düşen not. Form modunda sohbet mesajı taslağa işlenmez (host model çağırmaz),
 * bu yüzden "güncellendi" denmez; form yanıtında reddedilen alanlar etiketle söylenir.
 */
export function yanitNotu(
  d: { mod: string; ozet: string; reddedilenler: readonly { alan: string }[] }, kaynak: 'sohbet' | 'form',
): string {
  const red = [...new Set(d.reddedilenler.map((r) => alanEtiketi(r.alan)))];
  if (kaynak === 'sohbet') {
    if (d.mod === 'form') return 'Mesajınızdan taslağa bir şey eklenmedi; eksik alanları aşağıdaki formdan doldurun.';
    // Reddedilen alan sessiz kalmaz: model özeti alındı dese de taslağa girmedi.
    const ozet = d.ozet !== '' ? d.ozet : 'Taslak güncellendi.';
    return red.length > 0 ? `${ozet} Taslağa girmeyen alanlar: ${red.join(', ')}; formdan doldurabilirsiniz.` : ozet;
  }
  return red.length > 0 ? `Kabul edilmeyen alanlar: ${red.join(', ')}.` : 'Taslak güncellendi.';
}

export const DURUM_ETIKETLERI = INTAKE_DURUM_ETIKETLERI;
export const KAYNAK_ETIKETLERI = { kullanici: 'Siz yazdınız', cikarim: 'Çıkarım' } as const;

/** Taslağın gösterilecek sırası: önce işin temeli, sonra ayrıntılar. */
export const ALAN_SIRASI: readonly IntakeAlanAdi[] = [
  'musteriAd', 'firma', 'mevcutMusteri', 'iletisimKisi', 'email', 'telefon', 'baslik', 'aciklama',
  'fiyat', 'odemePlani', 'baslangic', 'bitis', 'hizmetFiyataDahil', 'yenilenenHizmetler', 'domain',
  'sayfalar', 'kapsamDisi', 'gecerlilik', 'musteridenBeklenenler',
];

/** Başlangıç ya da ödeme planı henüz dolu değilse sarı rozet gösterilir (plan §20.5 UI satırı). */
export function baslangicOdemeEksikMi(taslak: IntakeTaslagi): boolean {
  return taslak.baslangic.durum !== 'dolu' || taslak.odemePlani.durum !== 'dolu';
}

export const EKSIK_ROZET_METNI = 'Başlangıç ve ödeme planı eksik';

/** Rozet yalnız gerçekten eksik olanı adlandırır; ikisi de doluysa rozet yok (null). */
export function eksikRozetMetni(taslak: IntakeTaslagi): string | null {
  const bas = taslak.baslangic.durum !== 'dolu', odeme = taslak.odemePlani.durum !== 'dolu';
  if (bas && odeme) return EKSIK_ROZET_METNI;
  return bas ? 'Başlangıç eksik' : odeme ? 'Ödeme planı eksik' : null;
}

function nesneMi(d: unknown): d is Record<string, unknown> {
  return typeof d === 'object' && d !== null && !Array.isArray(d);
}

const metinMi = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';
const HIZMET_ADLARI: Readonly<Record<string, string>> = { domain: 'Alan adı', hosting: 'Barındırma', bakim: 'Bakım', diger: 'Diğer' };

const p = (x: unknown, onek = '') => (metinMi(x) ? [`${onek}${x}`] : []);
const t = (x: unknown, onek: string) => (metinMi(x) ? [`${onek}${tarihMetni(x)}`] : []);

const NESNE_PARCALARI: Partial<Record<IntakeAlanAdi, (d: Record<string, unknown>) => string[]>> = {
  gecerlilik: (d) => [...(typeof d['gun'] === 'number' ? [`${d['gun']} gün`] : []), ...t(d['tarih'], 'son gün ')],
  domain: (d) => [...p(d['alanAdi']), ...p(d['registrar'], 'kayıt firması '), ...p(d['sahibi'], 'sahibi '), ...t(d['bitis'], 'bitiş ')],
  coolifyHedefi: (d) => [...p(d['panelId'], 'panel '), ...p(d['applicationUuid'], 'uygulama '), ...p(d['hedefNotu'])],
  proje: (d) => [...p(d['projeAdi']), d['durum'] === 'aktif' ? 'aktif' : 'geçici', ...p(d['yerelKlasor']), ...p(d['repo'])],
  kurum: (d) => [d['secim'] === 'meanval' ? 'Varsayılan kurum' : 'Başka kurum'],
};

/** Nesne değerli alanlar (alan adı, geçerlilik, Coolify, proje) insan dilinde; ham JSON gösterilmez. */
function nesneMetni(ad: IntakeAlanAdi, d: Record<string, unknown>): string {
  const parcalar = NESNE_PARCALARI[ad]?.(d) ?? Object.values(d).filter(metinMi);
  return parcalar.length > 0 ? parcalar.join(' · ') : 'Ayrıntı var';
}

/** Kayıt listeleri: hizmetler ad + tür + bitiş, beklenenler madde metniyle. */
function kayitListesiMetni(ad: IntakeAlanAdi, d: readonly unknown[]): string {
  const kayitlar = d.filter(nesneMi);
  if (ad === 'yenilenenHizmetler' && kayitlar.length === d.length) {
    return kayitlar.map((h) => `${metinMi(h['label']) ? h['label'] : 'Hizmet'} (${HIZMET_ADLARI[String(h['type'])] ?? 'Hizmet'}, ${
      metinMi(h['periodEnd']) ? `bitiş ${tarihMetni(h['periodEnd'])}` : 'dönem sonu yok'})`).join('; ');
  }
  if (ad === 'musteridenBeklenenler' && kayitlar.every((k) => metinMi(k['soru']))) return kayitlar.map((k) => k['soru']).join(', ');
  return `${d.length} kayıt`;
}

/** Alan değerini okunur metne çevirir; `null` değer dolu alanda "Gizli" (kayıt modu). */
export function degerMetni(ad: IntakeAlanAdi, alan: { deger: unknown; durum: string }): string {
  if (alan.durum !== 'dolu') return '—';
  const d = alan.deger;
  if (d === null || d === undefined) return 'Gizli';
  if (typeof d === 'string') return ad === 'baslangic' || ad === 'bitis' ? tarihMetni(d) : d;
  if (typeof d === 'boolean') return d ? 'Evet' : 'Hayır';
  if (ad === 'fiyat' && nesneMi(d) && typeof d['tutarKurus'] === 'number' && typeof d['paraBirimi'] === 'string') {
    return paraMetni(d['tutarKurus'], d['paraBirimi']);
  }
  if (ad === 'odemePlani' && Array.isArray(d)) return `${d.length} taksit`;
  if (Array.isArray(d)) {
    return d.every((x) => typeof x === 'string') ? d.join(', ') : kayitListesiMetni(ad, d);
  }
  return nesneMi(d) ? nesneMetni(ad, d) : String(d);
}

export interface TaksitSatiri {
  key: string;
  tutar: string;
  vade: string;
  aciklama: string;
}

/** Ödeme planı alanını (varsa) tablo satırlarına çevirir. */
export function taksitSatirlari(taslak: IntakeTaslagi): TaksitSatiri[] {
  const d = taslak.odemePlani.deger;
  if (!Array.isArray(d)) return [];
  return d.map((t) => ({
    key: t.key,
    tutar: paraMetni(t.tutarKurus, t.paraBirimi),
    vade: t.vade === null ? 'Vade belirsiz' : tarihMetni(t.vade),
    aciklama: t.aciklama ?? '',
  }));
}

const TR_KATLAMA: Readonly<Record<string, string>> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Firma/müşteri adından `^[a-z0-9]+(-[a-z0-9]+)*$` biçiminde slug önerir. */
export function slugOner(ad: string): string {
  const katlanmis = [...ad.toLocaleLowerCase('tr-TR')].map((c) => TR_KATLAMA[c] ?? c).join('');
  return katlanmis.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MusteriSecimi = { tur: 'mevcut'; id: string } | { tur: 'yeni'; slug: string };

/** Taslaktan başlangıç müşteri önerisi: kimlik uuid ise mevcut, değilse ad/firmadan yeni slug. */
export function musteriOner(taslak: IntakeTaslagi): MusteriSecimi {
  const kimlik = taslak.customerId.deger;
  if (taslak.mevcutMusteri.deger === true && typeof kimlik === 'string' && UUID.test(kimlik)) {
    return { tur: 'mevcut', id: kimlik };
  }
  return { tur: 'yeni', slug: slugOner(taslak.firma.deger ?? taslak.musteriAd.deger ?? '') };
}

/** F3: kayıt modunda CRM'e canlı yazım yok; onay düğmesi kapalı, Reddet serbest. */
export const KAYIT_MODU_ONAY_METNI = 'Kayıt modunda onay kapalı; CRM\'e yazmak için kayıt modunu kapatın. Reddetmek serbest.';

export const HATA_ETIKETLERI: Readonly<Record<string, string>> = {
  crm_erisilemiyor: 'CRM şu an erişilemiyor; taslak korunuyor, kayıt yapılmadı.',
  crm_erisim_yok: 'CRM bağlantısı yok; taslak korunuyor, kayıt yapılmadı.',
  crm_hiz_siniri: 'Showcase şu an çok sık yazım aldı; bir dakika sonra yeniden deneyin.',
  crm_anahtar_yok: 'CRM yazma anahtarı yok; kayıt yapılmadı.',
  // Sonucu belirsiz kodlar: istek CRM'e ulaşmış olabilir, "yapılmadı" denmez.
  zaman_asimi: 'CRM yanıt vermedi; kaydın yazılıp yazılmadığı belirsiz. Aynı kayıtla yeniden deneyin.',
  ag_hatasi: 'CRM\'e ulaşılırken ağ hatası oldu; kaydın yazılıp yazılmadığı belirsiz. Aynı kayıtla yeniden deneyin.',
  gecersiz_yanit: 'CRM yanıtı anlaşılamadı; kaydın yazılıp yazılmadığı belirsiz. Aynı kayıtla yeniden deneyin.',
  gecersiz_makbuz: 'CRM makbuzu doğrulanamadı; kaydın yazılıp yazılmadığı belirsiz. Aynı kayıtla yeniden deneyin.',
  crm_http_hatasi: 'CRM isteği reddetti.',
  hiz_siniri: 'CRM hız sınırına takıldı; bir süre sonra aynı kayıtla yeniden deneyin.',
  yetkisiz: 'CRM yazma yetkisi reddedildi; kayıt yapılmadı.',
  onizleme_bayat: 'Önizleme eskidi (yapılandırma ya da CRM hedefi değişti); yeniden hazırlayın.',
  musteri_cakismasi: 'Benzer bir müşteri zaten var; yeni müşteri yaratılmadı.',
  proje_detayi_var: 'Bu müşterinin proje detayı zaten kayıtlı.',
  second_job_decision_required: 'Bu müşterinin proje detayı zaten kayıtlı; bir seçim yapmadan kayıt olmaz.',
  makbuz_bekliyor: 'Önceki yazımın makbuzu bekleniyor; aynı kayıtla yeniden deneyin.',
  kayit_modu: KAYIT_MODU_ONAY_METNI,
};

export function hataMetniKodlu(kod: string): string {
  return HATA_ETIKETLERI[kod] ?? `Kayıt tamamlanmadı (${kod}).`;
}

/** Sağlayıcı yokken serbest metin işlenmez; form yolu modelsiz sürer. */
export const SAGLAYICI_YOK_METNI = 'İş Kabul çalışanı (Claude) bağlı değil; mesaj işlenmedi. "Formla başla" ile alanları modelsiz doldurabilirsiniz.';

/** Söz yalnız form yolunu kapsar; sohbet metni için ayrı uyarı (`SOHBET_FINANS_UYARISI`). */
export const FORM_BASLADI_METNI = 'Form açıldı; alanları doldurun. Sağlayıcı çağrılmaz: fiyat, taksit ve ödeme koşulları yerel kalır, hiçbir yapay zekâ sağlayıcısına gitmez.';

/** Sohbet kutusunun yanındaki uyarı: maske serbest metindeki her finans anlamını yakalamaz. */
export const SOHBET_FINANS_UYARISI = 'Sohbette tutarlar maskelenir, ama serbest metne finans bilgisi yazmayın; fiyat, taksit ve ödeme koşullarını formdan girin.';

/** Host yetenek bayrağı (`intakeFinansYerel`) yokken: söz verilmez. */
export const FORM_BASLADI_SOZSUZ_METNI = 'Form açıldı; alanları doldurun. Sağlayıcı çağrılmaz.';

export const HOST_ESKI_METNI = 'Host eski sürüm; uygulamayı yeniden başlatın. O zamana kadar sohbet kapalı, form yolu modelsiz çalışır.';

/** Yarım taslağa dönüş: önizlemedeki taslak ve sıradaki sorular form durumuna çevrilir. */
export function onizlemedenDurum(o: IntakeOnizleme): IntakeDurumu {
  return {
    oturumId: o.oturumId, mod: 'model', taslak: o.taslak, ozet: '', sorular: o.sorular ?? [], sorunlar: o.sorunlar,
    reddedilenler: [], tarihCevirileri: [],
  };
}
