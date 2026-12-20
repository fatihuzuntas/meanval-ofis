// Eksikler düzeltme kartı (`musteri.eksikKartAc`): müşteri başına tek `kayit_duzeltme` kartı. Ön kontroller
// önizlemeyle aynı planlayıcıdan gelir (`kayitPlaniKur`, `kart` kipi); aynı hedefte bekleyen kart önce geçersizlenir.
// Showcase'e yazım onay kutusundan gider (önizle → onay → changeset). Ad ve tutar olay yüküne girmez.
import {
  KayitDuzeltmeVerisiSemasi, type EksikKartMusteri, type MusteriEksikKartAcParams, type MusteriEksikKartAcSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { ACIK_DURUMLAR, type OneriSatiri } from '../oneri/depo.js';
import type { OneriServisi } from '../oneri/servis.js';
import { kayitPlaniKur } from './onizleme.js';

export const EKSIK_ONEKI = 'eksik:';
const ACIK = ACIK_DURUMLAR.map((d) => `'${d}'`).join(', ');

/** Kart hedefi: mevcut müşteride `m:<musteriId>`, yeni müşteride `y:<slug>`. */
export const eksikHedefi = (m: EksikKartMusteri): string => (m.mod === 'mevcut' ? `m:${m.musteriId.toLowerCase()}` : `y:${m.slug}`);
export const eksikAnahtari = (m: EksikKartMusteri, simdi: number): string => `${EKSIK_ONEKI}${eksikHedefi(m)}:${simdi.toString(36)}`;

/** Açık (`acik`, `onay_bekliyor`, `uygulaniyor`) eksik kartları: müşteri kimliği → en yeni kart kimliği. */
export function acikEksikKartlari(db: Db): Map<string, number> {
  const satirlar = db.all<{ id: number; musteri_id: string }>(
    `SELECT id, musteri_id FROM musteri_oneri WHERE tur = 'kayit_duzeltme' AND durum IN (${ACIK})
      AND musteri_id IS NOT NULL AND substr(dedupe_key, 1, ?) = ? ORDER BY id`, EKSIK_ONEKI.length, EKSIK_ONEKI,
  );
  return new Map(satirlar.map((s) => [s.musteri_id, s.id]));
}

export class EksikKartServisi {
  constructor(
    private readonly db: Db,
    private readonly oneri: Pick<OneriServisi, 'depo' | 'olay'>,
    private readonly saat: () => number = Date.now,
  ) {}

  kartAc(p: MusteriEksikKartAcParams): MusteriEksikKartAcSonucu {
    const veri = KayitDuzeltmeVerisiSemasi.parse({ tur: 'kayit_duzeltme', eylem: 'showcase_kayit_duzeltme', ...p });
    const onek = `${EKSIK_ONEKI}${eksikHedefi(p.musteri)}:`;
    const id = this.db.tx(() => {
      const plan = kayitPlaniKur(this.db, veri, 'kart');
      const simdi = this.saat();
      const eskiler = this.db.all<OneriSatiri>(
        `SELECT * FROM musteri_oneri WHERE tur = 'kayit_duzeltme' AND durum IN (${ACIK}) AND substr(dedupe_key, 1, ?) = ?`,
        onek.length, onek,
      );
      for (const s of eskiler) {
        // Uçuştaki yazım bitmeden aynı müşteriye ikinci changeset açılmaz.
        if (s.durum === 'uygulaniyor' || s.bekleyen_makbuz === 1) throw new IpcHatasi('makbuz_bekliyor', 'Önceki kartın makbuzu bekleniyor');
        this.oneri.depo.gecersizYap(s, simdi);
      }
      const mevcut = this.oneri.depo.anahtarlar(onek);
      let an = simdi;
      while (mevcut.has(eksikAnahtari(p.musteri, an))) an++;
      const dedupeKey = eksikAnahtari(p.musteri, an);
      const ad = p.musteri.mod === 'yeni' ? p.musteri.ad
        : this.db.get<{ ad: string }>('SELECT ad FROM musteri_yansima WHERE id = ?', plan.musteriId ?? '')?.ad ?? null;
      this.oneri.depo.ekle({
        dedupeKey, musteriId: plan.musteriId, hizmetId: null, varlik: ad === null ? null : ad.slice(0, 300), veri,
        kanitOzeti: `Eksik kayıt düzeltmesi: ${p.guncellemeler.length} güncelleme, ${p.yeniHizmetler.length} yeni hizmet`
          + (p.musteri.mod === 'yeni' ? ', yeni müşteri' : ''),
      }, simdi);
      const yeni = this.db.get<{ id: number }>('SELECT id FROM musteri_oneri WHERE dedupe_key = ?', dedupeKey);
      if (yeni === undefined) throw new Error('Eksik kartı yazılamadı');
      return yeni.id;
    });
    this.oneri.olay();
    return { oneriId: id };
  }
}
