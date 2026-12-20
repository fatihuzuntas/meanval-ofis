import type { MusteriEksiklerSonucu, MusteriYansimaDurumu } from '@ofis/contracts';
import { istanbulGunu } from '../finans/tarih.js';
import { MUSTERI_YANIT_BAYT_BUTCESI, sirayiKirp } from '../musteri/butce.js';
import type { MusteriDepo, YansimaDurumu } from '../musteri/depo.js';
import { MUSTERI_YENILEME_MS } from '../musteri/servis.js';
import { eksikGovdesi } from './hesap.js';

export interface EksikServisSecenekleri {
  depo: MusteriDepo;
  simdi: () => number;
  /** Müşteri kimliği → bekleyen `kayit_duzeltme` kartı (`eksik:` öneki). */
  acikKartlar: () => ReadonlyMap<string, number>;
}

export class EksikServisi {
  constructor(private readonly sec: EksikServisSecenekleri) {}

  eksikler(): MusteriEksiklerSonucu {
    const { depo, simdi, acikKartlar } = this.sec;
    const zaman = simdi();
    const d = depo.durum();
    const musteriler = depo.musteriler();
    const teklifler = musteriler.filter((m) => m.silindi_at === null && m.arsiv_at === null)
      .flatMap((m) => depo.teklifler(m.id));
    return eksikleriSigdir({
      gizli: false, durum: yansimaDurumu(d, zaman), kesitAt: d.kesit_at,
      ...eksikGovdesi(musteriler, depo.hizmetler(), depo.odemeler(), teklifler, istanbulGunu(zaman), acikKartlar()),
    });
  }
}

function yansimaDurumu(d: YansimaDurumu, simdi: number): MusteriYansimaDurumu {
  if (d.cekildi_at === null || d.nesil === 0) return 'erisim_yok';
  return d.son_hata_kodu !== null || simdi - d.cekildi_at > 2 * MUSTERI_YENILEME_MS ? 'eski' : 'guncel';
}

function eksikleriSigdir(s: MusteriEksiklerSonucu): MusteriEksiklerSonucu {
  const butce = MUSTERI_YANIT_BAYT_BUTCESI;
  if (Buffer.byteLength(JSON.stringify(s), 'utf8') <= butce) return s;
  s.kirpildi = true;
  const kalan = sirayiKirp([s.musteriler], [1], Buffer.byteLength(JSON.stringify(s), 'utf8'), butce);
  // Tek müşteri de bütçeyi aşabilir; dolu iç listelerde birer satır bırak.
  const ilk = s.musteriler[0];
  if (ilk !== undefined && kalan > butce) sirayiKirp([ilk.hizmetler, ilk.teklifler], [1, 1], kalan, butce);
  return s;
}
