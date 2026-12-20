import type { BakimIhlalKodu } from '@ofis/contracts';
import { istanbulGunu } from '../finans/tarih.js';
import type { HizmetYansimaSatiri, MusteriYansimaSatiri, OdemeYansimaSatiri } from '../musteri/depo.js';
import { donemSinirlari, mevcutDonem, type Donem } from './donem.js';

export type IhlalKodu = BakimIhlalKodu;
export type BekciMusterisi = Pick<MusteriYansimaSatiri, 'durum' | 'iliski' | 'arsiv_at' | 'silindi_at' | 'ucret_erteleme_bitis'>;
export type BekciHizmeti = Pick<HizmetYansimaSatiri, 'id' | 'tur' | 'aktif' | 'silindi_at' | 'olusturma_at'
  | 'tutar_kurus' | 'kok_tarih' | 'dahil_bitis'>;
export type BekciOdemesi = Pick<OdemeYansimaSatiri, 'id' | 'hizmet_id' | 'tur' | 'durum' | 'silindi_at' | 'tutar_kurus' | 'donem_bitis'>;
export interface BekciGirdisi {
  bugun: string;
  musteri: BekciMusterisi;
  hizmetler: readonly BekciHizmeti[];
  odemeler: readonly BekciOdemesi[];
}
export interface Ihlal { kod: IhlalKodu; donem: Donem | null; odemeId: string | null }
export interface BakimOzeti { hizmetId: string; mevcut: Donem | null; onceki: Donem | null }

export type BekciSonucu =
  | { kapsam: 'disinda'; neden: 'iliski' | 'aktif_degil' }
  | { kapsam: 'ertelendi'; bitisGun: string }
  | { kapsam: 'icinde'; durum: 'tamam' | 'ihlal' | 'kok_eksik'; ihlaller: readonly Ihlal[]; bakim: BakimOzeti | null };

export const etkinHizmet = (h: BekciHizmeti): boolean => h.aktif === 1 && h.silindi_at === null;
export const dahilMi = (h: BekciHizmeti, d: Donem): boolean => h.dahil_bitis !== null && d.bitis <= h.dahil_bitis;
export const acikOdeme = (o: BekciOdemesi): boolean => o.durum === 'bekliyor' || o.durum === 'gecikti';

export function donemAlacaklari<O extends BekciOdemesi>(odemeler: readonly O[], hizmetId: string, bitis: string): O[] {
  return odemeler.filter((o) => o.silindi_at === null && o.hizmet_id === hizmetId && o.tur === 'bakim'
    && o.donem_bitis === bitis && (o.tutar_kurus ?? 0) > 0);
}

export function yillikUcretBekcisi(g: BekciGirdisi): BekciSonucu {
  const m = g.musteri;
  // Kullanıcı kuralı (27 Kas 2026): doğrudan ya da ortak üzerinden her aktif müşteriden yılda bir ücret alınır;
  // iç marka ve ilişkisi bilinmeyen kapsam dışı.
  if (m.iliski !== 'dogrudan' && m.iliski !== 'ortak_uzerinden') return { kapsam: 'disinda', neden: 'iliski' };
  if (m.durum !== 'aktif' || m.arsiv_at !== null || m.silindi_at !== null) return { kapsam: 'disinda', neden: 'aktif_degil' };
  if (m.ucret_erteleme_bitis !== null && g.bugun <= m.ucret_erteleme_bitis) {
    return { kapsam: 'ertelendi', bitisGun: m.ucret_erteleme_bitis };
  }
  const h = g.hizmetler.find((s) => s.tur === 'bakim' && etkinHizmet(s));
  if (h === undefined) {
    return { kapsam: 'icinde', durum: 'ihlal', ihlaller: [{ kod: 'bakim_yok', donem: null, odemeId: null }], bakim: null };
  }
  const ihlaller: Ihlal[] = [];
  if ((h.tutar_kurus ?? 0) <= 0) ihlaller.push({ kod: 'tutar_yok', donem: null, odemeId: null });
  if (h.kok_tarih === null) {
    return { kapsam: 'icinde', durum: 'kok_eksik', ihlaller, bakim: { hizmetId: h.id, mevcut: null, onceki: null } };
  }
  const k = mevcutDonem(h.kok_tarih, g.bugun);
  const mevcut = k > 0 ? donemSinirlari(h.kok_tarih, k) : null;
  const onceki = k >= 2 ? donemSinirlari(h.kok_tarih, k - 1) : null;
  if (mevcut !== null && !dahilMi(h, mevcut) && donemAlacaklari(g.odemeler, h.id, mevcut.bitis).length === 0) {
    ihlaller.push({ kod: 'donem_alacagi_yok', donem: mevcut, odemeId: null });
  }
  if (onceki !== null && !dahilMi(h, onceki) && h.olusturma_at !== null && istanbulGunu(h.olusturma_at) < onceki.bitis) {
    const alacaklar = donemAlacaklari(g.odemeler, h.id, onceki.bitis);
    if (!alacaklar.some((o) => o.durum === 'odendi')) {
      ihlaller.push({ kod: 'donem_tahsil_edilmedi', donem: onceki, odemeId: alacaklar.find(acikOdeme)?.id ?? null });
    }
  }
  return { kapsam: 'icinde', durum: ihlaller.length === 0 ? 'tamam' : 'ihlal', ihlaller, bakim: { hizmetId: h.id, mevcut, onceki } };
}
