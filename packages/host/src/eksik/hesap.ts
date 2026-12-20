import {
  EKSIK_HIZMET_AZAMI, EKSIK_MUSTERI_AZAMI, EKSIK_ODEME_AZAMI, EKSIK_TEKLIF_AZAMI, EksikHizmetDegisikligiSemasi, MusteriDurumuSemasi,
  MusteriIliskisiSemasi, ParaBirimiSemasi, TeklifDurumuSemasi, VadeTutarSemasi, yansitmaOdemeAcar, type EksikAlan, type EksikHizmet,
  type EksikMusteri, type EksikOdeme, type EksikTeklif, type MusteriEksiklerSonucu,
} from '@ofis/contracts';
import type {
  HizmetYansimaSatiri, MusteriYansimaSatiri, OdemeYansimaSatiri, TeklifYansimaSatiri,
} from '../musteri/depo.js';
import { hizmetSatiri } from '../musteri/gorunum.js';

type EksikGovdesi = Pick<MusteriEksiklerSonucu, 'musteriler' | 'sayilar' | 'kirpildi'>;

/** Showcase alan adı satırında küçük harf FQDN ister (birleşik satır denetimi). */
export const tanimlayiciGecerli = (t: string | null): t is string =>
  t !== null && EksikHizmetDegisikligiSemasi.shape.tanimlayici.safeParse(t).success;

/** Hizmet tutarı girilince Showcase'in dolduracağı alacak: bekliyor, bakım dışı, faturasız. */
const tutarlaDolar = (o: OdemeYansimaSatiri): boolean => o.durum === 'bekliyor' && o.tur !== 'bakim' && o.fatura_id === null;

/** Showcase silme kuralları (müşteri revizyonu gerekmez): faturasız, teklif taksidi değil, parçalara bölünmemiş; bakım alacağı yalnız pasif hizmette. */
function acikOdeme(o: OdemeYansimaSatiri, hizmetAktif: boolean, bolunenler: ReadonlySet<string>): EksikOdeme {
  const faturali = o.fatura_id !== null;
  return {
    odemeId: o.id, aciklama: o.aciklama.slice(0, 500), vade: o.vade, durum: o.durum === 'gecikti' ? 'gecikti' : 'bekliyor',
    tutar: VadeTutarSemasi.safeParse({ kurus: o.tutar_kurus, paraBirimi: o.para_birimi }).data ?? null,
    tur: o.tur ?? 'diger', faturali,
    yazilabilir: o.revizyon !== null && !faturali && o.teklif_id === null && !bolunenler.has(o.id)
      && (o.tur !== 'bakim' || !hizmetAktif),
  };
}

function hizmetEksigi(
  h: HizmetYansimaSatiri, odemeler: readonly OdemeYansimaSatiri[], bugun: string, musteriYazilabilir: boolean,
  bolunenler: ReadonlySet<string>,
): EksikHizmet | null {
  let acikOdemeAdedi = 0;
  const tutarsizlar: OdemeYansimaSatiri[] = [];
  for (const o of odemeler) {
    if (o.musteri_id !== h.musteri_id) continue;
    acikOdemeAdedi += 1;
    if (o.tutar_kurus === null) tutarsizlar.push(o);
  }

  const { tur, etiket, saglayici, donemBaslangic, donemBitis, tutar, hesapSahibi, odeyen, yansitma, aktif } = hizmetSatiri(h, bugun);
  const eksikler: EksikAlan[] = [];
  if (aktif) {
    if (hesapSahibi === 'bilinmiyor') eksikler.push('hesap_sahibi');
    if (odeyen === 'bilinmiyor') eksikler.push('odeyen');
    if (yansitma === 'dogrulanacak') eksikler.push('yansitma');
    if (tur !== 'bakim') {
      if (h.tutar_kurus === null && yansitmaOdemeAcar(yansitma)) eksikler.push('tutar');
      if (saglayici === null) eksikler.push('saglayici');
      if (donemBaslangic === null) eksikler.push('donem_baslangic');
      if (tur === 'alan_adi' && !tanimlayiciGecerli(h.tanimlayici)) eksikler.push('tanimlayici');
    }
    // Hizmet tutarı eksikse onu girmek doldurulabilir alacakları da doldurur; yalnız kalanlar salt-okunur.
    const tutarBekliyor = eksikler.includes('tutar');
    if (tutarsizlar.some((o) => !tutarBekliyor || !tutarlaDolar(o))) eksikler.push('odeme_tutar');
  } else if (acikOdemeAdedi > 0) {
    eksikler.push('pasif_acik_odeme');
  }

  if (eksikler.length === 0) return null;
  const acikOdemeler = odemeler.filter((o) => o.musteri_id === h.musteri_id)
    .toSorted((a, b) => a.vade.localeCompare(b.vade) || a.id.localeCompare(b.id))
    .slice(0, EKSIK_ODEME_AZAMI).map((o) => acikOdeme(o, h.aktif === 1, bolunenler));
  return {
    hizmetId: h.id, tur, etiket, tanimlayici: h.tanimlayici, saglayici, donemBaslangic, donemBitis, tutar,
    paraBirimi: ParaBirimiSemasi.catch('TRY').parse(h.para_birimi),
    hesapSahibi, odeyen, yansitma, aktif, eksikler, acikOdemeAdedi, tutarsizOdemeAdedi: tutarsizlar.length, acikOdemeler,
    yazilabilir: musteriYazilabilir && h.revizyon !== null,
  };
}

/** Teklif yazımı müşteri revizyonu istemez; arşivli müşteri zaten listelenmez. */
function teklifEksigi(t: TeklifYansimaSatiri): EksikTeklif | null {
  if (t.durum === 'red') return null;
  const eksikler: EksikAlan[] = [];
  if (t.toplam_kurus === null) eksikler.push('teklif_toplam');
  if (t.gecerlilik === null) eksikler.push('teklif_gecerlilik');
  if (eksikler.length === 0) return null;
  return {
    teklifId: t.id, baslik: t.baslik, durum: TeklifDurumuSemasi.catch('taslak').parse(t.durum),
    toplam: VadeTutarSemasi.safeParse({ kurus: t.toplam_kurus, paraBirimi: t.para_birimi }).data ?? null,
    paraBirimi: ParaBirimiSemasi.catch('TRY').parse(t.para_birimi),
    gecerlilik: t.gecerlilik, eksikler, yazilabilir: t.revizyon !== null,
  };
}

/** Sayaçlar yanıt sınırından önce tüm eksik alanları kapsar. */
export function eksikGovdesi(
  musteriler: readonly MusteriYansimaSatiri[], hizmetler: readonly HizmetYansimaSatiri[],
  odemeler: readonly OdemeYansimaSatiri[], teklifler: readonly TeklifYansimaSatiri[],
  bugun: string, acikKartlar: ReadonlyMap<string, number>,
): EksikGovdesi {
  const hizmetHaritasi = Map.groupBy(hizmetler.filter((h) => h.silindi_at === null), (h) => h.musteri_id);
  const teklifHaritasi = Map.groupBy(teklifler.filter((t) => t.silindi_at === null), (t) => t.musteri_id);
  const odemeHaritasi = Map.groupBy(
    odemeler.filter((o) => o.silindi_at === null && o.hizmet_id !== null && (o.durum === 'bekliyor' || o.durum === 'gecikti')),
    (o) => o.hizmet_id,
  );
  // Parçalara bölünmüş alacaklar (Showcase `payment_has_splits`): parçanın `bolunen_id`'si üst alacağı gösterir.
  const bolunenler = new Set(odemeler.flatMap((o) => (o.silindi_at === null && o.bolunen_id !== null ? [o.bolunen_id] : [])));
  const sonuc: EksikMusteri[] = [];
  const sayilar = { musteri: 0, toplam: 0, yazilabilir: 0, saltOkunur: 0 };
  let kirpildi = false;

  for (const m of musteriler) {
    if (m.silindi_at !== null || m.arsiv_at !== null) continue;
    const yazilabilir = m.revizyon !== null;
    const musteriHizmetleri = hizmetHaritasi.get(m.id) ?? [];
    const eksikHizmetler = musteriHizmetleri
      .map((h) => hizmetEksigi(h, odemeHaritasi.get(h.id) ?? [], bugun, yazilabilir, bolunenler)).filter((h) => h !== null);
    const eksikTeklifler = (teklifHaritasi.get(m.id) ?? []).map(teklifEksigi).filter((t) => t !== null);
    // İlişki yalnız aktif müşteride ya da etkin hizmeti olanda sorulur.
    const iliskiGerekli = m.durum === 'aktif' || musteriHizmetleri.some((h) => h.aktif === 1);
    const eksikler: EksikAlan[] = m.iliski === null && iliskiGerekli ? ['iliski'] : [];
    if (eksikler.length === 0 && eksikHizmetler.length === 0 && eksikTeklifler.length === 0) continue;

    sayilar.musteri += 1;
    sayilar.toplam += eksikler.length;
    if (yazilabilir) sayilar.yazilabilir += eksikler.length;
    for (const h of eksikHizmetler) {
      sayilar.toplam += h.eksikler.length;
      if (h.yazilabilir) sayilar.yazilabilir += h.eksikler.filter((alan) => alan !== 'odeme_tutar' && alan !== 'pasif_acik_odeme').length;
      // Pasif hizmetin açık alacağı silme kartıyla giderilir.
      if (h.eksikler.includes('pasif_acik_odeme') && h.acikOdemeler.some((o) => o.yazilabilir)) sayilar.yazilabilir += 1;
    }
    for (const t of eksikTeklifler) {
      sayilar.toplam += t.eksikler.length;
      if (t.yazilabilir) sayilar.yazilabilir += t.eksikler.length;
    }

    if (sonuc.length === EKSIK_MUSTERI_AZAMI) {
      kirpildi = true;
      continue;
    }
    kirpildi ||= eksikHizmetler.length > EKSIK_HIZMET_AZAMI || eksikTeklifler.length > EKSIK_TEKLIF_AZAMI
      || eksikHizmetler.some((h) => h.acikOdemeAdedi > h.acikOdemeler.length);
    sonuc.push({
      musteriId: m.id, ad: m.ad, iliski: MusteriIliskisiSemasi.nullable().catch(null).parse(m.iliski),
      durum: MusteriDurumuSemasi.nullable().catch(null).parse(m.durum), yazilabilir,
      eksikler, acikKartId: acikKartlar.get(m.id) ?? null,
      hizmetler: eksikHizmetler.slice(0, EKSIK_HIZMET_AZAMI), teklifler: eksikTeklifler.slice(0, EKSIK_TEKLIF_AZAMI),
    });
  }
  sayilar.saltOkunur = sayilar.toplam - sayilar.yazilabilir;
  return { musteriler: sonuc, sayilar, ...(kirpildi ? { kirpildi: true } : {}) };
}
