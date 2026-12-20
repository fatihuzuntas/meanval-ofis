// Yeni site işi (`siteIsi.kartAc`): müşteri (isteğe bağlı), iş adı, backend ve isteğe bağlı kalemler → etkin
// katalogdaki bantla öneri → yerel `site_fiyat_karari` (`oneri`) → `site_fiyati` kartı. Showcase'e yazım yok; kart
// onayı yalnız yerel kararı kapatır (kesit v5 gerekmez). Model çağrısı yok; ad ve tutar olay yüküne girmez.
import { SiteFiyatVerisiSemasi, type SiteIsiKartAcParams, type SiteIsiKartAcSonucu } from '@ofis/contracts';
import type { FiyatServisi } from '../fiyat/servis.js';
import { SiteFiyatDepo } from '../fiyat/siteDepo.js';
import { siteFiyatHesapla } from '../fiyat/siteMotor.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { MusteriDepo } from '../musteri/depo.js';
import type { OneriServisi } from '../oneri/servis.js';

export const siteAnahtari = (ref: string): string => `site:${ref}`;

export class SiteIsiServisi {
  readonly depo: SiteFiyatDepo;

  constructor(
    private readonly musteri: Pick<MusteriDepo, 'db' | 'musteri'>,
    private readonly fiyat: Pick<FiyatServisi, 'depo'>,
    private readonly oneri: OneriServisi,
    private readonly saat: () => number = Date.now,
  ) {
    this.depo = new SiteFiyatDepo(musteri.db);
  }

  kartAc(p: SiteIsiKartAcParams): SiteIsiKartAcSonucu {
    let musteriAdi: string | null = null;
    if (p.musteriId !== null) {
      const m = this.musteri.musteri(p.musteriId);
      if (m === null || m.silindi_at !== null) throw new IpcHatasi('musteri_yok', 'Müşteri yansımada yok');
      if (m.arsiv_at !== null) throw new IpcHatasi('girdi_gecersiz', 'Müşteri arşivde');
      musteriAdi = m.ad;
    }
    const etkin = this.fiyat.depo.etkin();
    const hesap = siteFiyatHesapla({ backend: p.backend, kalemler: p.kalemler }, etkin?.katalog ?? null);
    if (hesap === null) return { tur: 'kalibrasyon_gerekli' };
    const simdi = this.saat();
    const id = this.depo.db.tx(() => {
      const karar = this.depo.ac({ musteriId: p.musteriId, etiket: p.etiket, backend: p.backend, kalemler: p.kalemler, sonuc: hesap }, simdi);
      const veri = SiteFiyatVerisiSemasi.parse({
        tur: 'site_fiyati', eylem: 'site_fiyat_onayi', kararRef: karar.ref, etiket: p.etiket, backend: p.backend, ...hesap,
      });
      const dedupeKey = siteAnahtari(karar.ref);
      this.oneri.depo.ekle({
        // Kartta müşteri ve iş adı görünür; ikisi de yalnız yerel kart tablosunda kalır.
        dedupeKey, musteriId: p.musteriId, hizmetId: null,
        varlik: (musteriAdi === null ? p.etiket : `${musteriAdi} · ${p.etiket}`).slice(0, 300), veri,
        kanitOzeti: `Yeni site işi (${p.backend === 'var' ? 'panelli' : 'panelsiz'}), ${p.kalemler.length} kalem, kaynak ${p.kaynak}`,
      }, simdi);
      const yeni = this.oneri.depo.db.get<{ id: number }>('SELECT id FROM musteri_oneri WHERE dedupe_key = ?', dedupeKey);
      if (yeni === undefined) throw new Error('Site fiyat kartı yazılamadı');
      this.depo.oneriBagla(karar.ref, yeni.id);
      return yeni.id;
    });
    this.oneri.olay();
    return { tur: 'kart', oneriId: id };
  }
}
