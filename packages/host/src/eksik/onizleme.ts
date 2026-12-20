// Eksikler düzeltme kartı (`kayit_duzeltme`): kart verisi + güncel yansıma → tek atomik Showcase changeset
// (`kayit_changeset`). Güncelleme satırı yalnız yansımadan farklı alanları, yeni hizmet 16 alanın hepsini taşır.
// Kart açılışı aynı planlayıcıyı `kart` kipinde çalıştırır (ön kontroller); önizleme `onizleme` kipinde. Denetimler
// Showcase'in birleşik satır kurallarının yerel karşılığıdır: sahiplik, açık alacak, arşiv, alan adı tekilliği.
// İşlem kartları `islemOnizleme.ts` ile hazırlanır.
import {
  sahiplikSorunlari, yansitmaOdemeAcar, type EksikHizmetDegisikligi, type KayitDuzeltmeVerisi, type OneriDegisiklik,
  type OneriGirdisi, type OneriVerisi,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { HizmetYansimaSatiri, MusteriYansimaSatiri } from '../musteri/depo.js';
import type { OneriSatiri } from '../oneri/depo.js';
import type { HazirIstek } from '../oneri/istekler.js';
import {
  ChangesetIstegiSemasi, govdeSigarMi, type ChangesetIstegi, type HizmetDegisikligi, type HizmetOlustur,
} from '../showcase/defterYazmaSemasi.js';
import { tanimlayiciGecerli } from './hesap.js';
import { islemKartiMi, islemOnizle, type IslemVerisi } from './islemOnizleme.js';
import { alanMetni } from './kayitMetni.js';

/** `kart`: kart açılışı (bayat veri `girdi_gecersiz`); `onizleme`: onay öncesi (bayat veri `onizleme_bayat`). */
export type KayitKipi = 'kart' | 'onizleme';
export type KayitIcerigi = Pick<KayitDuzeltmeVerisi, 'musteri' | 'guncellemeler' | 'yeniHizmetler'>;
type Govde = Omit<ChangesetIstegi, 'mutation_key'>;
type Alan = OneriDegisiklik['alanlar'][number];

export interface KayitPlani {
  govde: Govde;
  /** Onay diyaloğu satırları (en çok 12). */
  alanlar: Alan[];
  /** Mevcut müşterinin yansıma kimliği; yeni müşteride null. */
  musteriId: string | null;
}

const ALAN_AZAMI = 12;
const NOT_AZAMI = 4;
const ACIK_ODEME = "silindi_at IS NULL AND durum IN ('bekliyor', 'gecikti')";

const kisalt = (s: string): string => (s.length > 500 ? `${s.slice(0, 499)}…` : s);
const YENI_TUR_ETIKETI: Readonly<Record<string, string>> = { alan_adi: 'Alan adı', sunucu: 'Sunucu', mail: 'E-posta' };
const hizmetAdi = (h: { etiket: string | null; tanimlayici: string | null; tur: string }): string =>
  h.tanimlayici ?? h.etiket ?? h.tur;

function acikOdemeAdedi(db: Db, hizmetId: string): number {
  return db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM odeme_yansima WHERE hizmet_id = ? AND ${ACIK_ODEME}`, hizmetId)?.n ?? 0;
}

/** Showcase tutar/para ayarının dokunduğu alacaklar (bakım dışı, faturasız): boş tutarlı bekleyen (dolar), boş
 *  tutarlı gecikmiş (atlanır) ve dolu tutarlı bekleyen (para birimi değişirse tutar çevrilmeden birimi değişir). */
function etkilenenAlacaklar(db: Db, hizmetId: string): { dolar: number; atlanan: number; birimDegisen: number } {
  const s = db.get<{ dolar: number | null; atlanan: number | null; birimDegisen: number | null }>(
    `SELECT SUM(durum = 'bekliyor' AND tutar_kurus IS NULL) AS dolar, SUM(durum = 'gecikti' AND tutar_kurus IS NULL) AS atlanan,
      SUM(durum = 'bekliyor' AND tutar_kurus IS NOT NULL) AS birimDegisen FROM odeme_yansima
      WHERE hizmet_id = ? AND ${ACIK_ODEME} AND fatura_id IS NULL AND (tur IS NULL OR tur <> 'bakim')`,
    hizmetId,
  );
  return { dolar: s?.dolar ?? 0, atlanan: s?.atlanan ?? 0, birimDegisen: s?.birimDegisen ?? 0 };
}

/** Tutar ya da para birimi değişiminin açık alacaklara etkisi; etki yoksa null. */
function alacakNotu(db: Db, hizmetId: string, set: HizmetDegisikligi): string | null {
  const a = etkilenenAlacaklar(db, hizmetId);
  const parcalar: string[] = [];
  if (set.amount_minor != null && a.dolar + a.atlanan > 0) {
    parcalar.push(`${a.dolar} bekleyen alacağa tutar yazılır${a.atlanan > 0 ? `, ${a.atlanan} gecikmiş alacak boş kalır` : ''}`);
  }
  if (set.currency !== undefined && a.birimDegisen > 0) {
    parcalar.push(`para birimi ${a.birimDegisen} tutarlı bekleyen alacakta da değişir (tutar çevrilmez)`);
  }
  return parcalar.length === 0 ? null : parcalar.join('; ');
}

/** Yalnız yansımadan farklı alanlar; hiçbiri yoksa null. */
function farkKur(h: HizmetYansimaSatiri, s: EksikHizmetDegisikligi): HizmetDegisikligi | null {
  const f: HizmetDegisikligi = {};
  if (s.tanimlayici !== undefined && s.tanimlayici !== h.tanimlayici) f.identifier = s.tanimlayici;
  if (s.saglayici !== undefined && s.saglayici !== h.saglayici) f.provider = s.saglayici;
  if (s.tutarKurus !== undefined && s.tutarKurus !== h.tutar_kurus) f.amount_minor = s.tutarKurus;
  if (s.paraBirimi !== undefined && s.paraBirimi !== h.para_birimi) f.currency = s.paraBirimi;
  if (s.donemBaslangic !== undefined && s.donemBaslangic !== h.donem_baslangic) f.period_start = s.donemBaslangic;
  if (s.hesapSahibi !== undefined && s.hesapSahibi !== h.hesap_sahibi) f.account_owner = s.hesapSahibi;
  if (s.odeyen !== undefined && s.odeyen !== h.odeyen) f.payer = s.odeyen;
  if (s.yansitma !== undefined && s.yansitma !== h.yansitma) f.charge_mode = s.yansitma;
  if (s.aktif !== undefined && s.aktif !== (h.aktif === 1)) f.is_active = s.aktif;
  return Object.keys(f).length === 0 ? null : f;
}

/** Fark alanlarının yansımadaki karşılığı (onay diyaloğunda "önceki"). */
function oncekiDegerler(h: HizmetYansimaSatiri, f: HizmetDegisikligi): Record<string, unknown> {
  const eski: Record<string, unknown> = {
    identifier: h.tanimlayici, provider: h.saglayici, amount_minor: h.tutar_kurus, currency: h.para_birimi, period_start: h.donem_baslangic,
    account_owner: h.hesap_sahibi, payer: h.odeyen, charge_mode: h.yansitma, is_active: h.aktif === 1,
  };
  return Object.fromEntries(Object.keys(f).map((k) => [k, eski[k] ?? null]));
}

function sahiplikDenetle(s: Parameters<typeof sahiplikSorunlari>[0], ad: string): void {
  const sorunlar = sahiplikSorunlari(s);
  if (sorunlar.length > 0) {
    throw new IpcHatasi('girdi_gecersiz', `${ad}: sahiplik kuralı (${sorunlar.map((x) => x.kod).join(', ')})`);
  }
}

/** Müşteri bölümü: mevcut müşteride revizyon + ilişki farkı, yeni müşteride slug tekilliği. */
function musteriKur(db: Db, m: KayitIcerigi['musteri'], kip: KayitKipi): { customer: Govde['customer']; id: string | null; alanlar: Alan[] } {
  const bayat = kip === 'kart' ? 'girdi_gecersiz' : 'onizleme_bayat';
  if (m.mod === 'yeni') {
    const cakisan = db.get<{ id: string }>('SELECT id FROM musteri_yansima WHERE slug = ? AND silindi_at IS NULL', m.slug);
    if (cakisan !== undefined) throw new IpcHatasi('girdi_gecersiz', 'Bu kısa ad (slug) başka müşteride');
    return {
      customer: { mode: 'new', slug: m.slug, name: m.ad, company: m.sirket, relationship: m.iliski }, id: null,
      alanlar: [{ alan: 'musteri_adi', onceki: null, yeni: kisalt(m.ad) }, { alan: 'relationship', onceki: null, yeni: m.iliski }],
    };
  }
  const y = db.get<MusteriYansimaSatiri>('SELECT * FROM musteri_yansima WHERE id = ? AND silindi_at IS NULL', m.musteriId.toLowerCase());
  if (y === undefined) throw new IpcHatasi(kip === 'kart' ? 'musteri_yok' : 'onizleme_bayat', 'Müşteri yansımada yok');
  if (y.arsiv_at !== null) throw new IpcHatasi('girdi_gecersiz', 'Müşteri arşivde');
  if (y.revizyon === null) throw new IpcHatasi(bayat, 'Müşteri revizyonu yok; yansımayı eşitleyin');
  const iliski = m.iliski !== undefined && m.iliski !== y.iliski ? m.iliski : undefined;
  const durum = m.durum !== undefined && m.durum !== y.durum ? m.durum : undefined;
  const set = { ...(iliski === undefined ? {} : { relationship: iliski }), ...(durum === undefined ? {} : { status: durum }) };
  const alanlar: Alan[] = [];
  if (iliski !== undefined) alanlar.push({ alan: 'relationship', onceki: y.iliski, yeni: iliski });
  if (durum !== undefined) alanlar.push({ alan: 'status', onceki: y.durum, yeni: durum });
  return {
    customer: { mode: 'existing', id: y.id, expected_revision: y.revizyon, ...(Object.keys(set).length === 0 ? {} : { set }) },
    id: y.id, alanlar,
  };
}

/** Başta müşteri, sonda uyarı notları; sığmayan hizmet satırları tek "diğer" satırına iner. */
function alanlariSigdir(bas: Alan[], satirlar: Alan[], notlar: Alan[]): Alan[] {
  // Not sığmazsa aynı türden notlar tek satırda birleşir; hiçbir uyarı sessizce düşmez.
  const uyarilar = notlar.length <= NOT_AZAMI ? notlar : [...new Set(notlar.map((n) => n.alan))].map((alan) => ({
    alan, onceki: null, yeni: kisalt(notlar.filter((n) => n.alan === alan).map((n) => String(n.yeni)).join(' · ')),
  }));
  const yer = ALAN_AZAMI - bas.length - uyarilar.length;
  if (satirlar.length <= yer) return [...bas, ...satirlar, ...uyarilar];
  const gorunen = satirlar.slice(0, yer - 1);
  const diger = { alan: 'diger_satirlar', onceki: null, yeni: `${satirlar.length - gorunen.length} satır daha` };
  return [...bas, ...gorunen, diger, ...uyarilar];
}

/** Kart içeriğini güncel yansımayla denetler ve changeset gövdesini kurar; kural ihlalinde `girdi_gecersiz`. */
export function kayitPlaniKur(db: Db, k: KayitIcerigi, kip: KayitKipi): KayitPlani {
  const bayat = kip === 'kart' ? 'girdi_gecersiz' : 'onizleme_bayat';
  const musteri = musteriKur(db, k.musteri, kip);
  const services: Govde['services'] = [];
  const satirlar: Alan[] = [];
  const notlar: Alan[] = [];
  // Etkin, ödeme açan alan adı hizmetlerinin tanımlayıcıları (Showcase `identifier_conflict`).
  const iddialar: string[] = [];
  const guncellenen = new Set<string>();
  for (const g of k.guncellemeler) {
    const h = db.get<HizmetYansimaSatiri>('SELECT * FROM hizmet_yansima WHERE id = ? AND silindi_at IS NULL', g.hizmetId.toLowerCase());
    if (h === undefined || h.musteri_id !== musteri.id) throw new IpcHatasi(bayat, 'Hizmet yansımada yok ya da müşteriye ait değil');
    if (h.revizyon === null) throw new IpcHatasi(bayat, 'Hizmet revizyonu yok; yansımayı eşitleyin');
    const set = farkKur(h, g.set);
    if (set === null) continue;
    guncellenen.add(h.id);
    const ad = hizmetAdi(h);
    const tanimlayici = set.identifier !== undefined ? set.identifier : h.tanimlayici;
    // Showcase güncellemede birleşik satırı doğrular: alan adının tanımlayıcısı boş/geçersizse 400 `invalid_request`.
    if (h.tur === 'alan_adi' && !tanimlayiciGecerli(tanimlayici)) {
      throw new IpcHatasi('girdi_gecersiz', `${ad}: Önce alan adı tanımlayıcısını girin`);
    }
    const yansitma = set.charge_mode ?? h.yansitma;
    sahiplikDenetle({
      tur: h.tur, hesapSahibi: set.account_owner ?? h.hesap_sahibi, odeyen: set.payer ?? h.odeyen, yansitma,
      tutar: set.amount_minor !== undefined ? set.amount_minor : h.tutar_kurus,
    }, ad);
    const acik = acikOdemeAdedi(db, h.id);
    if (!yansitmaOdemeAcar(yansitma) && acik > 0) {
      throw new IpcHatasi('girdi_gecersiz', `${ad}: açık alacağı olan hizmet yansıtılmayan kipe alınamaz`);
    }
    const aktif = set.is_active ?? h.aktif === 1;
    if (h.tur === 'alan_adi' && tanimlayici !== null && aktif && yansitmaOdemeAcar(yansitma)) iddialar.push(tanimlayici);
    services.push({ op: 'update', id: h.id, expected_revision: h.revizyon, set });
    satirlar.push({
      alan: 'hizmet_guncelle', onceki: kisalt(`${ad} — ${alanMetni(oncekiDegerler(h, set), h.para_birimi)}`),
      yeni: kisalt(`${ad} — ${alanMetni(set, set.currency ?? h.para_birimi)}`),
    });
    if (set.is_active === false && acik > 0) {
      notlar.push({ alan: 'acik_odeme_notu', onceki: null, yeni: kisalt(`${ad}: ${acik} açık alacak kalır; Eksikler'den silinebilir`) });
    }
    const not = alacakNotu(db, h.id, set);
    if (not !== null) notlar.push({ alan: 'alacak_tutari_notu', onceki: null, yeni: kisalt(`${ad}: ${not}`) });
  }
  k.yeniHizmetler.forEach((y, i) => {
    const service: HizmetOlustur = {
      type: y.tur, label: y.etiket, provider: y.saglayici, identifier: y.tanimlayici, period_start: y.donemBaslangic,
      period_end: y.donemBitis, period_years: y.donemYil, amount_minor: y.tutarKurus, currency: y.paraBirimi,
      account_owner: y.hesapSahibi, payer: y.odeyen, charge_mode: y.yansitma, is_active: true,
      expiry_source: null, expiry_verified_at: null, notes: null,
    };
    const ad = hizmetAdi(y);
    sahiplikDenetle({ tur: y.tur, hesapSahibi: y.hesapSahibi, odeyen: y.odeyen, yansitma: y.yansitma, tutar: y.tutarKurus }, ad);
    if (y.tur === 'alan_adi' && y.tanimlayici !== null && yansitmaOdemeAcar(y.yansitma)) iddialar.push(y.tanimlayici);
    services.push({ op: 'create', key: `yeni-${i + 1}`, service });
    const turAdi = YENI_TUR_ETIKETI[y.tur] ?? y.tur;
    satirlar.push({ alan: 'hizmet_ekle', onceki: null, yeni: kisalt(`${turAdi}${ad === y.tur ? '' : ` ${ad}`} — ${alanMetni({
      payer: y.odeyen, account_owner: y.hesapSahibi, charge_mode: y.yansitma, amount_minor: y.tutarKurus, period_end: y.donemBitis,
    }, y.paraBirimi)}`) });
  });
  tanimlayiciDenetle(db, iddialar, guncellenen);
  const pasifNotu = musteri.customer.mode === 'existing' && musteri.customer.set?.status === 'pasif'
    ? pasifKalanlar(db, musteri.customer.id, k, guncellenen) : null;
  if (pasifNotu !== null) notlar.push({ alan: 'pasif_musteri_notu', onceki: null, yeni: pasifNotu });
  if (services.length === 0 && !(musteri.customer.mode === 'existing' && musteri.customer.set !== undefined)) {
    throw new IpcHatasi(bayat, kip === 'kart' ? 'Yansımaya göre değişiklik yok' : 'Değişiklik kalmadı; kart güncel değil');
  }
  // Gövde şemadan geçmiş hâliyle saklanır: kayıtlı istek de şemadan okunur, alan sırası bayt karşılaştırmasında aynı kalır.
  const d = ChangesetIstegiSemasi.safeParse({ mutation_key: 'eksik:onizleme:kontrol', customer: musteri.customer, services });
  if (!d.success) throw new IpcHatasi('girdi_gecersiz', 'Değişiklik seti geçersiz');
  const govde: Govde = { customer: d.data.customer, services: d.data.services };
  if (!govdeSigarMi(govde)) throw new IpcHatasi('girdi_gecersiz', 'Değişiklik seti geçersiz');
  return { govde, alanlar: alanlariSigdir(musteri.alanlar, satirlar, notlar), musteriId: musteri.id };
}

/** Pasife alınan müşteride kartın sonrasında kalan etkin hizmet ve açık alacak (Showcase uyarısı, yazımı engellemez). */
function pasifKalanlar(db: Db, musteriId: string, k: KayitIcerigi, guncellenen: ReadonlySet<string>): string | null {
  const kapanan = new Set(k.guncellemeler.filter((g) => g.set.aktif === false).map((g) => g.hizmetId.toLowerCase()));
  const etkin = db.all<{ id: string }>('SELECT id FROM hizmet_yansima WHERE musteri_id = ? AND aktif = 1 AND silindi_at IS NULL', musteriId)
    .filter((h) => !(guncellenen.has(h.id) && kapanan.has(h.id))).length + k.yeniHizmetler.length;
  const acik = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM odeme_yansima WHERE musteri_id = ? AND ${ACIK_ODEME}`, musteriId)?.n ?? 0;
  const parcalar = [etkin > 0 ? `${etkin} etkin hizmet` : null, acik > 0 ? `${acik} açık alacak` : null].filter((p) => p !== null);
  return parcalar.length === 0 ? null : `Pasif müşteride ${parcalar.join(' ve ')} kalır`;
}

/** Aynı alan adı kartta iki kez ya da kartın değiştirmediği etkin, ödeme açan bir hizmette olamaz. */
function tanimlayiciDenetle(db: Db, iddialar: readonly string[], guncellenen: ReadonlySet<string>): void {
  if (new Set(iddialar).size !== iddialar.length) throw new IpcHatasi('girdi_gecersiz', 'Aynı alan adı kartta iki kez etkin');
  for (const ad of iddialar) {
    const cakisan = db.all<{ id: string }>(`SELECT id FROM hizmet_yansima WHERE tur = 'alan_adi' AND tanimlayici = ? AND aktif = 1
      AND yansitma IN ('ayri', 'dogrulanacak') AND silindi_at IS NULL`, ad).filter((s) => !guncellenen.has(s.id));
    if (cakisan.length > 0) throw new IpcHatasi('girdi_gecersiz', `${ad}: alan adı başka etkin hizmette`);
  }
}

export const eksikKartiMi = (v: OneriVerisi): v is KayitDuzeltmeVerisi | IslemVerisi =>
  v.tur === 'kayit_duzeltme' || islemKartiMi(v);

/** Onay kutusu önizlemesi: kart girdi almaz; istek güncel yansımadan her seferinde yeniden kurulur. */
export function kayitOnizle(
  db: Db, s: OneriSatiri, v: OneriVerisi, girdi: OneriGirdisi | undefined, bagAl: () => { hedef: string; ozet: string },
  simdi = Date.now(),
): { istek: HazirIstek; degisiklik: OneriDegisiklik } {
  if (islemKartiMi(v)) return islemOnizle(db, s, v, girdi, bagAl, simdi);
  if (girdi !== undefined) throw new IpcHatasi('girdi_gecersiz', 'Bu kart girdi kabul etmiyor');
  if (v.tur !== 'kayit_duzeltme') throw new IpcHatasi('onizleme_bayat', 'Kart değişti');
  const plan = kayitPlaniKur(db, v, 'onizleme');
  if (s.musteri_id !== plan.musteriId) throw new IpcHatasi('onizleme_bayat', 'Kartın müşterisi değişti');
  const { hedef, ozet } = bagAl();
  return {
    istek: { tur: 'kayit_changeset', hedef, ozet, govde: plan.govde },
    degisiklik: { eylem: v.eylem, hizmetId: null, alanlar: plan.alanlar },
  };
}
