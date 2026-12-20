// Fatura servisi: güncel v4 yansımadan kuyruk ve fatura kartları. Tarama yalnız yerel veriyi okur (ağ ve model
// çağrısı yok); eşitleme sonrası, gün dönümünde ve yerel ayar/işaret değişince çalışır. Varsayılan `gerekmez`
// iken işaretsiz alacak kart açmaz; geçmiş ödenmişler tek toplu kartta toplanır. Olay yükü yalnız sayıdır.
import type {
  FaturaAyarSonucu, FaturaGerekliParams, FaturaGerekliSonucu, FaturaKartAcSonucu, FaturaKuyrukParams, FaturaKuyrukSonucu,
  FaturaVarsayilani,
} from '@ofis/contracts';
import { istanbulGunu } from '../finans/tarih.js';
import type { MusteriDepo } from '../musteri/depo.js';
import type { KartTaslagi } from '../oneri/depo.js';
import type { OneriServisi } from '../oneri/servis.js';
import { FaturaDepo } from './depo.js';
import { kuyrukGorunumu } from './gorunum.js';
import { elleUygun, faturaAlacaklari, faturaKuyrugu, type FaturaKuyrukGirdisi } from './kuyruk.js';
import { faturaPlani, kesimAnahtari, taslakAnahtari } from './plan.js';
import { topluPlan } from './topluPlan.js';

export class FaturaHatasi extends Error {
  constructor(readonly kod: 'fatura_uygun_degil' | 'yansima_eski', mesaj: string) {
    super(mesaj);
    this.name = 'FaturaHatasi';
  }
}

export interface FaturaTaraSonucu { taramaGunu: string; acilanAdet: number; kapananAdet: number }

export class FaturaServisi {
  readonly depo: FaturaDepo;

  constructor(
    private readonly musteri: MusteriDepo,
    private readonly oneri: OneriServisi,
    private readonly yansimaGuncelMi: () => boolean,
    private readonly saat: () => number = Date.now,
  ) {
    this.depo = new FaturaDepo(musteri.db, oneri.depo);
  }

  /** Güncel yansıma ve kesit ≥ v4 (fatura alanları v4'ten beri gelir). */
  hazirMi(): boolean {
    return this.yansimaGuncelMi() && (this.musteri.durum().kesit_surumu ?? 0) >= 4;
  }

  girdi(simdi = this.saat()): FaturaKuyrukGirdisi {
    return {
      bugun: istanbulGunu(simdi), musteriler: this.musteri.musteriler(), hizmetler: this.musteri.hizmetler(),
      odemeler: this.musteri.odemeler(), faturalar: this.musteri.faturalar(),
      varsayilan: this.depo.varsayilan(), gerekliOdemeler: this.depo.gerekliIsaretler(),
    };
  }

  /** Güncel kart planı; kart başlangıç günü ilk çağrıda bugün olarak yazılır. */
  plan(simdi = this.saat()): KartTaslagi[] {
    const g = this.girdi(simdi);
    // Makbuz bekleyen toplu kartın alacakları yeni karta alınmaz; kart sonuçlanınca kalanlar (ret) yeniden aday olur.
    const ucusta = this.depo.topluUcustakiler();
    const toplu = topluPlan(faturaAlacaklari(g).filter((a) => !ucusta.has(a.odeme.id)));
    return [...faturaPlani(g, this.depo.baslangicGunu(g.bugun), this.depo.elleOdemeler()), ...(toplu === null ? [] : [toplu])];
  }

  tara(simdi = this.saat()): FaturaTaraSonucu {
    const taramaGunu = istanbulGunu(simdi);
    if (!this.hazirMi()) {
      // Güncel ama v4 olmayan kesit: fatura kartlarının dayanağı kalmadı. Bayat yansımada kartlara dokunulmaz.
      const kapananAdet = this.yansimaGuncelMi() ? this.depo.bekleyenleriKapat(simdi) : 0;
      if (kapananAdet > 0) this.oneri.olay();
      return { taramaGunu, acilanAdet: 0, kapananAdet };
    }
    const { nesil } = this.musteri.durum();
    this.depo.elleTuket();
    const sonuc = this.depo.tara(this.plan(simdi), taramaGunu, simdi, nesil);
    if (sonuc.acilanAdet + sonuc.kapananAdet > 0) this.oneri.olay();
    return { taramaGunu, ...sonuc };
  }

  /** Gün dönümünde (30 gün penceresi kayar) ya da yeni nesilde tarar; aksi halde iş yok. */
  gunlukTik(simdi = this.saat()): void {
    const iz = this.depo.taramaIzi();
    if (iz.son_tarama_gunu !== istanbulGunu(simdi) || iz.son_nesil !== this.musteri.durum().nesil) this.tara(simdi);
  }

  kuyruk(p: FaturaKuyrukParams, simdi = this.saat()): FaturaKuyrukSonucu {
    const d = this.musteri.durum();
    const hazir = this.hazirMi();
    const sonuc = kuyrukGorunumu(hazir ? faturaKuyrugu(this.girdi(simdi)) : [], p, { hazir, kesitAt: d.kesit_at, cekildiAt: d.cekildi_at });
    return { ...sonuc, varsayilan: this.depo.varsayilan() };
  }

  ayar(): FaturaAyarSonucu {
    return { gizli: false, varsayilan: this.depo.varsayilan() };
  }

  /** Toplu muafiyet kalemi hâlâ uygun mu: belgesiz, işaretsiz, varsayılanla muaf ve ödenmiş. */
  topluUygun(odemeId: string, simdi = this.saat()): boolean {
    const a = faturaAlacaklari(this.girdi(simdi)).find((x) => x.odeme.id === odemeId);
    return a !== undefined && a.varsayilanMuaf && a.odeme.durum === 'odendi';
  }

  /** Varsayılan değişince kartlar hemen yeniden kurulur (gün ve nesil koruması atlanır). */
  ayarKaydet(varsayilan: FaturaVarsayilani, simdi = this.saat()): FaturaAyarSonucu {
    this.depo.varsayilanYaz(varsayilan, simdi);
    this.tara(simdi);
    return this.ayar();
  }

  /** Alacağın yerel işareti; null: varsayılana döner. Yansımada olmayan alacak `fatura_uygun_degil`. */
  gerekli(p: FaturaGerekliParams, simdi = this.saat()): FaturaGerekliSonucu {
    if (!this.musteri.odemeler().some((o) => o.id === p.odemeId && o.silindi_at === null)) {
      throw new FaturaHatasi('fatura_uygun_degil', 'Alacak yansımada yok');
    }
    this.depo.gerekliYaz(p.odemeId, p.gerekli, simdi);
    // Etkin karar "gerekmez" olduysa elle açılış kaydı da düşer (bekleyen taslak kartı taramada kapanır).
    if (faturaAlacaklari(this.girdi(simdi)).find((a) => a.odeme.id === p.odemeId)?.varsayilanMuaf === true) this.depo.elleSil(p.odemeId);
    this.tara(simdi);
    return { odemeId: p.odemeId, gerekli: p.gerekli };
  }

  /**
   * Kuyruktan elle fatura kartı: tarih ve ilişki koşulu aranmaz; uygun değilse kayıt bırakılmaz. Taslak faturaya
   * bağlı alacakta o faturanın kesim kartı döner (aynı müşterinin benzer taslakları karışmasın).
   */
  kartAc(odemeId: string, simdi = this.saat()): FaturaKartAcSonucu {
    if (!this.hazirMi()) throw new FaturaHatasi('yansima_eski', 'Fatura için güncel Showcase v4 kesiti gerekli');
    let a = faturaAlacaklari(this.girdi(simdi)).find((s) => s.odeme.id === odemeId);
    // Varsayılanla muaf alacakta kart açmak "fatura gerekli" demektir; açılamazsa işaret geri alınır.
    let oncekiIsaret: boolean | null | undefined;
    if (a?.varsayilanMuaf === true) {
      oncekiIsaret = this.depo.gerekliYaz(odemeId, true, simdi);
      a = faturaAlacaklari(this.girdi(simdi)).find((s) => s.odeme.id === odemeId);
    }
    const geriAl = (): void => { if (oncekiIsaret !== undefined) this.depo.gerekliYaz(odemeId, oncekiIsaret, simdi); };
    if (a?.fatura?.durum === 'taslak') {
      const kesim = this.depo.oneriId(kesimAnahtari(a.fatura.id));
      if (kesim === null) throw new FaturaHatasi('fatura_uygun_degil', 'Bu alacak için fatura kartı açılamaz');
      return { oneriId: kesim };
    }
    if (a === undefined || !elleUygun(a)) {
      geriAl();
      throw new FaturaHatasi('fatura_uygun_degil', 'Bu alacak için fatura kartı açılamaz');
    }
    this.depo.elleEkle(odemeId, simdi);
    const sonuc = this.tara(simdi);
    const id = this.depo.oneriId(taslakAnahtari(odemeId));
    if (id === null) {
      this.depo.elleSil(odemeId);
      geriAl();
      throw new FaturaHatasi('fatura_uygun_degil', 'Bu alacak için fatura kartı açılamaz');
    }
    if (sonuc.acilanAdet + sonuc.kapananAdet === 0) this.oneri.olay();
    return { oneriId: id };
  }
}
