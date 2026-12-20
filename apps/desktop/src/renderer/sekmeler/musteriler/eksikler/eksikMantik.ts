// Eksikler saf mantığı: taslak durumları, canlı sahiplik denetimi ve `musteri.eksikKartAc` parametrelerinin kurulması.
// DOM ve ağ yok; sözleşme şemaları son kez doğrular.
import {
  MusteriEksikKartAcParamsSemasi, SAHIPLIK_SORUN_METINLERI, sahiplikSorunlari, yansitmaOdemeAcar, YeniHizmetSemasi,
  type EksikAlan, type EksikHizmet, type EksikHizmetDegisikligi, type EksikMusteri, type HesapSahibi, type MusteriDurumu, type MusteriEksikKartAcParams,
  type MusteriIliskisi, type Odeyen, type ParaBirimi, type YansitmaKipi, type YeniHizmet, type YeniHizmetTuru,
} from '@ofis/contracts';
import { aramaSuz } from '../../../ortak/arama.js';
import { tutarKurusu } from '../../onay/onayMantik.js';

/** Hizmet satırından düzeltilemeyen alanlar: açık ödemede tutar yok yalnız silme kartıyla ele alınır; teklif alanları teklif satırında. */
export const SALT_OKUNUR_ALANLAR: ReadonlySet<EksikAlan> = new Set<EksikAlan>(['teklif_toplam', 'teklif_gecerlilik', 'odeme_tutar']);
const SAHIPLIK_ALANLARI: readonly EksikAlan[] = ['hesap_sahibi', 'odeyen', 'yansitma'];

export const EKSIK_ALAN_ETIKETLERI: Readonly<Record<EksikAlan, string>> = {
  iliski: 'İlişki', saglayici: 'Sağlayıcı', tutar: 'Tutar', donem_baslangic: 'Dönem başlangıcı', hesap_sahibi: 'Hesap sahibi', odeyen: 'Ödeyen',
  yansitma: 'Yansıtma', teklif_toplam: 'Teklif toplamı yok', teklif_gecerlilik: 'Teklif geçerlilik tarihi yok',
  odeme_tutar: 'Açık ödemede tutar yok', pasif_acik_odeme: 'Pasif hizmette açık ödeme var', tanimlayici: 'Alan adı tanımlayıcısı',
};

// Showcase `ledger-yazma-schema.ts` alan adı deseni (küçük harf FQDN, sayısal TLD yok).
const FQDN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?!\d+$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** Küçük harfe çevrilmiş girdi geçerli FQDN mi. */
export const fqdnMi = (girdi: string): boolean => girdi.length <= 253 && FQDN.test(girdi.trim().toLowerCase());

export const ILISKI_SECENEKLERI: readonly { deger: MusteriIliskisi; etiket: string }[] = [
  { deger: 'dogrudan', etiket: 'Doğrudan' }, { deger: 'ortak_uzerinden', etiket: 'Ortak üzerinden' }, { deger: 'ic_marka', etiket: 'İç marka' },
];
export const MUSTERI_DURUMU_ETIKETLERI: Readonly<Record<MusteriDurumu, string>> = { teklif: 'Teklif', aktif: 'Aktif', pasif: 'Pasif', tamamlandi: 'Tamamlandı' };
export const MUSTERI_DURUMU_SECENEKLERI: readonly { deger: MusteriDurumu; etiket: string }[] = (Object.keys(MUSTERI_DURUMU_ETIKETLERI) as MusteriDurumu[]).map((deger) => ({ deger, etiket: MUSTERI_DURUMU_ETIKETLERI[deger] }));
export const YENI_HIZMET_TURLERI: readonly { deger: YeniHizmetTuru; etiket: string }[] = [
  { deger: 'alan_adi', etiket: 'Alan adı' }, { deger: 'sunucu', etiket: 'Sunucu' }, { deger: 'mail', etiket: 'E-posta' },
];

export type KartSonucu = { ok: true; params: MusteriEksikKartAcParams } | { ok: false; hata: string; bos: boolean };

// --- Mevcut hizmet satırı ---

/** Sahiplik alanları isteğe bağlı override: dokunulana kadar undefined (yansıma değeri geçerli). */
export interface HizmetTaslagi {
  saglayici: string; tutar: string; paraBirimi?: ParaBirimi | undefined; donemBaslangic: string; tanimlayici: string;
  hesapSahibi?: HesapSahibi | undefined; odeyen?: Odeyen | undefined; yansitma?: YansitmaKipi | undefined; pasifeAl: boolean;
}

/** Etiket FQDN gibiyse tanımlayıcı girdisi onunla önceden dolar. */
const tanimlayiciOnerisi = (h: EksikHizmet): string => {
  const e = h.etiket?.trim().toLowerCase() ?? '';
  return fqdnMi(e) ? e : '';
};

export function bosHizmetTaslagi(h: EksikHizmet): HizmetTaslagi {
  return { saglayici: '', tutar: '', donemBaslangic: '', tanimlayici: tanimlayiciOnerisi(h), pasifeAl: false };
}

/** Para birimi override: seçilmediyse hizmetin güncel (yansıma) birimi. */
export const taslakParaBirimi = (h: EksikHizmet, t: HizmetTaslagi): ParaBirimi => t.paraBirimi ?? h.paraBirimi;

/** Gizli tutar girdisindeki eski metin yok sayılır (yansıtma değişince girdi kapanabilir). */
const etkinTutar = (h: EksikHizmet, t: HizmetTaslagi): string => (tutarGirdisiGorunurMu(h, t) ? t.tutar.trim() : '');

/** Taslağın etkin sahiplik değerleri: override yoksa yansıma. */
export function etkinSahiplik(h: EksikHizmet, t: HizmetTaslagi): { hesapSahibi: HesapSahibi; odeyen: Odeyen; yansitma: YansitmaKipi } {
  return { hesapSahibi: t.hesapSahibi ?? h.hesapSahibi, odeyen: t.odeyen ?? h.odeyen, yansitma: t.yansitma ?? h.yansitma };
}

/** "Hepsi bende": biz hesap sahibi, biz öder, ayrı yansıtılır; yalnız taslağı doldurur, göndermez. */
export function hepsiBende<T extends { hesapSahibi?: HesapSahibi | undefined; odeyen?: Odeyen | undefined; yansitma?: YansitmaKipi | undefined }>(t: T): T {
  return { ...t, hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri' };
}

export const yazilabilirEksikler = (h: EksikHizmet): EksikAlan[] => h.eksikler.filter((e) => !SALT_OKUNUR_ALANLAR.has(e));
/** Satır formu (girdiler, "Pasife al") gösterilir ve karta girer: ekran ile `kartParametreleri` aynı kümeyi kullanır. */
export const duzenlenebilirSatirMi = (h: EksikHizmet): boolean => yazilabilirEksikler(h).length > 0;
export const sahiplikEksikMi = (h: EksikHizmet): boolean => h.eksikler.some((e) => SAHIPLIK_ALANLARI.includes(e));

/** Tutar girdisi gösterilir: tutar eksik ya da taslak yansıtması ödeme açıyor ama etkili tutar boş. */
export const tutarGirdisiGorunurMu = (h: EksikHizmet, t: HizmetTaslagi): boolean =>
  h.eksikler.includes('tutar') || (yansitmaOdemeAcar(etkinSahiplik(h, t).yansitma) && h.tutar === null);

/** Kullanıcı yansıtmayı yok/bakıma dahil yaptı ve yansımada tutar var: tutar `null` yazılır (Showcase kuralı). */
export const tutarSilinecekMi = (h: EksikHizmet, t: HizmetTaslagi): boolean =>
  t.yansitma !== undefined && t.yansitma !== h.yansitma && !yansitmaOdemeAcar(t.yansitma) && h.tutar !== null && etkinTutar(h, t) === '';

/** Satırdan yazılacak alanlar: yalnız doldurulan ya da yansımadan farklı seçilenler. */
export function hizmetSeti(h: EksikHizmet, t: HizmetTaslagi): EksikHizmetDegisikligi {
  const ham = etkinTutar(h, t);
  const kurus = ham === '' ? null : tutarKurusu(ham);
  const tanim = t.tanimlayici.trim().toLowerCase();
  const tanimYaz = h.eksikler.includes('tanimlayici') && tanim !== '' && fqdnMi(tanim) && tanim !== h.tanimlayici;
  return {
    ...(tanimYaz ? { tanimlayici: tanim } : {}),
    ...(t.saglayici.trim() === '' ? {} : { saglayici: t.saglayici.trim() }),
    ...(kurus === null ? (tutarSilinecekMi(h, t) ? { tutarKurus: null } : {}) : { tutarKurus: kurus, paraBirimi: taslakParaBirimi(h, t) }),
    ...(t.donemBaslangic === '' ? {} : { donemBaslangic: t.donemBaslangic }),
    ...(t.hesapSahibi === undefined || t.hesapSahibi === h.hesapSahibi ? {} : { hesapSahibi: t.hesapSahibi }),
    ...(t.odeyen === undefined || t.odeyen === h.odeyen ? {} : { odeyen: t.odeyen }),
    ...(t.yansitma === undefined || t.yansitma === h.yansitma ? {} : { yansitma: t.yansitma }),
    ...(t.pasifeAl ? { aktif: false } : {}),
  };
}

/** Satırda kullanıcı bir şey girdi mi (geçersiz tutar da değişiklik sayılır ki hatası görünsün). */
export const hizmetDegistiMi = (h: EksikHizmet, t: HizmetTaslagi): boolean =>
  Object.keys(hizmetSeti(h, t)).length > 0 || etkinTutar(h, t) !== '' || (h.eksikler.includes('tanimlayici') && t.tanimlayici.trim() !== '');

/** Canlı hata metinleri: tutar biçimi, tanımlayıcı ve Showcase sahiplik kuralları (yansıma + taslak birleşik satırı). */
export function hizmetSorunlari(h: EksikHizmet, t: HizmetTaslagi): string[] {
  const metinler: string[] = [];
  const ham = etkinTutar(h, t);
  const girilen = ham === '' ? undefined : tutarKurusu(ham);
  if (girilen === null) metinler.push('Geçerli bir tutar gir (örn. 1500,50).');
  const tanim = t.tanimlayici.trim();
  if (h.eksikler.includes('tanimlayici') && (tanim === '' || !fqdnMi(tanim))) {
    metinler.push(tanim === '' ? 'Alan adı tanımlayıcısı gerekli (örn. ornek.com).' : 'Tanımlayıcı küçük harf geçerli alan adı olmalı (örn. ornek.com).');
  }
  const tutar = girilen ?? (tutarSilinecekMi(h, t) ? null : h.tutar?.kurus ?? null);
  for (const s of sahiplikSorunlari({ tur: h.tur, ...etkinSahiplik(h, t), tutar })) {
    const m = SAHIPLIK_SORUN_METINLERI[s.kod];
    if (!metinler.includes(m)) metinler.push(m);
  }
  return metinler;
}

// --- Yeni hizmet ---

export interface YeniHizmetTaslagi {
  tur: YeniHizmetTuru; etiket: string; tanimlayici: string; saglayici: string; donemBaslangic: string; donemBitis: string;
  donemYil: string; tutar: string; paraBirimi: ParaBirimi; hesapSahibi: HesapSahibi; odeyen: Odeyen; yansitma: YansitmaKipi;
}

export const BOS_YENI_HIZMET: YeniHizmetTaslagi = {
  tur: 'alan_adi', etiket: '', tanimlayici: '', saglayici: '', donemBaslangic: '', donemBitis: '', donemYil: '1', tutar: '',
  paraBirimi: 'TRY', hesapSahibi: 'bilinmiyor', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak',
};

export const yeniHizmetAdi = (t: YeniHizmetTaslagi): string =>
  t.tanimlayici.trim() || t.etiket.trim() || YENI_HIZMET_TURLERI.find((x) => x.deger === t.tur)?.etiket || t.tur;

/** Yeni hizmet satırı: sahiplik canlı metin için (taslak tutarı yoksa null). */
export function yeniHizmetSorunlari(t: YeniHizmetTaslagi): string[] {
  const kurus = t.tutar.trim() === '' ? null : tutarKurusu(t.tutar);
  const m = t.tutar.trim() !== '' && kurus === null ? ['Geçerli bir tutar gir (örn. 1500,50).'] : [];
  for (const s of sahiplikSorunlari({ tur: t.tur, hesapSahibi: t.hesapSahibi, odeyen: t.odeyen, yansitma: t.yansitma, tutar: kurus })) {
    m.push(SAHIPLIK_SORUN_METINLERI[s.kod]);
  }
  return m;
}

export function yeniHizmetOlustur(t: YeniHizmetTaslagi): { ok: true; hizmet: YeniHizmet } | { ok: false; hata: string } {
  const tanimlayici = t.tanimlayici.trim().toLowerCase();
  if (t.tur === 'alan_adi' && tanimlayici === '') return { ok: false, hata: 'Alan adı hizmetinde tanımlayıcı (alan adı) zorunlu.' };
  if (t.donemBitis === '') return { ok: false, hata: 'Dönem bitişi gerekli.' };
  const yil = Number(t.donemYil);
  if (!Number.isInteger(yil) || yil < 1 || yil > 100) return { ok: false, hata: 'Dönem yılı 1 ile 100 arasında olmalı.' };
  const sorun = yeniHizmetSorunlari(t)[0];
  if (sorun !== undefined) return { ok: false, hata: sorun };
  const s = YeniHizmetSemasi.safeParse({
    tur: t.tur, etiket: t.etiket.trim() === '' ? null : t.etiket.trim(), tanimlayici: tanimlayici === '' ? null : tanimlayici,
    saglayici: t.saglayici.trim() === '' ? null : t.saglayici.trim(), donemBaslangic: t.donemBaslangic === '' ? null : t.donemBaslangic,
    donemBitis: t.donemBitis, donemYil: yil, tutarKurus: t.tutar.trim() === '' ? null : tutarKurusu(t.tutar), paraBirimi: t.paraBirimi,
    hesapSahibi: t.hesapSahibi, odeyen: t.odeyen, yansitma: t.yansitma,
  });
  return s.success ? { ok: true, hizmet: s.data } : { ok: false, hata: 'Hizmet bilgileri geçersiz; alan adı biçimini ve tarihleri kontrol et.' };
}

// --- Müşteri kartı ---

export interface MusteriTaslagi {
  iliski: MusteriIliskisi | '';
  /** '' = değişmez. */
  durum: MusteriDurumu | '';
  hizmetler: Readonly<Record<string, HizmetTaslagi>>;
  yeniler: readonly YeniHizmetTaslagi[];
}
export const BOS_MUSTERI_TASLAGI: MusteriTaslagi = { iliski: '', durum: '', hizmetler: {}, yeniler: [] };

const hata = (h: string, bos = false): KartSonucu => ({ ok: false, hata: h, bos });
export const hizmetAdi = (h: EksikHizmet): string => h.tanimlayici ?? h.etiket ?? h.tur;

/** Müşteri bloğunun tek onay kartı parametreleri: ilişki + düzenlenen hizmetler + yeni hizmetler. */
export function kartParametreleri(m: EksikMusteri, t: MusteriTaslagi): KartSonucu {
  const guncellemeler: { hizmetId: string; set: EksikHizmetDegisikligi }[] = [];
  for (const h of m.hizmetler) {
    // Ekrandaki satırlarla aynı küme ve kaynak: gizli satırın eski taslağı gönderilmez, ön-dolu girdi gönderilir.
    if (!h.yazilabilir || !duzenlenebilirSatirMi(h)) continue;
    const d = t.hizmetler[h.hizmetId] ?? bosHizmetTaslagi(h);
    if (!hizmetDegistiMi(h, d)) continue;
    const sorunlar = hizmetSorunlari(h, d);
    if (sorunlar[0] !== undefined) return hata(`${hizmetAdi(h)}: ${sorunlar[0]}`);
    guncellemeler.push({ hizmetId: h.hizmetId, set: hizmetSeti(h, d) });
  }
  const yeniHizmetler: YeniHizmet[] = [];
  for (const y of t.yeniler) {
    const s = yeniHizmetOlustur(y);
    if (!s.ok) return hata(`${yeniHizmetAdi(y)}: ${s.hata}`);
    yeniHizmetler.push(s.hizmet);
  }
  const iliski = t.iliski !== '' && t.iliski !== m.iliski ? { iliski: t.iliski } : {};
  const durum = t.durum !== '' && t.durum !== m.durum ? { durum: t.durum } : {};
  if (guncellemeler.length === 0 && yeniHizmetler.length === 0 && Object.keys(iliski).length === 0 && Object.keys(durum).length === 0) return hata('Değişiklik yok.', true);
  const p = MusteriEksikKartAcParamsSemasi.safeParse({ musteri: { mod: 'mevcut', musteriId: m.musteriId, ...iliski, ...durum }, guncellemeler, yeniHizmetler });
  return p.success ? { ok: true, params: p.data } : hata('Girilen değerler geçersiz; alanları kontrol et.');
}

// --- Yeni müşteri ---

export interface YeniMusteriTaslagi {
  ad: string; sirket: string; slug: string; slugElle: boolean; iliski: MusteriIliskisi; hizmetler: readonly YeniHizmetTaslagi[];
}
export const BOS_YENI_MUSTERI: YeniMusteriTaslagi = { ad: '', sirket: '', slug: '', slugElle: false, iliski: 'dogrudan', hizmetler: [] };

const TR_HARITA: Readonly<Record<string, string>> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };

/** Ad → slug: Türkçe harfler ASCII'ye, harf/rakam dışı tire, ardışık ve uç tireler atılır (en çok 100). */
export function slugla(ad: string): string {
  return ad.replace(/İ/g, 'i').toLocaleLowerCase('tr').replace(/[çğıöşü]/g, (c) => TR_HARITA[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100).replace(/-+$/g, '');
}

export function yeniMusteriParametreleri(t: YeniMusteriTaslagi): KartSonucu {
  if (t.ad.trim() === '') return hata('Müşteri adı gerekli.', true);
  if (t.slug === '') return hata('Kısa ad (slug) gerekli; küçük harf, rakam ve tek tire.');
  if (t.hizmetler.length === 0) return hata('En az bir hizmet ekle.', true);
  const yeniHizmetler: YeniHizmet[] = [];
  for (const y of t.hizmetler) {
    const s = yeniHizmetOlustur(y);
    if (!s.ok) return hata(`${yeniHizmetAdi(y)}: ${s.hata}`);
    yeniHizmetler.push(s.hizmet);
  }
  const p = MusteriEksikKartAcParamsSemasi.safeParse({
    musteri: { mod: 'yeni', ad: t.ad.trim(), sirket: t.sirket.trim() === '' ? null : t.sirket.trim(), slug: t.slug, iliski: t.iliski },
    guncellemeler: [], yeniHizmetler,
  });
  return p.success ? { ok: true, params: p.data } : hata('Girilen değerler geçersiz; kısa ad yalnız küçük harf, rakam ve tek tire içerebilir.');
}

// --- Liste türetmeleri ---

/** Pasif seçilince etkin hizmet ve açık ödeme kalır; Showcase bunları uyarı olarak döner (engellemez). */
export function pasifUyarisi(m: EksikMusteri, t: MusteriTaslagi): string | null {
  if (t.durum !== 'pasif' || m.durum === 'pasif') return null;
  const hizmet = m.hizmetler.filter((h) => h.aktif).length;
  const odeme = m.hizmetler.reduce((n, h) => n + h.acikOdemeAdedi, 0);
  const kalan = [hizmet > 0 ? `${hizmet} etkin hizmet` : null, odeme > 0 ? `${odeme} açık ödeme` : null].filter((x): x is string => x !== null);
  return kalan.length === 0 ? 'Müşteri pasife alınacak.' : `Müşteri pasife alınınca ${kalan.join(' ve ')} olduğu gibi kalır; gerekirse önce hizmetleri pasife al, ödemeleri sil.`;
}

/** Bloğu olan müşteri: ilişkisi eksik, ya da eksiği olan hizmeti/teklifi var (ödeme silme ve teklif düzeltme dahil). */
export const yazilabilirBlokMu = (m: EksikMusteri): boolean =>
  m.eksikler.includes('iliski') || m.hizmetler.some((h) => h.eksikler.length > 0) || m.teklifler.some((q) => q.eksikler.length > 0);

export function musteriSuz(musteriler: readonly EksikMusteri[], sorgu: string): readonly EksikMusteri[] {
  return aramaSuz(musteriler, sorgu, (m) => [m.ad, ...m.hizmetler.flatMap((h) => [h.etiket, h.tanimlayici]), ...m.teklifler.map((q) => q.baslik)]);
}
