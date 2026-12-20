// Aynı hedef ve türde açık kart yenilenir. Kart açılış anlığını taşır ve onayla yazılır.
import {
  OdemeOdendiVerisiSemasi, OdemeSilmeVerisiSemasi, ProjeTaksidiVerisiSemasi, TeklifDuzeltmeVerisiSemasi,
  type MusteriEksikIslemAcParams, type MusteriEksikIslemAcSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { ACIK_DURUMLAR, type OneriSatiri } from '../oneri/depo.js';
import type { OneriServisi } from '../oneri/servis.js';
import { acilisliVeri, islemPlaniKur, type IslemPlani, type IslemVerisi } from './islemOnizleme.js';

export const EKSIK_ISLEM_ONEKI = 'eksik-islem:';
const ACIK = ACIK_DURUMLAR.map((d) => `'${d}'`).join(', ');

/** Kart hedefi: alacakta `o:<odemeId>`, teklifte `t:<teklifId>`. */
export const islemHedefi = (v: IslemVerisi): string =>
  ('odemeId' in v ? `o:${v.odemeId.toLowerCase()}` : `t:${v.teklifId.toLowerCase()}`);
const islemAnahtari = (hedef: string, simdi: number): string => `${EKSIK_ISLEM_ONEKI}${hedef}:${simdi.toString(36)}`;

function veriKur(p: MusteriEksikIslemAcParams): IslemVerisi {
  switch (p.tur) {
    case 'odeme_silme': return OdemeSilmeVerisiSemasi.parse({ ...p, eylem: 'showcase_odeme_silme' });
    case 'teklif_duzeltme': return TeklifDuzeltmeVerisiSemasi.parse({ ...p, eylem: 'showcase_teklif_duzeltme' });
    case 'proje_taksidi': return ProjeTaksidiVerisiSemasi.parse({ ...p, eylem: 'showcase_proje_taksidi' });
    case 'odeme_odendi': return OdemeOdendiVerisiSemasi.parse({ ...p, eylem: 'showcase_odeme_odendi' });
  }
}

function kanitOzeti(plan: IslemPlani): string {
  switch (plan.tur) {
    case 'odeme_sil': return 'Eksik: açık alacak silme';
    case 'teklif_guncelle': return `Eksik: teklif düzeltmesi (${Object.keys(plan.govde.set).length} alan)`;
    case 'proje_taksit': return `Eksik: proje taksit planı (${plan.govde.installments.length} taksit)`;
    case 'proje_odendi': return 'Eksik: alacağı ödendi işaretleme';
  }
}

export class EksikIslemServisi {
  constructor(
    private readonly db: Db,
    private readonly oneri: Pick<OneriServisi, 'depo' | 'olay'>,
    private readonly saat: () => number = Date.now,
  ) {}

  islemAc(p: MusteriEksikIslemAcParams): MusteriEksikIslemAcSonucu {
    const veri = veriKur(p);
    const hedef = islemHedefi(veri);
    const onek = `${EKSIK_ISLEM_ONEKI}${hedef}:`;
    const id = this.db.tx(() => {
      const simdi = this.saat();
      const plan = islemPlaniKur(this.db, veri, 'kart', simdi);
      const eskiler = this.db.all<OneriSatiri>(
        `SELECT * FROM musteri_oneri WHERE tur = ? AND durum IN (${ACIK}) AND substr(dedupe_key, 1, ?) = ?`,
        veri.tur, onek.length, onek,
      );
      for (const s of eskiler) {
        // Uçuştaki yazım bitmeden aynı hedefe ikinci istek açılmaz.
        if (s.durum === 'uygulaniyor' || s.bekleyen_makbuz === 1) throw new IpcHatasi('makbuz_bekliyor', 'Önceki kartın makbuzu bekleniyor');
        this.oneri.depo.gecersizYap(s, simdi);
      }
      const mevcut = this.oneri.depo.anahtarlar(onek);
      let an = simdi;
      while (mevcut.has(islemAnahtari(hedef, an))) an++;
      const dedupeKey = islemAnahtari(hedef, an);
      const ad = this.db.get<{ ad: string }>('SELECT ad FROM musteri_yansima WHERE id = ?', plan.musteriId)?.ad ?? null;
      this.oneri.depo.ekle({
        dedupeKey, musteriId: plan.musteriId, hizmetId: plan.hizmetId, varlik: ad === null ? null : ad.slice(0, 300), veri: acilisliVeri(veri, plan),
        kanitOzeti: kanitOzeti(plan),
      }, simdi);
      const yeni = this.db.get<{ id: number }>('SELECT id FROM musteri_oneri WHERE dedupe_key = ?', dedupeKey);
      if (yeni === undefined) throw new Error('Eksik işlem kartı yazılamadı');
      return yeni.id;
    });
    this.oneri.olay();
    return { oneriId: id };
  }
}
