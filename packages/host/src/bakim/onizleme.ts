import {
  FaturaEylemiSemasi, FiyatEylemiSemasi, karsilikKurus, OneriGirdisiSemasi, TAHSILAT_BANT_BP, TAHSILAT_TAM_ESIK_BP,
  type FaturaGirdisi, type FiyatOneriGirdisi, type OneriDegisiklik, type OneriGirdisi,
} from '@ofis/contracts';
import { gunFarki } from '../finans/tarih.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { KartTaslagi, OneriSatiri } from '../oneri/depo.js';
import { faturaIstegiMi, fiyatIstegiMi, kayitIstegiMi, type HazirIstek } from '../oneri/istekler.js';
import type { OdemeYansimaSatiri } from '../musteri/depo.js';
import { HizmetDegisikligiSemasi, HizmetOlusturSemasi } from '../showcase/defterYazmaSemasi.js';
import { BakimAlacagiIstegiSemasi, BolIstegiSemasi, TahsilatSemasi, type Tahsilat } from '../showcase/odemeYazmaSemasi.js';
import { donemIndeksi, donemSinirlari, mevcutDonem } from './donem.js';
import { bakimPlani, type BakimPlanGirdisi } from './plan.js';
import type { BakimServisi } from './servis.js';

export const yeniBakimIstegi = (i: HazirIstek): boolean => i.tur !== 'bitis' && i.tur !== 'sahiplik' && !faturaIstegiMi(i)
  && !fiyatIstegiMi(i) && !kayitIstegiMi(i);

function gecersiz(): never {
  throw new IpcHatasi('girdi_gecersiz', 'Bakım işleminin girdisi geçersiz');
}

function revizyon(r: number | null | undefined): number {
  if (r == null) throw new IpcHatasi('onizleme_bayat', 'Kayıt revizyonu yok; yansımayı eşitleyin');
  return r;
}

function dahilBitisiDogrula(kok: string, dahil: string | null | undefined): void {
  if (dahil != null && (donemIndeksi(kok, dahil) ?? 0) < 1) gecersiz();
}

const AlacakGovdesi = BakimAlacagiIstegiSemasi.omit({ mutation_key: true });
const BolmeGovdesi = BolIstegiSemasi.omit({ mutation_key: true });

type Bag = { hedef: string; ozet: string };
type BakimGirdisi = Exclude<OneriGirdisi, FaturaGirdisi | FiyatOneriGirdisi>;
const bakimGirdisiMi = (g: OneriGirdisi): g is BakimGirdisi =>
  !FaturaEylemiSemasi.safeParse(g.eylem).success && !FiyatEylemiSemasi.safeParse(g.eylem).success;
type BakimOnizleme = { istek: HazirIstek; degisiklik: OneriDegisiklik };
type OdendiGirdisi = Extract<BakimGirdisi, { eylem: 'showcase_odendi' }>;
type Alan = (ad: string, onceki: string | number | null, yeni: string | number | null) => void;

/** Kesit v6 öncesi tahsilat alanları Showcase'e gönderilmez. */
const TAHSILAT_KESIT_SURUMU = 6;
const BP = 10_000n;

/**
 * Döviz alacağının TL tahsilatı: kur elle (`kurE4`), o güne girilmiş elle kur ya da ödeme gününden önceki son bülten;
 * arada çekilemeyen bülten varsa eski bülten kullanılmaz (kur elle istenir). Karşılık alacağın %99'u ve üstü (en çok
 * %105) → `tam` (fark silinir); altı → `kismi` (faturalı alacak bölünemez); %105 üstü reddedilir.
 */
function tahsilatHazirla(g: BakimPlanGirdisi, o: OdemeYansimaSatiri & { tutar_kurus: number }, p: OdendiGirdisi,
  t: NonNullable<OdendiGirdisi['tahsilat']>, surum: number, alan: Alan): Tahsilat {
  if (surum < TAHSILAT_KESIT_SURUMU) {
    throw new IpcHatasi('yansima_eski', 'TL tahsilatı için Showcase v6 gerekli; şimdilik "Dolar olarak alındı" ile işaretle');
  }
  if (o.para_birimi === 'TRY') throw new IpcHatasi('girdi_gecersiz', 'Alacak zaten TL; tahsilat kuru gerekmez');
  const tcmb = t.kurE4 === null ? g.kur?.(o.para_birimi, p.tarih) ?? null : null;
  const kurE4 = t.kurE4 ?? tcmb?.kurE4;
  if (kurE4 === undefined) throw new IpcHatasi('girdi_gecersiz', 'Kur bulunamadı; elle gir');
  if (tcmb !== null && g.kurGuncel?.(tcmb, p.tarih) === false) {
    throw new IpcHatasi('girdi_gecersiz', `Güncel TCMB bülteni alınamadı (son: ${tcmb.bultenGunu}); kuru elle gir`);
  }
  const karsilik = karsilikKurus(t.tutarKurus, kurE4);
  const alacak = BigInt(o.tutar_kurus);
  if (BigInt(karsilik) * BP > alacak * (BP + BigInt(TAHSILAT_BANT_BP))) {
    throw new IpcHatasi('girdi_gecersiz', 'Fazla ödeme: kur ya da tutarı kontrol et');
  }
  const tam = BigInt(karsilik) * BP >= alacak * (BP - BigInt(TAHSILAT_TAM_ESIK_BP));
  if (karsilik < 1) throw new IpcHatasi('girdi_gecersiz', 'Alınan TL çok düşük; karşılığı 1 kuruştan az');
  if (!tam && o.fatura_id !== null) {
    throw new IpcHatasi('girdi_gecersiz', 'Faturalı alacak kısmi kapatılamaz; alacağın tamamını gir');
  }
  const s = TahsilatSemasi.safeParse({
    amount_minor: t.tutarKurus, currency: 'TRY', fx_rate_e4: kurE4,
    fx_rate_date: tcmb === null ? p.tarih : tcmb.bultenGunu, fx_source: tcmb === null || tcmb.kaynak === 'elle' ? 'elle' : 'tcmb_satis',
    covered_minor: karsilik, mode: tam ? 'tam' : 'kismi',
  });
  if (!s.success) return gecersiz();
  alan('settled_try_minor', null, s.data.amount_minor);
  alan('fx_rate', null, s.data.fx_rate_e4);
  alan('fx_rate_date', null, s.data.fx_rate_date);
  alan('fx_source', null, s.data.fx_source);
  alan('covered_minor', null, karsilik);
  if (!tam) alan('remainder_minor', null, o.tutar_kurus - karsilik);
  else if (karsilik < o.tutar_kurus) alan('shortfall_minor', null, o.tutar_kurus - karsilik);
  return s.data;
}

function hazirla(g: BakimPlanGirdisi, k: KartTaslagi, p: BakimGirdisi, bagAl: () => Bag, surum: number): BakimOnizleme {
  const v = k.veri;
  if (!('eylemler' in v) || !(v.eylemler as readonly string[]).includes(p.eylem)) return gecersiz();
  const h = g.hizmetler.find((s) => s.id === k.hizmetId);
  const hizmet = () => {
    if (h === undefined) throw new IpcHatasi('onizleme_bayat', 'Bakım satırı değişti');
    return h;
  };
  const alanlar: OneriDegisiklik['alanlar'] = [];
  const alan: Alan = (ad, onceki, yeni) => {
    alanlar.push({ alan: ad, onceki: onceki === null ? null : String(onceki), yeni: yeni === null ? null : String(yeni) });
  };
  const sonuc = (istek: HazirIstek): BakimOnizleme => ({ istek, degisiklik: { eylem: p.eylem, hizmetId: k.hizmetId, alanlar } });
  switch (p.eylem) {
    case 'fiyat_onayi': {
      if (v.tur !== 'fiyat') return gecersiz();
      const s = hizmet();
      alan('amount_minor', v.tutarKurus, p.tutar);
      return sonuc({ tur: 'fiyat', hizmetId: s.id, govde: {
        expected_revision: revizyon(s.revizyon), donemBaslangic: v.donemBaslangic, donemBitis: v.donemBitis, tutar: p.tutar,
        paraBirimi: v.paraBirimi, kaynak: p.tutar === v.tutarKurus && v.fiyatKaynagi !== 'yok' ? v.fiyatKaynagi : 'elle',
      } });
    }
    case 'showcase_erteleme': {
      const fark = gunFarki(p.bitis, g.bugun);
      if (fark <= 0 || fark > 366) return gecersiz();
      const m = g.musteri;
      const reason = p.gerekce.trim();
      alan('annual_fee_deferred_until', m.ucret_erteleme_bitis, p.bitis);
      alan('annual_fee_deferral_reason', m.ucret_erteleme_gerekce, reason);
      return sonuc({ tur: 'erteleme', ...bagAl(), govde: {
        customer: { mode: 'existing', id: m.id, expected_revision: revizyon(m.revizyon),
          set: { annual_fee_deferral: { until: p.bitis, reason } } },
        services: [],
      } });
    }
    case 'showcase_bakim_satiri': {
      dahilBitisiDogrula(p.kok, p.dahilBitis);
      const d = donemSinirlari(p.kok, mevcutDonem(p.kok, g.bugun) || 1);
      const s = HizmetOlusturSemasi.safeParse({
        type: 'bakim', label: null, provider: null, identifier: null, period_start: d.baslangic, period_end: d.bitis,
        period_years: 1, amount_minor: p.tutar, currency: p.paraBirimi ?? 'TRY', account_owner: 'bilinmiyor', payer: 'bilinmiyor',
        charge_mode: 'dogrulanacak', is_active: true, expiry_source: null, expiry_verified_at: null, notes: null,
        anchor_date: p.kok, ...(p.dahilBitis === undefined ? {} : { included_until: p.dahilBitis }),
      });
      if (!s.success) return gecersiz();
      alan('anchor_date', null, p.kok);
      alan('amount_minor', null, p.tutar);
      alan('currency', null, s.data.currency);
      alan('period_start', null, d.baslangic);
      alan('period_end', null, d.bitis);
      if (p.dahilBitis != null) alan('included_until', null, p.dahilBitis);
      return sonuc({ tur: 'bakim_satiri', ...bagAl(), govde: {
        customer_id: g.musteri.id, customer_expected_revision: revizyon(g.musteri.revizyon), service: s.data,
      } });
    }
    case 'showcase_bakim_duzelt': {
      const s = hizmet();
      // Girdi kartın ihlalini gidermeli; aksi halde kart uygulanmış görünür ama ihlal sürer.
      if (v.tur === 'yillik_ucret_ihlali' && ((v.kod === 'kok_eksik' && p.kok === undefined)
        || (v.kod === 'tutar_yok' && p.tutar === undefined))) {
        throw new IpcHatasi('girdi_gecersiz', v.kod === 'kok_eksik' ? 'Kök tarihi gerekli' : 'Tutar gerekli');
      }
      if (p.kok !== undefined && (s.kok_tarih !== null || g.odemeler.some((o) =>
        o.hizmet_id === s.id && o.tur === 'bakim' && o.silindi_at === null))) return gecersiz();
      // Birim değişimi eski sayıyı yeni birimde bırakmasın (15.000 TL → 15.000 USD): yeni tutar zorunlu.
      if (p.paraBirimi !== undefined && p.paraBirimi !== s.para_birimi && p.tutar === undefined) {
        throw new IpcHatasi('girdi_gecersiz', 'Para birimi değişince yeni tutar gerekli');
      }
      if (p.tutar !== undefined) alan('amount_minor', s.tutar_kurus, p.tutar);
      if (p.tutar !== undefined || p.paraBirimi !== undefined) alan('currency', s.para_birimi, p.paraBirimi ?? s.para_birimi);
      const kok = p.kok;
      let donem = {};
      if (kok !== undefined) {
        if (p.dahilBitis !== undefined && s.dahil_bitis !== null) return gecersiz();
        const dahil = p.dahilBitis ?? s.dahil_bitis;
        dahilBitisiDogrula(kok, dahil);
        alan('anchor_date', s.kok_tarih, kok);
        if (p.dahilBitis !== undefined) {
          alan('included_until', s.dahil_bitis, p.dahilBitis);
          donem = { included_until: p.dahilBitis };
        }
        const bitis = donemIndeksi(kok, s.donem_bitis) ?? 0;
        const baslangic = s.donem_baslangic === null ? bitis - 1 : donemIndeksi(kok, s.donem_baslangic);
        // Showcase dolu başlangıcı bitişten tam bir dönem önce ister (`period_not_on_anchor`).
        if (bitis < 1 || baslangic !== bitis - 1) {
          const d = donemSinirlari(kok, mevcutDonem(kok, s.donem_baslangic ?? kok) || 1);
          donem = { ...donem, period_start: d.baslangic, period_end: d.bitis, period_years: 1 };
          alan('period_start', s.donem_baslangic, d.baslangic);
          alan('period_end', s.donem_bitis, d.bitis);
          if (s.donem_yil !== 1) alan('period_years', s.donem_yil, 1);
        }
      }
      const set = HizmetDegisikligiSemasi.safeParse({
        ...(p.tutar === undefined ? {} : { amount_minor: p.tutar }),
        ...(p.paraBirimi === undefined || p.paraBirimi === s.para_birimi ? {} : { currency: p.paraBirimi }),
        ...(kok === undefined ? {} : { anchor_date: kok, ...donem }),
      });
      if (!set.success) return gecersiz();
      return sonuc({ tur: 'bakim_duzelt', ...bagAl(), hizmetId: s.id, govde: { expected_revision: revizyon(s.revizyon), set: set.data } });
    }
    case 'showcase_bakim_alacagi': {
      if ((v.tur !== 'yenileme_taslagi' && v.tur !== 'yillik_ucret_ihlali') || v.donemBitis === null) return gecersiz();
      const s = hizmet();
      alan('period_end', null, v.donemBitis);
      alan('amount_minor', null, p.tutar);
      alan('currency', null, s.para_birimi);
      // Y1 satır tutarını alacağa eşitler, daha yeni dönemde satırı ilerletir; ikisi de onayda görünür.
      if (s.tutar_kurus !== p.tutar) alan('service.amount_minor', s.tutar_kurus, p.tutar);
      if (v.donemBitis > s.donem_bitis && v.donemBaslangic !== null) {
        alan('service.period_start', s.donem_baslangic, v.donemBaslangic);
        alan('service.period_end', s.donem_bitis, v.donemBitis);
      }
      const govde = AlacakGovdesi.safeParse({ expected_revision: revizyon(s.revizyon), period_end: v.donemBitis, amount_minor: p.tutar });
      if (!govde.success) return gecersiz();
      return sonuc({ tur: 'bakim_alacagi', ...bagAl(), hizmetId: s.id, govde: govde.data });
    }
    case 'showcase_odendi':
    case 'showcase_bol': {
      const odemeId = 'odemeId' in v ? v.odemeId : null;
      const o = g.odemeler.find((s) => s.id === odemeId);
      if (o === undefined || o.tutar_kurus === null) return gecersiz();
      const expected_revision = revizyon(o.revizyon);
      if (p.eylem === 'showcase_bol') {
        if (p.ilkKurus >= o.tutar_kurus || o.fatura_id !== null) return gecersiz();
        alan('amount_minor', o.tutar_kurus, p.ilkKurus);
        alan('remainder_minor', null, o.tutar_kurus - p.ilkKurus);
        const govde = BolmeGovdesi.safeParse({ expected_revision, first_amount_minor: p.ilkKurus });
        if (!govde.success) return gecersiz();
        return sonuc({ tur: 'bol', ...bagAl(), odemeId: o.id, govde: govde.data });
      }
      if (p.tarih < '2015-01-01' || p.tarih > g.bugun) return gecersiz();
      alan('status', o.durum, 'odendi');
      alan('paid_date', o.odeme_tarihi, p.tarih);
      alan('collection_ref', o.tahsilat_ref, p.dekont);
      alan('amount_minor', null, o.tutar_kurus);
      alan('currency', null, o.para_birimi);
      const govde = { expected_revision, paid_date: p.tarih, collection_ref: p.dekont };
      if (p.tahsilat === undefined) return sonuc({ tur: 'odendi', ...bagAl(), odemeId: o.id, govde });
      const settlement = tahsilatHazirla(g, { ...o, tutar_kurus: o.tutar_kurus }, p, p.tahsilat, surum, alan);
      return sonuc({ tur: 'odendi', ...bagAl(), odemeId: o.id, govde: { ...govde, settlement } });
    }
  }
}

export function bakimOnizle(bakim: BakimServisi, s: OneriSatiri, p: OneriGirdisi | undefined, bagAl: () => Bag): BakimOnizleme {
  if (!bakim.hazirMi()) throw new IpcHatasi('yansima_eski', 'Bakım için güncel Showcase v3 kesiti gerekli');
  const girdi = OneriGirdisiSemasi.safeParse(p);
  if (!girdi.success || !bakimGirdisiMi(girdi.data)) return gecersiz();
  const g = s.musteri_id === null ? null : bakim.girdi(s.musteri_id);
  const kart = g === null ? undefined : bakimPlani(g).find((k) => k.dedupeKey === s.dedupe_key);
  if (g === null || kart === undefined) throw new IpcHatasi('onizleme_bayat', 'Bakım kartının koşulu değişti');
  return hazirla(g, kart, girdi.data, bagAl, bakim.kesitSurumu());
}
