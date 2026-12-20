// Saf finans dökümü: yansımadaki tüm açık alacaklar, etkin hizmet bitişleri ve tahsilatlar (30 gün sınırı yok).
// Toplamlar satır sınırından önce tüm açık alacaklardan hesaplanır; para birimleri ayrı, kuruş tamsayı.
import {
  FINANS_DOKUMU_ALACAK_AZAMI, FINANS_DOKUMU_TAHSILAT_AZAMI, MUSTERI_HIZMET_AZAMI, type FinansDokumuHizmetSatiri,
  type FinansDokumuOdemeSatiri, type MusteriFinansDokumuSonucu,
} from '@ofis/contracts';
import { bosParaToplami } from '../finans/hesap.js';
import type { HizmetYansimaSatiri, MusteriYansimaSatiri, OdemeYansimaSatiri } from './depo.js';
import {
  acikOdeme, alacagaEkle, etkinHizmet, gecikmis, hizmetSatiri, odemeSatiri, type FaturaHaritasi,
} from './gorunum.js';

export type FinansDokumuGovdesi = Omit<MusteriFinansDokumuSonucu, 'gizli' | 'durum' | 'kesitAt' | 'cekildiAt' | 'nesil' | 'sonHata'>;

interface MusteriAlanlari {
  musteriId: string;
  musteriAd: string;
  musteriArsivli: boolean;
}

const kimlikSirasi = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const metinSirasi = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function finansDokumuGovdesi(
  musteriler: readonly MusteriYansimaSatiri[], hizmetler: readonly HizmetYansimaSatiri[],
  odemeler: readonly OdemeYansimaSatiri[], bugun: string, faturalar: FaturaHaritasi = null,
): FinansDokumuGovdesi {
  const harita = new Map(musteriler.map((m) => [m.id, m]));
  const musteriAlanlari = (musteriId: string): MusteriAlanlari => {
    const m = harita.get(musteriId);
    return { musteriId, musteriAd: m?.ad ?? '', musteriArsivli: m !== undefined && m.arsiv_at !== null };
  };

  const acik = odemeler.filter(acikOdeme).sort((a, b) => {
    const ag = gecikmis(a, bugun);
    if (ag !== gecikmis(b, bugun)) return ag ? -1 : 1;
    return metinSirasi(a.vade, b.vade) || kimlikSirasi(a, b);
  });
  const acikToplam = bosParaToplami();
  const gecikmisToplam = bosParaToplami();
  let gecikmisAdedi = 0;
  for (const o of acik) {
    alacagaEkle(acikToplam, o.tutar_kurus, o.para_birimi);
    if (!gecikmis(o, bugun)) continue;
    alacagaEkle(gecikmisToplam, o.tutar_kurus, o.para_birimi);
    gecikmisAdedi += 1;
  }

  // Tahsilat: ödeme tarihi bilinenler en yeni önce; tarihsizler sonda, vade azalan.
  const odenen = odemeler.filter((o) => o.silindi_at === null && o.durum === 'odendi').sort((a, b) => {
    if ((a.odeme_tarihi === null) !== (b.odeme_tarihi === null)) return a.odeme_tarihi === null ? 1 : -1;
    return metinSirasi(b.odeme_tarihi ?? b.vade, a.odeme_tarihi ?? a.vade) || kimlikSirasi(a, b);
  });
  const etkin = hizmetler.filter(etkinHizmet).sort((a, b) => metinSirasi(a.donem_bitis, b.donem_bitis) || kimlikSirasi(a, b));

  const odemeDokumu = (o: OdemeYansimaSatiri): FinansDokumuOdemeSatiri =>
    ({ ...odemeSatiri(o, bugun, faturalar), ...musteriAlanlari(o.musteri_id) });
  const hizmetDokumu = (h: HizmetYansimaSatiri): FinansDokumuHizmetSatiri =>
    ({ ...hizmetSatiri(h, bugun), ...musteriAlanlari(h.musteri_id) });

  const kirpildi = acik.length > FINANS_DOKUMU_ALACAK_AZAMI || odenen.length > FINANS_DOKUMU_TAHSILAT_AZAMI
    || etkin.length > MUSTERI_HIZMET_AZAMI;
  return {
    alacaklar: acik.slice(0, FINANS_DOKUMU_ALACAK_AZAMI).map(odemeDokumu),
    alacakToplamAdedi: acik.length,
    gecikmisAdedi,
    acikToplam,
    gecikmisToplam,
    yenilemeler: etkin.slice(0, MUSTERI_HIZMET_AZAMI).map(hizmetDokumu),
    yenilemeToplamAdedi: etkin.length,
    tahsilatlar: odenen.slice(0, FINANS_DOKUMU_TAHSILAT_AZAMI).map(odemeDokumu),
    tahsilatToplamAdedi: odenen.length,
    ...(kirpildi ? { kirpildi: true } : {}),
  };
}
