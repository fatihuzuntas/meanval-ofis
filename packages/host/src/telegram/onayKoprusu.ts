// Bekleyen masaüstü onay kartlarını PIN oturumu açıkken telefona jetonlu Onayla/Reddet düğmeleriyle
// düşürür ve düğme kararını masaüstüyle aynı servis yolundan uygular (K3). Mesaj yalnız oturum açık ve
// kayıt modu kapalıyken gider; karar anında oturum yeniden denetlenir, jeton eylemden ÖNCE tüketilir.
// Telegram'dan açılan görevlerin bitişi oturumdan bağımsız, kalıcı kuyrukla bildirilir (D4, gorevBildirimleri.ts).
import type { CoolifyYazmaKarti, KayitliOlay, UzaktanIstek } from '@ofis/contracts';
import type { CalistirServisi } from '../calistir/servis.js';
import type { Db } from '../db.js';
import type { KalkanServisi } from '../kalkan/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import type { GmRouter } from '../orkestrasyon/router.js';
import { onayListesi } from '../orkestrasyon/uzlastirma.js';
import { GorevBitisBildirimleri } from './gorevBildirimleri.js';
import type { TelegramCallbackQuery, TelegramInlineKeyboardMarkup } from './istemci.js';
import type { OnayJetonDeposu, OnayJetonKaydi, OnayKartTuru } from './onayJetonu.js';
import {
  coolifyKarti, coolifySonucMetni, kalkanKarti, planKarti, uzaktanKarti, type Kart,
} from './onayKartlari.js';
import { uzaktanIstekKarar } from './uzaktanIstekler.js';
import { temizMetin, type OturumKapisi, type YetkiliKartlar } from './yetkili.js';

export interface TelegramGonderici {
  /** Mesajı izinli sohbete yollar; message_id döner. */
  gonder(metin: string, dugmeler?: TelegramInlineKeyboardMarkup): Promise<number | null>;
  dugmeKaldir(messageId: number): Promise<void>;
  /** Doğrulanmış bot–sohbet kimliği: kalıcı görev bildirimi yalnız aynı alıcıya gider. */
  readonly hedef?: string;
}

/** Coolify yazma kartları (ortamlar/coolify/yazma.ts CoolifyYazmaServisi). */
export interface CoolifyKartlari {
  kart(kartId: string): CoolifyYazmaKarti | null;
  acikKartlar(): CoolifyYazmaKarti[];
  karar(kartId: string, onay: boolean): Promise<CoolifyYazmaKarti>;
}

export interface KopruServisleri {
  oturum: OturumKapisi;
  gm: Pick<GmRouter, 'onayla'>;
  calistir: Pick<CalistirServisi, 'uzaktanHazirlik' | 'baslat' | 'uzaktanIstekler'>;
  kalkan: Pick<KalkanServisi, 'onayCoz'>;
  coolify?: CoolifyKartlari;
}

export interface OnayKoprusuKurulumu {
  db: Db;
  yazici: Pick<OlayYazici, 'abone' | 'sonOlayId'>;
  jetonlar: OnayJetonDeposu;
  bag: () => KopruServisleri | null;
  kayitModuAcik: () => boolean;
  log: (s: string) => void;
}

/** Girişte/durumda tür başına gönderilen en çok kart; fazlası için masaüstü notu. */
const TUR_BASINA = 20;
const KAPALI_KODLARI = new Set(['onay_kapali', 'uzaktan_istek_yok', 'gorev_yok', 'devam_edilemez', 'kart_yok', 'kart_kapali']);
const UZAKTAN_YANITI: Record<string, string> = {
  baslatildi: 'Başlatıldı', reddedildi: 'Reddedildi', zaten_calisiyor: 'Zaten çalışıyor',
  kurulum_gerekli: 'Kurulum gerekli; masaüstünde tamamla', yerelde_degil: 'Proje yerelde değil',
};

function alan(o: KayitliOlay, ad: string): string | undefined {
  const d = (o as Readonly<Record<string, unknown>>)[ad];
  return typeof d === 'string' && d !== '' ? d : undefined;
}

function hataKodu(h: unknown): string | null {
  const kod = typeof h === 'object' && h !== null ? (h as { kod?: unknown }).kod : undefined;
  return typeof kod === 'string' ? kod : null;
}

export class OnayKoprusu implements YetkiliKartlar {
  readonly #k: OnayKoprusuKurulumu;
  #gonderici: TelegramGonderici | null = null;
  /** `tur:hedefId` → gönderilen mesaj kimliği (null: düğmesi yok/bilinmiyor). Aynı kart iki kez gitmez. */
  readonly #gonderilen = new Map<string, number | null>();
  /** Telegram'dan açılan görevlerin kalıcı bitiş bildirimleri. */
  readonly #bitisler: GorevBitisBildirimleri;
  #abonelik: (() => void) | null = null;
  #kuyruk: Promise<void> = Promise.resolve();

  constructor(k: OnayKoprusuKurulumu) {
    this.#k = k;
    this.#bitisler = new GorevBitisBildirimleri({
      db: k.db, gonderici: () => this.#gonderici, kayitModuAcik: k.kayitModuAcik, log: k.log,
    });
  }

  /** Süreç içi olay aboneliği (yalnız bundan sonraki olaylar). */
  baslat(): void {
    if (this.#abonelik !== null) return;
    const y = this.#k.yazici;
    this.#abonelik = y.abone(y.sonOlayId(), (o) => {
      this.#kuyruk = this.#kuyruk.then(() => this.#olay(o))
        .catch(() => this.#k.log('telegram onay köprüsü: olay işlenemedi'));
    });
  }

  /** Olay kuyruğunun boşalmasını bekler (test ve kapanış). */
  bosalt(): Promise<void> {
    return this.#kuyruk;
  }

  kapat(): void {
    this.#abonelik?.();
    this.#abonelik = null;
    this.sifirla();
  }

  /** Abonelik yalnız gönderici varken (dinleyici açık): Telegram kapalı ofiste olay işi yok. */
  gondericiBagla(g: TelegramGonderici | null): void {
    this.#gonderici = g;
    if (g !== null) {
      this.baslat();
      this.#kuyruk = this.#kuyruk.then(() => this.#bitisler.teslimEt());
    } else {
      this.#abonelik?.();
      this.#abonelik = null;
    }
  }

  sifirla(): void {
    this.#k.jetonlar.temizle();
    this.#gonderilen.clear();
  }

  /** Bot ya da sohbet değişti: eski alıcının kartları, görev takibi ve bekleyen bildirimleri düşer. */
  hedefDegisti(): void {
    this.sifirla();
    this.#bitisler.temizle();
  }

  gorevIzle(gorevId: string): void {
    this.#bitisler.izle(gorevId);
  }

  /** Bekleyen bitişlerin yeniden deneme sürücüsü (60 sn bildirim tiki); oturumdan bağımsız (D4). */
  bitisleriTeslimEt(): Promise<void> {
    return this.#gonderici === null ? Promise.resolve() : this.#bitisler.teslimEt();
  }

  #oturumAcik(): boolean {
    return !this.#k.kayitModuAcik() && (this.#k.bag()?.oturum.acikMi(false) ?? false);
  }

  #dugmeler(tur: OnayKartTuru, hedefId: string, yalnizRet: boolean): TelegramInlineKeyboardMarkup {
    const j = this.#k.jetonlar;
    const ret = { text: 'Reddet', callback_data: j.uret(tur, hedefId, 'reddet') };
    return { inline_keyboard: [yalnizRet ? [ret] : [{ text: 'Onayla', callback_data: j.uret(tur, hedefId, 'onayla') }, ret]] };
  }

  /** GM yanıtına eklenecek plan düğmeleri; kart zaten gittiyse ya da oturum yoksa null. */
  planDugmeleri(gorevId: string): TelegramInlineKeyboardMarkup | null {
    const anahtar = `plan:${gorevId}`;
    if (!this.#oturumAcik() || this.#gonderilen.has(anahtar)) return null;
    this.#gonderilen.set(anahtar, null);
    return this.#dugmeler('plan', gorevId, false);
  }

  async #kartGonder(kart: Kart | null): Promise<void> {
    const g = this.#gonderici;
    if (kart === null || g === null || !this.#oturumAcik()) return;
    const anahtar = `${kart.tur}:${kart.hedefId}`;
    // Jetonu ölmüş (süresi dolmuş) kart yeniden gönderilir; eski mesajın düğmeleri kaldırılır.
    if (this.#gonderilen.has(anahtar) && this.#k.jetonlar.canliMi(kart.tur, kart.hedefId)) return;
    const eskiId = this.#gonderilen.get(anahtar);
    this.#gonderilen.set(anahtar, null);
    if (typeof eskiId === 'number') await g.dugmeKaldir(eskiId).catch(() => undefined);
    try {
      const id = await g.gonder(temizMetin(kart.metin), this.#dugmeler(kart.tur, kart.hedefId, kart.yalnizRet));
      if (this.#gonderilen.has(anahtar)) this.#gonderilen.set(anahtar, id);
    } catch {
      this.#gonderilen.delete(anahtar);
      this.#k.jetonlar.hedefKapat(kart.tur, kart.hedefId);
      this.#k.log('telegram onay kartı gönderilemedi');
    }
  }

  /** Kart başka yerden kapandı: jetonlar düşer, telefondaki düğmeler kaldırılır. */
  async #kartKapat(tur: OnayKartTuru, hedefId: string | undefined): Promise<void> {
    if (hedefId === undefined) return;
    this.#k.jetonlar.hedefKapat(tur, hedefId);
    const anahtar = `${tur}:${hedefId}`;
    const id = this.#gonderilen.get(anahtar);
    if (typeof id !== 'number' || this.#gonderici === null) return;
    this.#gonderilen.set(anahtar, null);
    await this.#gonderici.dugmeKaldir(id).catch(() => this.#k.log('telegram düğmeleri kaldırılamadı'));
  }

  #uzaktanBul(istekId: string): UzaktanIstek | undefined {
    return this.#k.bag()?.calistir.uzaktanIstekler.liste().find(u => u.istekId === istekId);
  }

  async #olay(o: KayitliOlay): Promise<void> {
    switch (o.type) {
      case 'onay.bekliyor': {
        const onayId = alan(o, 'onayId');
        if (onayId !== undefined) await this.#kartGonder(kalkanKarti(onayId, alan(o, 'tur') ?? 'eylem', alan(o, 'ozet') ?? ''));
        return;
      }
      case 'onay.cozuldu':
      case 'onay.suresiDoldu':
        return this.#kartKapat('kalkan', alan(o, 'onayId'));
      case 'plan.hazir': {
        const gorevId = alan(o, 'gorevId');
        if (gorevId !== undefined) await this.#kartGonder(planKarti(this.#k.db, gorevId));
        return;
      }
      case 'gorev.basladi':
        return this.#kartKapat('plan', alan(o, 'gorevId'));
      case 'gorev.bitti':
      case 'gorev.hata':
      case 'gorev.iptal': {
        const gorevId = alan(o, 'gorevId');
        await this.#kartKapat('plan', gorevId);
        if (gorevId !== undefined) await this.#bitisler.bitti(gorevId);
        return;
      }
      case 'telegram.komut': {
        const istekId = alan(o, 'istekId');
        if (istekId === undefined) return;
        if (alan(o, 'durum') !== 'masaustu_karti') return this.#kartKapat('uzaktan', istekId);
        const u = this.#uzaktanBul(istekId);
        if (u !== undefined) await this.#kartGonder(uzaktanKarti(u));
        return;
      }
      case 'coolify.yazma': {
        const kartId = alan(o, 'kartId');
        const coolify = this.#k.bag()?.coolify;
        if (kartId === undefined || coolify === undefined) return;
        // Kart metni olaydan değil kalıcı karttan (uygulama adı ve kimliği dahil).
        const kart = alan(o, 'durum') === 'acik' ? coolify.kart(kartId) : null;
        if (kart?.durum !== 'acik') return this.#kartKapat('coolify', kartId);
        await this.#kartGonder(coolifyKarti(kart));
        return;
      }
      default:
        return;
    }
  }

  /** Girişte ve oturumlu /durum'da o an bekleyen kartlar (dört tür; tür başına en çok 20, fazlası için not). */
  async bekleyenleriGonder(): Promise<void> {
    // Bitiş bildirimi oturumdan bağımsız: oturumsuz /durum da bekleyeni teslim eder (D4).
    await this.bitisleriTeslimEt();
    const bag = this.#k.bag();
    if (bag === null || !this.#oturumAcik()) return;
    const planlar = this.#k.db.all<{ id: string }>("SELECT id FROM task WHERE status = 'plan_bekliyor' ORDER BY created_at, id");
    const gruplar: (Kart | null)[][] = [
      onayListesi(this.#k.db, false).onaylar.map(o => kalkanKarti(o.onayId, o.tur, o.ozet)),
      planlar.map(p => planKarti(this.#k.db, p.id)),
      bag.calistir.uzaktanIstekler.liste().map(uzaktanKarti),
      (bag.coolify?.acikKartlar() ?? []).map(coolifyKarti),
    ];
    let kalan = 0;
    for (const grup of gruplar) {
      for (const kart of grup.slice(0, TUR_BASINA)) await this.#kartGonder(kart);
      kalan += Math.max(0, grup.length - TUR_BASINA);
    }
    if (kalan > 0 && this.#gonderici !== null) {
      await this.#gonderici.gonder(`Masaüstünde ${kalan} onay kartı daha bekliyor.`).catch(() => undefined);
    }
  }

  bekleyenSayilari(): { kalkan: number; plan: number; uzaktan: number } {
    const db = this.#k.db;
    const kalkan = ((): number => {
      try {
        return onayListesi(db, false).onaylar.length;
      } catch {
        return 0;
      }
    })();
    const plan = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM task WHERE status = 'plan_bekliyor'")?.n ?? 0;
    return { kalkan, plan, uzaktan: this.#k.bag()?.calistir.uzaktanIstekler.liste().length ?? 0 };
  }

  /** Düğme kararı (gelen.ts ekCallback); jeton bizim değilse null (hatırlatma yoluna kalır). */
  async karar(cb: TelegramCallbackQuery, uyanisBosaltmasi = false): Promise<{ yanit: string } | null> {
    const veri = cb.data;
    if (typeof veri !== 'string') return null;
    const j = this.#k.jetonlar;
    const k = j.bak(veri);
    if (k === null) return null;
    const anahtar = `${k.tur}:${k.hedefId}`;
    const bag = this.#k.bag();
    if (this.#k.kayitModuAcik() || bag === null || !bag.oturum.acikMi()) {
      // Eylem yok; kart sonraki girişte yeniden gönderilebilir.
      j.hedefKapat(k.tur, k.hedefId);
      this.#gonderilen.delete(anahtar);
      return { yanit: this.#k.kayitModuAcik() ? 'Kayıt modunda kapalı' : 'Oturum kapalı; /giris' };
    }
    // Ofis kapalıyken basılan Onayla yürümez (komutlarla aynı kural); jeton kalır, yeniden basılabilir.
    if (uyanisBosaltmasi && k.karar === 'onayla') return { yanit: 'Ofis kapalıyken basıldı; yeniden bas' };
    if (j.tuket(veri) === null) return null;
    // Düğmeleri gelen döngüsü kaldırır; olaydan gelen kapanış yeniden düzenlemesin.
    if (this.#gonderilen.has(anahtar)) this.#gonderilen.set(anahtar, null);
    try {
      return { yanit: await this.#uygula(bag, k) };
    } catch (hata) {
      const kod = hataKodu(hata);
      if (kod === 'kayit_modu') return { yanit: 'Kayıt modunda kapalı' };
      if (kod !== null && KAPALI_KODLARI.has(kod)) return { yanit: 'Kart artık açık değil' };
      if (kod === 'uzaktan_plan_yok') return { yanit: 'Onaylanabilir plan yok' };
      if (kod === 'uzaktan_kapali') return { yanit: 'Proje uzaktan başlatmaya açık değil' };
      this.#k.log(`telegram onay kararı uygulanamadı${kod === null ? '' : ` (${kod})`}`);
      return { yanit: 'İşlenemedi' };
    }
  }

  async #uygula(bag: KopruServisleri, k: OnayJetonKaydi): Promise<string> {
    const onay = k.karar === 'onayla';
    switch (k.tur) {
      case 'kalkan':
        bag.kalkan.onayCoz(k.hedefId, onay);
        return onay ? 'İzin verildi' : 'Reddedildi';
      case 'plan':
        await bag.gm.onayla(k.hedefId, onay);
        return onay ? 'Plan onaylandı' : 'Plan reddedildi';
      case 'uzaktan': {
        const c = bag.calistir;
        const r = await uzaktanIstekKarar(c.uzaktanIstekler, c, { istekId: k.hedefId, karar: k.karar }, this.#k.kayitModuAcik());
        return UZAKTAN_YANITI[r.durum] ?? 'Tamam';
      }
      case 'coolify':
        if (bag.coolify === undefined) return 'Kart artık açık değil';
        return coolifySonucMetni(await bag.coolify.karar(k.hedefId, onay));
    }
  }
}
