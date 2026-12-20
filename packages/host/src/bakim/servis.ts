import type { BakimDurumSonucu, BakimSeritSonucu, BakimTaraSonucu, Katalog, KurBilgisi } from '@ofis/contracts';
import { gunFarki, istanbulGunu } from '../finans/tarih.js';
import type { MusteriDepo } from '../musteri/depo.js';
import { MusteriYerelDepo } from '../musteri/yerelDepo.js';
import type { OneriServisi } from '../oneri/servis.js';
import { vadeKontrolZamaniGeldiMi } from '../vade/uretici.js';
import { yillikUcretBekcisi } from './bekci.js';
import { BakimDepo } from './depo.js';
import { bakimYanitiSigdir, GIZLI_SERIT, hizmetAdimlari, seritGorunumu } from './gorunum.js';
import { bakimPlani, type BakimPlanGirdisi } from './plan.js';

export const GIZLI_DURUM: BakimDurumSonucu = {
  gizli: true, sonTaramaGunu: null, kacanGun: 0, enAcilOneriId: null, musteriler: [], hizmetler: [],
};

function grupla<T extends { musteri_id: string }>(satirlar: readonly T[]): Map<string, T[]> {
  const sonuc = new Map<string, T[]>();
  for (const satir of satirlar) {
    const grup = sonuc.get(satir.musteri_id);
    if (grup === undefined) sonuc.set(satir.musteri_id, [satir]);
    else grup.push(satir);
  }
  return sonuc;
}

/** Fiyat önerisinin dış kaynağı: etkin katalogdaki bakım tarifesi (yoksa null) ve döviz kuru (yoksa TL karşılığı yok). */
export interface BakimFiyatKaynagi {
  tarife(): Katalog['bakimTarifesi'];
  kur?: (para: string, gun: string) => KurBilgisi | null;
  kurGuncel?: (kur: KurBilgisi, gun: string) => boolean;
}

export class BakimServisi {
  readonly depo: BakimDepo;
  readonly yerel: MusteriYerelDepo;
  #telafi: { gun: string; adet: number } | null = null;

  constructor(
    private readonly musteri: MusteriDepo,
    private readonly oneri: OneriServisi,
    private readonly yansimaGuncelMi: () => boolean,
    private readonly saat: () => number = Date.now,
    private readonly kaynak: BakimFiyatKaynagi = { tarife: () => null },
  ) {
    this.depo = new BakimDepo(musteri.db, oneri.depo);
    this.yerel = new MusteriYerelDepo(musteri.db);
  }

  kesitSurumu(): number {
    return this.musteri.durum().kesit_surumu ?? 0;
  }

  hazirMi(): boolean {
    const surum = this.musteri.durum().kesit_surumu;
    return this.yansimaGuncelMi() && (surum ?? 0) >= 3;
  }

  /** `zorla`: aynı gün ve nesilde de tarar (yerel bilgi ya da katalog değişti). */
  tara(simdi = this.saat(), zorla = false): BakimTaraSonucu {
    const taramaGunu = istanbulGunu(simdi);
    const bos = { taramaGunu, acilanAdet: 0, kapananAdet: 0 };
    if (!this.hazirMi()) return bos;
    const { nesil } = this.musteri.durum();
    const iz = this.depo.taramaIzi();
    if (!zorla && iz.son_nesil === nesil && iz.son_tarama_gunu === taramaGunu) return bos;
    const kartlar = this.#girdiler(taramaGunu).flatMap((g) => bakimPlani(g));
    const sonuc = this.depo.tara(kartlar, taramaGunu, simdi, nesil);
    const kacmis = iz.son_tarama_gunu === null ? 0 : gunFarki(taramaGunu, iz.son_tarama_gunu) - 1;
    if (kacmis > 0) this.#telafi = { gun: taramaGunu, adet: kacmis };
    if (sonuc.acilanAdet + sonuc.kapananAdet > 0 || iz.son_tarama_gunu !== taramaGunu || iz.son_nesil !== nesil) this.oneri.olay();
    return { taramaGunu, ...sonuc };
  }

  gunlukTik(simdi = this.saat(), acilis = false): void {
    const bugun = istanbulGunu(simdi);
    const iz = this.depo.taramaIzi();
    const kacmis = iz.son_tarama_gunu !== null && gunFarki(bugun, iz.son_tarama_gunu) > 1;
    const nesilDegisti = iz.son_nesil !== this.musteri.durum().nesil;
    if ((iz.son_tarama_gunu !== bugun || nesilDegisti) && ((acilis && kacmis) || vadeKontrolZamaniGeldiMi(simdi))) this.tara(simdi);
  }

  durum(simdi = this.saat()): BakimDurumSonucu {
    const bugun = istanbulGunu(simdi);
    const iz = this.depo.taramaIzi();
    const sonuc: BakimDurumSonucu = {
      gizli: false, sonTaramaGunu: iz.son_tarama_gunu,
      // Yalnız gerçekten yapılmış telafi taraması; bayat yansımada bekleyen tarama "işlendi" sayılmaz.
      kacanGun: this.#telafi?.gun === bugun ? this.#telafi.adet : 0,
      enAcilOneriId: this.depo.enAcilOneriId(), musteriler: [], hizmetler: [],
    };
    const hazir = this.hazirMi();
    for (const g of this.#girdiler(bugun)) {
      const b = yillikUcretBekcisi(g);
      if (hazir) sonuc.musteriler.push({ musteriId: g.musteri.id,
        rozet: b.kapsam === 'icinde' ? b.durum : b.kapsam === 'disinda' ? 'kapsam_disi' : 'ertelendi' });
      sonuc.hizmetler.push(...hizmetAdimlari(g).filter((a) => a.kalemTuru !== 'bakim' || b.kapsam === 'icinde'));
    }
    return bakimYanitiSigdir(sonuc, [sonuc.musteriler, sonuc.hizmetler]);
  }

  girdi(musteriId: string, simdi = this.saat()): BakimPlanGirdisi | null {
    const musteri = this.musteri.musteri(musteriId);
    if (musteri === null || musteri.silindi_at !== null) return null;
    const hizmetler = this.musteri.hizmetler(musteriId);
    const odemeler = this.musteri.odemeler(musteriId);
    const fiyatKararlari = this.depo.fiyatKararlari().filter((f) => hizmetler.some((h) => h.id === f.hizmet_id));
    return { bugun: istanbulGunu(simdi), musteri, hizmetler, odemeler, fiyatKararlari, ...this.#yerelGirdi(musteriId) };
  }

  /** Yansımada döviz cinsinden etkin bakım satırı ya da açık bakım alacağı var mı (kur çekimi gerekli mi). */
  dovizGerekli(): boolean {
    return this.musteri.db.get(`SELECT 1 AS var WHERE EXISTS (SELECT 1 FROM hizmet_yansima WHERE tur = 'bakim' AND aktif = 1
        AND silindi_at IS NULL AND para_birimi <> 'TRY')
      OR EXISTS (SELECT 1 FROM odeme_yansima WHERE tur = 'bakim' AND durum IN ('bekliyor', 'gecikti') AND silindi_at IS NULL
        AND para_birimi <> 'TRY')`) !== undefined;
  }

  /** Tarife, backend, ödeyecek etiketleri ve kur; tarife yoksa backend sorulmaz. */
  #yerelGirdi(musteriId: string, tarife = this.kaynak.tarife(), odeyecekler = this.yerel.odeyecekliHizmetler()):
  Pick<BakimPlanGirdisi, 'tarife' | 'backend' | 'backendKaynagi' | 'odeyecekler' | 'kur' | 'kurGuncel'> {
    const b = tarife === null ? null : this.yerel.backendBul(musteriId);
    return {
      tarife, odeyecekler, ...(b === null ? {} : { backend: b.backend, backendKaynagi: b.kaynak }),
      ...(this.kaynak.kur === undefined ? {} : { kur: this.kaynak.kur }),
      ...(this.kaynak.kurGuncel === undefined ? {} : { kurGuncel: this.kaynak.kurGuncel }),
    };
  }

  serit(musteriId: string): BakimSeritSonucu {
    const g = this.girdi(musteriId);
    return g === null ? { ...GIZLI_SERIT, gizli: false } : seritGorunumu(g, yillikUcretBekcisi(g));
  }

  #girdiler(bugun: string): BakimPlanGirdisi[] {
    const hizmetler = grupla(this.musteri.hizmetler());
    const odemeler = grupla(this.musteri.odemeler());
    const hizmeteGore = new Map<string, BakimPlanGirdisi['fiyatKararlari'][number][]>();
    for (const f of this.depo.fiyatKararlari()) {
      const liste = hizmeteGore.get(f.hizmet_id);
      if (liste === undefined) hizmeteGore.set(f.hizmet_id, [f]);
      else liste.push(f);
    }
    const tarife = this.kaynak.tarife();
    const odeyecekler = this.yerel.odeyecekliHizmetler();
    return this.musteri.musteriler().filter((m) => m.silindi_at === null).map((m) => {
      const h = hizmetler.get(m.id) ?? [];
      return { bugun, musteri: m, hizmetler: h, odemeler: odemeler.get(m.id) ?? [],
        fiyatKararlari: h.flatMap((s) => hizmeteGore.get(s.id) ?? []), ...this.#yerelGirdi(m.id, tarife, odeyecekler) };
    });
  }
}
