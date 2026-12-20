// Saf görünüm: yansıma satırları + İstanbul günü → `musteri.liste` satırları ve `musteri.detay` gövdesi
// (satır üreticileri `finansDokumu.ts` de kullanır).
// Şema dışına düşmüş saklı değer (sonraki dalgalarda eklenecek enum) satırı düşürmez; güvenli karşılığa iner.
import {
  FaturaBelgeTuruSemasi, FaturaDurumuSemasi, HesapSahibiSemasi, HizmetTuruSemasi, MusteriIliskisiSemasi, MUSTERI_FATURA_AZAMI,
  MUSTERI_HIZMET_AZAMI, MUSTERI_ODEME_AZAMI, MUSTERI_TEKLIF_AZAMI, OdemeDurumuSemasi, OdemeTahsilatiSemasi, OdeyenSemasi, ParaBirimiSemasi,
  TeklifDurumuSemasi, TeklifTuruSemasi, YansitmaKipiSemasi, type MusteriDetaySonucu, type MusteriFaturaSatiri, type MusteriHizmetSatiri,
  type MusteriListeSatiri, type MusteriOdemeSatiri, type MusteriTeklifSatiri, type OdemeTahsilati, type OdemeYonu, type ParaBirimiToplamlari,
  type VadeTutar,
} from '@ofis/contracts';
import { bosParaToplami } from '../finans/hesap.js';
import { gunFarki } from '../finans/tarih.js';
import type {
  FaturaYansimaSatiri, HizmetYansimaSatiri, MusteriYansimaSatiri, OdemeYansimaSatiri, TeklifYansimaSatiri,
} from './depo.js';

type SadeDetay = Omit<MusteriDetaySonucu, 'gizli' | 'kesitAt' | 'cekildiAt'>;

const tutar = (kurus: number | null, paraBirimi: string): VadeTutar | null =>
  (kurus === null || !/^[A-Z]{3}$/.test(paraBirimi) ? null : { kurus, paraBirimi });

const tur = (d: string) => HizmetTuruSemasi.catch('diger').parse(d);
const hesapSahibi = (d: string) => HesapSahibiSemasi.catch('bilinmiyor').parse(d);
const odeyen = (d: string) => OdeyenSemasi.catch('bilinmiyor').parse(d);
const yansitma = (d: string) => YansitmaKipiSemasi.catch('dogrulanacak').parse(d);

/** Ödeme yönü: müşteri öderse `musteri_oder`; biz ödeyip ayrı yansıtıyorsak `tahsil_et`; diğerlerinde yok. */
export function odemeYonuBelirle(h: Pick<HizmetYansimaSatiri, 'odeyen' | 'yansitma'>): OdemeYonu | undefined {
  if (h.odeyen === 'musteri') return 'musteri_oder';
  if (h.odeyen === 'biz' && h.yansitma === 'ayri') return 'tahsil_et';
  return undefined;
}

/** Faturalanmayacak kalem: üçüncü tarafa müşteri öder ya da maliyet yansıtılmaz (kuyruk ve sayaç aynı kural). */
export const faturaKapsamDisi = (h: Pick<HizmetYansimaSatiri, 'odeyen' | 'yansitma'> | undefined): boolean =>
  h !== undefined && (h.odeyen === 'musteri' || h.yansitma === 'yok');

const sahiplikBelirsiz = (h: HizmetYansimaSatiri): boolean =>
  hesapSahibi(h.hesap_sahibi) === 'bilinmiyor' || odeyen(h.odeyen) === 'bilinmiyor' || yansitma(h.yansitma) === 'dogrulanacak';

/**
 * Açık alacağa ekler: tutarsız kalem `eksikTutarAdedi`, TRY/USD/EUR dışı kalem `digerParaAdedi`; toplam güvenli
 * tamsayıyı aşacaksa kalem eklenmez, eksik sayılır (sonuç şeması reddetmesin).
 */
export function alacagaEkle(hedef: ParaBirimiToplamlari, kurus: number | null, paraBirimi: string): void {
  if (kurus === null) {
    hedef.eksikTutarAdedi += 1;
    return;
  }
  const para = ParaBirimiSemasi.safeParse(paraBirimi);
  if (!para.success) {
    hedef.digerParaAdedi = (hedef.digerParaAdedi ?? 0) + 1;
    return;
  }
  const toplam = hedef[para.data].toplamKurus + kurus;
  if (!Number.isSafeInteger(toplam)) {
    hedef.eksikTutarAdedi += 1;
    return;
  }
  hedef[para.data].toplamKurus = toplam;
  hedef[para.data].adet += 1;
}

export const etkinHizmet = (h: HizmetYansimaSatiri): boolean => h.aktif === 1 && h.silindi_at === null;
export const acikOdeme = (o: OdemeYansimaSatiri): boolean => o.silindi_at === null && o.durum !== 'odendi';
export const gecikmis = (o: OdemeYansimaSatiri, bugun: string): boolean =>
  o.durum !== 'odendi' && (o.durum === 'gecikti' || o.vade < bugun);

/** Kesit v4 faturaları kimliğe göre; null: yansıma v4 değil, fatura alanları dönmez. */
export type FaturaHaritasi = ReadonlyMap<string, FaturaYansimaSatiri> | null;

export function faturaHaritasi(faturalar: readonly FaturaYansimaSatiri[] | null): FaturaHaritasi {
  return faturalar === null ? null : new Map(faturalar.map((f) => [f.id, f]));
}

/** Bağlı iptal olmayan, kaynakta duran fatura; yoksa null. */
function bagliFatura(o: OdemeYansimaSatiri, f: FaturaHaritasi): FaturaYansimaSatiri | null {
  const fatura = o.fatura_id === null ? undefined : f?.get(o.fatura_id);
  return fatura === undefined || fatura.durum === 'iptal' || fatura.silindi_at !== null ? null : fatura;
}

/** Belgesiz alacağın etkin "fatura gerekli" kararı (`fatura/isaret.ts`); verilmezse gerekli (eski davranış). */
export type FaturaGerekliMi = (odemeId: string) => boolean;
const hepGerekli: FaturaGerekliMi = () => true;

/**
 * Kesilmesi gereken belge: kapsamda, muaf değil, kesilmiş faturası yok, ödendi ya da vadesi geldi. Belgesiz alacak
 * yalnız etkin karar "gerekli" ise sayılır (kuyruktaki `fatura_gerekmez` sınıfıyla aynı).
 */
const kesilmemis = (o: OdemeYansimaSatiri, f: FaturaHaritasi, bugun: string, h: ReadonlyMap<string, HizmetYansimaSatiri>,
  gerekliMi: FaturaGerekliMi): boolean =>
  o.silindi_at === null && o.fatura_muaf_gerekce === null && bagliFatura(o, f)?.durum !== 'kesildi'
  && (bagliFatura(o, f) !== null || (!faturaKapsamDisi(o.hizmet_id === null ? undefined : h.get(o.hizmet_id)) && gerekliMi(o.id)))
  && (o.durum === 'odendi' || o.vade <= bugun);

export function listeSatiri(
  m: MusteriYansimaSatiri, hizmetler: readonly HizmetYansimaSatiri[], odemeler: readonly OdemeYansimaSatiri[], bugun: string,
  faturalar: FaturaHaritasi = null, gerekliMi: FaturaGerekliMi = hepGerekli,
): MusteriListeSatiri {
  const etkin = hizmetler.filter(etkinHizmet);
  const sonraki = etkin.reduce<HizmetYansimaSatiri | null>((en, h) => (en === null || h.donem_bitis < en.donem_bitis ? h : en), null);
  const acikAlacak = bosParaToplami();
  let gecikmisAdet = 0;
  for (const o of odemeler) {
    if (!acikOdeme(o)) continue;
    alacagaEkle(acikAlacak, o.tutar_kurus, o.para_birimi);
    if (gecikmis(o, bugun)) gecikmisAdet += 1;
  }
  return {
    id: m.id, ad: m.ad, sirket: m.sirket, crmDurumu: m.durum || '-',
    iliski: m.iliski === null ? null : MusteriIliskisiSemasi.nullable().catch(null).parse(m.iliski),
    arsivli: m.arsiv_at !== null, kaynaktaSilindi: m.silindi_at !== null,
    hizmetAdedi: etkin.length,
    sahiplikBelirsizAdedi: etkin.filter(sahiplikBelirsiz).length,
    sonrakiYenileme: sonraki === null ? null : {
      hizmetId: sonraki.id, tur: tur(sonraki.tur), bitisGun: sonraki.donem_bitis,
      kalanGun: gunFarki(sonraki.donem_bitis, bugun), odeyen: odeyen(sonraki.odeyen),
    },
    acikAlacak,
    gecikmisOdemeAdedi: gecikmisAdet,
    ...(faturalar === null ? {} : (() => {
      const hHaritasi = new Map(hizmetler.map((h) => [h.id, h]));
      return { kesilmemisFaturaAdedi: odemeler.filter((o) => kesilmemis(o, faturalar, bugun, hHaritasi, gerekliMi)).length };
    })()),
  };
}

/** Müşteri başına hizmet/ödeme gruplayıp liste satırlarını üretir (ada göre, Türkçe sıralı). */
export function listeSatirlari(
  musteriler: readonly MusteriYansimaSatiri[], hizmetler: readonly HizmetYansimaSatiri[],
  odemeler: readonly OdemeYansimaSatiri[], bugun: string, tumu: boolean, faturalar: FaturaHaritasi = null,
  gerekliMi: FaturaGerekliMi = hepGerekli,
): MusteriListeSatiri[] {
  const grupla = <T extends { musteri_id: string }>(dizi: readonly T[]): Map<string, T[]> => {
    const harita = new Map<string, T[]>();
    for (const s of dizi) harita.set(s.musteri_id, [...(harita.get(s.musteri_id) ?? []), s]);
    return harita;
  };
  const h = grupla(hizmetler);
  const o = grupla(odemeler);
  return musteriler
    .filter((m) => tumu || (m.arsiv_at === null && m.silindi_at === null))
    .map((m) => listeSatiri(m, h.get(m.id) ?? [], o.get(m.id) ?? [], bugun, faturalar, gerekliMi))
    .sort((a, b) => a.ad.localeCompare(b.ad, 'tr') || (a.id < b.id ? -1 : 1));
}

export function hizmetSatiri(h: HizmetYansimaSatiri, bugun: string): MusteriHizmetSatiri {
  return {
    id: h.id, tur: tur(h.tur), etiket: h.etiket, saglayici: h.saglayici,
    donemBaslangic: h.donem_baslangic, donemBitis: h.donem_bitis, kalanGun: gunFarki(h.donem_bitis, bugun),
    donemYil: h.donem_yil, tutar: tutar(h.tutar_kurus, h.para_birimi),
    hesapSahibi: hesapSahibi(h.hesap_sahibi), odeyen: odeyen(h.odeyen), yansitma: yansitma(h.yansitma),
    aktif: h.aktif === 1, kaynaktaSilindi: h.silindi_at !== null,
  };
}

/** Yansımadaki TL tahsilatı (beş kolon birlikte dolu ve geçerliyse); Showcase `tcmb_satis` → `tcmb`. */
function tahsilatEki(o: OdemeYansimaSatiri): { tahsilat?: OdemeTahsilati } {
  const t = OdemeTahsilatiSemasi.safeParse({
    tutarKurus: o.tahsil_kurus, paraBirimi: o.tahsil_para, kurE4: o.kur_e4, kurGunu: o.kur_gunu,
    kaynak: o.kur_kaynagi === 'tcmb_satis' ? 'tcmb' : o.kur_kaynagi,
  });
  return t.success ? { tahsilat: t.data } : {};
}

export function odemeSatiri(o: OdemeYansimaSatiri, bugun: string, faturalar: FaturaHaritasi): MusteriOdemeSatiri {
  const f = bagliFatura(o, faturalar);
  return {
    id: o.id, hizmetId: o.hizmet_id, aciklama: o.aciklama, durum: OdemeDurumuSemasi.catch('bekliyor').parse(o.durum),
    vade: o.vade, kalanGun: gunFarki(o.vade, bugun), gecikmis: gecikmis(o, bugun), odemeTarihi: o.odeme_tarihi,
    tutar: tutar(o.tutar_kurus, o.para_birimi), kaynaktaSilindi: o.silindi_at !== null, ...tahsilatEki(o),
    ...(faturalar === null ? {} : {
      fatura: f === null ? null : { id: f.id, durum: FaturaDurumuSemasi.catch('taslak').parse(f.durum), belgeNo: f.belge_no },
      faturaMuaf: o.fatura_muaf_gerekce !== null,
    }),
  };
}

function faturaSatiri(f: FaturaYansimaSatiri, odemeler: readonly OdemeYansimaSatiri[]): MusteriFaturaSatiri {
  return {
    id: f.id, tur: FaturaBelgeTuruSemasi.catch('e_arsiv').parse(f.tur), durum: FaturaDurumuSemasi.catch('taslak').parse(f.durum),
    belgeNo: f.belge_no, belgeTarihi: f.belge_tarihi, toplam: tutar(f.toplam_kurus, f.para_birimi),
    odemeAdedi: odemeler.filter((o) => o.fatura_id === f.id && o.silindi_at === null).length, kaynaktaSilindi: f.silindi_at !== null,
  };
}

function teklifSatiri(t: TeklifYansimaSatiri): MusteriTeklifSatiri {
  return {
    id: t.id, baslik: t.baslik, durum: TeklifDurumuSemasi.catch('taslak').parse(t.durum),
    toplam: tutar(t.toplam_kurus, t.para_birimi), gecerlilik: t.gecerlilik, olusturmaAt: t.olusturma_at,
    kaynaktaSilindi: t.silindi_at !== null,
    ...(t.tur === null ? {} : { tur: TeklifTuruSemasi.catch('ana').parse(t.tur), ustTeklifId: t.ust_teklif_id }),
  };
}

/** Açık ödemeler vade artan, ardından kapananlar ve kaynakta silinenler vade azalan; ilk MUSTERI_ODEME_AZAMI. */
function odemeSirasi(a: OdemeYansimaSatiri, b: OdemeYansimaSatiri): number {
  const aAcik = acikOdeme(a);
  const bAcik = acikOdeme(b);
  if (aAcik !== bAcik) return aAcik ? -1 : 1;
  const fark = a.vade < b.vade ? -1 : a.vade > b.vade ? 1 : 0;
  return (aAcik ? fark : -fark) || (a.id < b.id ? -1 : 1);
}

export function detayGovdesi(
  m: MusteriYansimaSatiri, hizmetler: readonly HizmetYansimaSatiri[], odemeler: readonly OdemeYansimaSatiri[],
  teklifler: readonly TeklifYansimaSatiri[], bugun: string, faturalar: readonly FaturaYansimaSatiri[] | null = null,
  gerekliMi: FaturaGerekliMi = hepGerekli,
): SadeDetay {
  const kirpildi = hizmetler.length > MUSTERI_HIZMET_AZAMI || teklifler.length > MUSTERI_TEKLIF_AZAMI
    || (faturalar?.length ?? 0) > MUSTERI_FATURA_AZAMI;
  const harita = faturaHaritasi(faturalar);
  return {
    musteri: listeSatiri(m, hizmetler, odemeler, bugun, harita, gerekliMi),
    hizmetler: hizmetler.slice(0, MUSTERI_HIZMET_AZAMI).map((h) => hizmetSatiri(h, bugun)),
    odemeler: [...odemeler].sort(odemeSirasi).slice(0, MUSTERI_ODEME_AZAMI).map((o) => odemeSatiri(o, bugun, harita)),
    odemeToplamAdedi: odemeler.length,
    teklifler: teklifler.slice(0, MUSTERI_TEKLIF_AZAMI).map(teklifSatiri),
    ...(faturalar === null ? {} : { faturalar: faturalar.slice(0, MUSTERI_FATURA_AZAMI).map((f) => faturaSatiri(f, odemeler)) }),
    ...(kirpildi ? { kirpildi: true } : {}),
  };
}
