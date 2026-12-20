// Fiyat kartları onayda kararlarını, teklif makbuzu geldiğinde teklif bağlarını yazar.
import { OneriVerisiSemasi, TAKSIT_KARTI_ACIK, type OneriGirdisi } from '@ofis/contracts';
import { istanbulGunu } from '../finans/tarih.js';
import type { FiyatServisi } from '../fiyat/servis.js';
import { SiteFiyatDepo } from '../fiyat/siteDepo.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { MusteriDepo } from '../musteri/depo.js';
import type { OneriSatiri } from '../oneri/depo.js';
import type { HazirIstek } from '../oneri/istekler.js';
import { TeklifTaslakMakbuzuSemasi } from '../showcase/teklifYazmaSemasi.js';
import { bakimTamamMi, type BakimKaynagi } from './bakimDurumu.js';
import { anaTeklifHazirMi, fiyatKartiOnizle, type FiyatKartiVerisi, type FiyatKartOnizlemesi } from './onizleme.js';

type Bag = { hedef: string; ozet: string };

export class FiyatKartYazimi {
  constructor(
    readonly fiyat: FiyatServisi,
    private readonly musteri: Pick<MusteriDepo, 'db' | 'durum' | 'musteri' | 'teklif'>,
    private readonly saat: () => number = Date.now,
    private readonly bakim: BakimKaynagi = () => null,
    private readonly taksitAcik: boolean = TAKSIT_KARTI_ACIK,
  ) {}

  hazirMi(kesit: 5 | 6 = 5): boolean {
    return kesit === 6 ? anaTeklifHazirMi(this.fiyat, this.musteri) : this.fiyat.hazirMi();
  }

  onizle(s: OneriSatiri, v: FiyatKartiVerisi, girdi: OneriGirdisi | undefined, bagAl: () => Bag): FiyatKartOnizlemesi {
    const simdi = this.saat();
    return fiyatKartiOnizle({
      fiyat: this.fiyat, musteri: this.musteri, bugun: istanbulGunu(simdi),
      bakimTamam: (musteriId) => bakimTamamMi(this.bakim, musteriId, simdi), taksitAcik: this.taksitAcik,
    }, s, v, girdi, bagAl);
  }

  /** Onay işleminin içinde çağrılır; koşul kalktıysa `onizleme_bayat` atar (işlem geri alınır). */
  onayAninda(s: OneriSatiri, istek: HazirIstek, girdi: OneriGirdisi | undefined): void {
    const simdi = this.saat();
    const db = this.fiyat.depo.db;
    if (istek.tur === 'ana_teklif') {
      const musteriId = istek.govde.customer_id;
      const tutar = istek.govde.total_minor;
      if (girdi?.eylem !== 'showcase_ana_teklif'
        || !new SiteFiyatDepo(db).anaTeklifiOnayla(istek.kararRef, { musteriId, tutar, faturali: girdi.faturali }, simdi)) {
        throw new IpcHatasi('onizleme_bayat', 'Site fiyat kararı değişti');
      }
      // Müşterisiz kart seçilen müşteriye ancak teklif yazılınca bağlanır (`makbuz`, eşitleme): kesin ret seçimi kilitlemez.
      if (s.musteri_id !== null && s.musteri_id !== musteriId) throw new IpcHatasi('onizleme_bayat', 'Site fiyat kartı değişti');
      return;
    }
    if (istek.tur === 'ek_is_teklifi') {
      const etiket = girdi?.eylem === 'showcase_ek_is_teklifi' ? girdi.etiket : null;
      const faturali = girdi?.eylem === 'showcase_ek_is_teklifi' && girdi.faturali === true ? 1 : 0;
      // Önceki deneme kesin retle döndüyse karar `onaylandi` kalmış olabilir; teklif bağı yoksa yeniden onaylanır.
      const degisen = db.run(`UPDATE fiyat_karari SET durum = 'onaylandi', onaylanan_kurus = ?, duzeltme_etiketi = ?, faturali = ?,
        karar_at = ? WHERE ref = ? AND (durum = 'oneri' OR (durum = 'onaylandi' AND teklif_id IS NULL))`,
      istek.govde.total_minor, etiket, faturali, simdi, istek.kararRef).changes;
      if (degisen !== 1) throw new IpcHatasi('onizleme_bayat', 'Fiyat kararı değişti');
      return;
    }
    if (istek.tur === 'katalog' || istek.tur === 'site_fiyat') {
      if (istek.tur === 'site_fiyat') {
        const { ref, tutar, faturali } = istek.govde;
        if (!new SiteFiyatDepo(db).onayla(ref, { tutar, faturali }, simdi)) throw new IpcHatasi('onizleme_bayat', 'Site fiyat kararı değişti');
      } else {
        const o = this.fiyat.depo.oneri();
        if (o === null || o.surum !== istek.govde.surum || o.ozet !== istek.govde.ozet || !this.fiyat.depo.onayla(o.surum, simdi)) {
          throw new IpcHatasi('onizleme_bayat', 'Katalog önerisi değişti');
        }
      }
      db.run(`UPDATE musteri_oneri SET durum = 'uygulandi', bekleyen_makbuz = 0, guncelleme_at = ?, karar_at = ? WHERE id = ?`,
        simdi, simdi, s.id);
    }
  }

  /** Başarılı P1 makbuzu: karar teklife bağlanır. */
  makbuz(istek: HazirIstek, veri: unknown): void {
    if (istek.tur !== 'ek_is_teklifi' && istek.tur !== 'ana_teklif') return;
    const m = TeklifTaslakMakbuzuSemasi.safeParse(veri);
    // Makbuz okunamazsa bağ eşitleme sonrası `pricing_ref` ile kurulur.
    if (!m.success) return;
    if (istek.tur === 'ana_teklif') {
      new SiteFiyatDepo(this.fiyat.depo.db).teklifBagla(istek.kararRef, { teklifId: m.data.result.proposal.id, musteriId: istek.govde.customer_id });
    } else this.fiyat.depo.teklifYazildi(istek.kararRef, m.data.result.proposal.id);
  }

  /** Kart reddedildi (işlem içinde): karar ya da katalog önerisi kapanır. */
  reddedildi(s: OneriSatiri): void {
    const v = OneriVerisiSemasi.safeParse(JSON.parse(s.veri_json));
    if (!v.success) return;
    if (v.data.tur === 'ek_is_fiyati') {
      this.fiyat.depo.db.run(`UPDATE fiyat_karari SET durum = 'reddedildi', karar_at = ?
        WHERE ref = ? AND (durum = 'oneri' OR (durum = 'onaylandi' AND teklif_id IS NULL))`, this.saat(), v.data.kararRef);
    }
    if (v.data.tur === 'katalog_guncelleme') this.fiyat.depo.reddet(v.data.surum);
    if (v.data.tur === 'site_fiyati') new SiteFiyatDepo(this.fiyat.depo.db).reddet(v.data.kararRef, this.saat());
  }
}
