// Saf fatura kuyruğu: yansıma satırları + İstanbul günü → alacak başına belge ve tahsil durumu, tek sınıf.
// Kaynakta silinmiş alacak girmez. Belge yalnız bağlı, iptal olmayan, kaynakta duran faturadan gelir.
import {
  FaturaBelgeTuruSemasi, FaturaDurumuSemasi, FaturaSinifiSemasi, OdemeDurumuSemasi, type FaturaDogrulamaNedeni,
  type FaturaKuyrukSatiri, type FaturaOzetSatiri, type FaturaSinifi, type FaturaVarsayilani,
} from '@ofis/contracts';
import { bosParaToplami } from '../finans/hesap.js';
import type {
  FaturaYansimaSatiri, HizmetYansimaSatiri, MusteriYansimaSatiri, OdemeYansimaSatiri,
} from '../musteri/depo.js';
import { alacagaEkle, faturaKapsamDisi } from '../musteri/gorunum.js';

export interface FaturaKuyrukGirdisi {
  bugun: string;
  musteriler: readonly MusteriYansimaSatiri[];
  hizmetler: readonly HizmetYansimaSatiri[];
  odemeler: readonly OdemeYansimaSatiri[];
  faturalar: readonly FaturaYansimaSatiri[];
  /** Belgesiz ve işaretsiz alacağın varsayılanı; verilmezse `gerekli` (göç 024 öncesi davranış). */
  varsayilan?: FaturaVarsayilani;
  /** Alacak başına "fatura gerekli" işareti (elle ya da faturalı işten). */
  gerekliOdemeler?: ReadonlyMap<string, boolean>;
}

/** Sınıflanmış alacak: kart planı da aynı türetmeyi kullanır. */
export interface FaturaAlacagi {
  odeme: OdemeYansimaSatiri;
  musteri: MusteriYansimaSatiri | null;
  /** Bağlı geçerli fatura (taslak ya da kesildi); yoksa null. */
  fatura: FaturaYansimaSatiri | null;
  muaf: boolean;
  /** Belgesiz, Showcase'te muaf değil ve fatura gerekmiyor (varsayılan ya da elle): `fatura_gerekmez` sınıfında. */
  varsayilanMuaf: boolean;
  /** Elle ya da faturalı işten gelen "fatura gerekli" işareti. */
  gerekli: boolean;
  sinif: FaturaSinifi;
  neden: FaturaDogrulamaNedeni | null;
}

/** Belirsiz sahiplik bakım dahil her bağlı hizmette doğrulama ister (`musteri`/`yok` kalemler önceden elenir). */
const SAHIPLIK_BELIRSIZ_YANSITMA: ReadonlySet<string> = new Set(['dogrulanacak', 'bakima_dahil']);

function dogrulamaNedeni(o: OdemeYansimaSatiri, m: MusteriYansimaSatiri | null, h: HizmetYansimaSatiri | undefined):
FaturaDogrulamaNedeni | null {
  if (h !== undefined && (h.odeyen === 'bilinmiyor' || SAHIPLIK_BELIRSIZ_YANSITMA.has(h.yansitma))) return 'sahiplik';
  if (m?.iliski == null) return 'iliski';
  if (m.iliski === 'ortak_uzerinden') return 'ortak';
  if (m.iliski === 'ic_marka') return 'ic_marka';
  if (o.tutar_kurus === null) return 'tutar_eksik';
  return null;
}

function sinifBul(belge: string | null, odendi: boolean, muaf: boolean, neden: FaturaDogrulamaNedeni | null): FaturaSinifi {
  if (belge === 'kesildi') return odendi ? 'tamam' : 'kesildi_odenmedi';
  if (muaf) return 'fatura_gerekmez';
  if (belge === null && neden !== null) return 'dogrulanacak';
  return odendi ? 'odendi_kesilmedi' : 'bekliyor';
}

export function faturaAlacaklari(g: FaturaKuyrukGirdisi): FaturaAlacagi[] {
  const musteriler = new Map(g.musteriler.map((m) => [m.id, m]));
  const hizmetler = new Map(g.hizmetler.map((h) => [h.id, h]));
  const faturalar = new Map(g.faturalar.filter((f) => f.silindi_at === null && f.durum !== 'iptal').map((f) => [f.id, f]));
  const sonuc: FaturaAlacagi[] = [];
  for (const o of g.odemeler) {
    if (o.silindi_at !== null) continue;
    const musteri = musteriler.get(o.musteri_id) ?? null;
    const fatura = (o.fatura_id === null ? undefined : faturalar.get(o.fatura_id)) ?? null;
    const hizmet = o.hizmet_id === null ? undefined : hizmetler.get(o.hizmet_id);
    // Faturalanmayacak kalem (müşteri öder, yansıtma yok) kuyruğa girmez; yine de bağlanmış belge görünür kalır.
    if (fatura === null && faturaKapsamDisi(hizmet)) continue;
    const muaf = o.fatura_muaf_gerekce !== null;
    const isaret = g.gerekliOdemeler?.get(o.id);
    const varsayilanMuaf = fatura === null && !muaf && !(isaret ?? (g.varsayilan ?? 'gerekli') === 'gerekli');
    const neden = dogrulamaNedeni(o, musteri, hizmet);
    const sinif = varsayilanMuaf ? 'fatura_gerekmez' : sinifBul(fatura?.durum ?? null, o.durum === 'odendi', muaf, neden);
    sonuc.push({
      odeme: o, musteri, fatura, muaf, varsayilanMuaf, gerekli: isaret === true, sinif, neden: sinif === 'dogrulanacak' ? neden : null,
    });
  }
  return sonuc;
}

/** Elle açılış: ilişki koşulu aranmaz; sahiplik belirsizliği engeller. Muafiyet kaldırma tutardan bağımsızdır. */
export function elleUygun(a: FaturaAlacagi): boolean {
  const tutarli = a.muaf || (a.odeme.tutar_kurus !== null && a.odeme.tutar_kurus > 0);
  return a.fatura === null && tutarli && a.musteri !== null && a.musteri.arsiv_at === null
    && a.musteri.silindi_at === null && (a.neden === null || a.neden === 'iliski' || a.neden === 'ortak' || a.neden === 'ic_marka');
}

/** Satırdan kart: elle uygun alacak ya da taslak faturanın kesim kartı. */
const kartAcilabilir = (a: FaturaAlacagi): boolean => elleUygun(a) || a.fatura?.durum === 'taslak';

/** Eylem önceliği: önce kesilmesi gereken, en sonda kapanmış satırlar. */
const SIRA: Readonly<Record<FaturaSinifi, number>> = {
  odendi_kesilmedi: 0, dogrulanacak: 1, bekliyor: 2, kesildi_odenmedi: 3, fatura_gerekmez: 4, tamam: 5,
};

function satir(a: FaturaAlacagi): FaturaKuyrukSatiri {
  const { odeme: o, fatura: f } = a;
  return {
    odemeId: o.id, musteriId: o.musteri_id, musteriAdi: a.musteri?.ad.slice(0, 300) ?? '', hizmetId: o.hizmet_id,
    aciklama: o.aciklama.slice(0, 500), odemeDurumu: OdemeDurumuSemasi.catch('bekliyor').parse(o.durum),
    tutar: o.tutar_kurus === null || !/^[A-Z]{3}$/.test(o.para_birimi) ? null : { kurus: o.tutar_kurus, paraBirimi: o.para_birimi },
    vade: o.vade, odemeTarihi: o.odeme_tarihi, sinif: a.sinif, neden: a.neden,
    fatura: f === null ? null : {
      id: f.id, tur: FaturaBelgeTuruSemasi.catch('e_arsiv').parse(f.tur), durum: FaturaDurumuSemasi.catch('taslak').parse(f.durum),
      belgeNo: f.belge_no, belgeTarihi: f.belge_tarihi,
    },
    muafGerekce: o.fatura_muaf_gerekce?.slice(0, 500) ?? null,
    kartAcilabilir: kartAcilabilir(a),
    varsayilanMuaf: a.varsayilanMuaf,
    gerekli: a.gerekli,
  };
}

export function faturaKuyrugu(g: FaturaKuyrukGirdisi): FaturaKuyrukSatiri[] {
  return faturaAlacaklari(g)
    .sort((a, b) => SIRA[a.sinif] - SIRA[b.sinif] || (a.odeme.vade < b.odeme.vade ? -1 : a.odeme.vade > b.odeme.vade ? 1 : 0)
      || (a.odeme.id < b.odeme.id ? -1 : 1))
    .map(satir);
}

/** Sınıf başına adet ve para birimi toplamı (bütün sınıflar, boş olanlar dahil). */
export function faturaOzeti(satirlar: readonly FaturaKuyrukSatiri[]): FaturaOzetSatiri[] {
  return FaturaSinifiSemasi.options.map((sinif) => {
    const toplam = bosParaToplami();
    let adet = 0;
    for (const s of satirlar) {
      if (s.sinif !== sinif) continue;
      adet += 1;
      alacagaEkle(toplam, s.tutar?.kurus ?? null, s.tutar?.paraBirimi ?? '');
    }
    return { sinif, adet, toplam };
  });
}
