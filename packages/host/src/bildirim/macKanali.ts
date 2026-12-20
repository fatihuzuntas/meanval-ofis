// Mac kanalı (host → main), v4 §27.0: tek `ui` bağlantısına (main) itme çerçevesi yollar.
// Çerçeve renderer'a iletilmez, `event` tablosuna yazılmaz, çıkış hattından olay olarak geçmez.
// Main yoksa satır `bekliyor` kalır (outbox her tikte yeniden dener); geçerlilik dolunca `suresi_doldu`.
// Kayıt modunda Mac bildirimi gösterilmez (§28.4): itme yapılmaz, gösterilenler kapatılır.
import {
  MacBildirimCercevesiSemasi,
  MacKapatCercevesiSemasi,
  type MacBildirimYuku,
  type MacEylem,
  type MacSonucParams,
  type MacTeslimDurumu,
} from '@ofis/contracts';

/** Bağlantının yazma yüzü (IpcSunucusu `IstekBaglami` alt kümesi). */
export interface MacBaglantisi {
  readonly baglantiNo: number;
  cerceveGonder(cerceve: { readonly tur: string }): boolean;
  kapaninca(fn: () => void): void;
}

export interface MacKanaliSecenekleri {
  /** Kayıt modu açık mı (fail-closed: bilinmiyorsa true dönmeli). */
  kayitModuAcik: () => boolean;
  /**
   * Onaylı `kisisel.ilac.macBildirimdeAd` ayarı (v4 §27.0). Verilmezse ya da false dönerse yükteki
   * `ad` main'e hiç gitmez (sınıf matrisi `saglik → macBildirim` kapalı; tek istisna bu açık ayar).
   */
  adIzinli?: () => boolean;
  saat?: () => number;
}

/** `hepsiniKapat` sonucu: kapatma itilemeyenler bant uyarısına gider (v4 §28.4). */
export interface KapatmaSonucu {
  kapatilan: number;
  kapatilamayan: number;
}

export type MacSonucDinleyici = (outboxId: string, sonuc: { gosterildi: true } | { yanit: MacEylem }) => void;

interface Kayit {
  durum: 'iletildi' | 'gosterildi' | 'yanitlandi';
  /** Bildirimde sunulan eylemler; yanıt yalnız bunlardan biri olabilir. */
  eylemler: readonly MacEylem[];
  /** Bu zamandan sonra kayıt budanır (geçerlilik bitişi + pay). */
  budamaMs: number;
}

/** Geç "Aldım" için geçerlilikten sonra da kimlik bir süre hatırlanır (v4 §27.1: 24 sa). */
const BUDAMA_PAYI_MS = 24 * 60 * 60 * 1000;

export class MacKanali {
  readonly #kayitModuAcik: () => boolean;
  readonly #adIzinli: () => boolean;
  readonly #saat: () => number;
  readonly #kayitlar = new Map<string, Kayit>();
  readonly #dinleyiciler = new Set<MacSonucDinleyici>();
  #baglanti: MacBaglantisi | null = null;

  constructor(sec: MacKanaliSecenekleri) {
    this.#kayitModuAcik = sec.kayitModuAcik;
    this.#adIzinli = sec.adIzinli ?? (() => false);
    this.#saat = sec.saat ?? Date.now;
  }

  get bagliMi(): boolean {
    return this.#baglanti !== null;
  }

  gosterildiMi(outboxId: string): boolean {
    return this.#kayitlar.get(outboxId)?.durum === 'gosterildi';
  }

  /** Yeni main bağlantısı eskisinin yerini alır; henüz gösterildiği bilinmeyenler yeniden itilebilir olur. */
  abone(baglanti: MacBaglantisi): void {
    this.#baglanti = baglanti;
    for (const [kimlik, k] of this.#kayitlar) if (k.durum === 'iletildi') this.#kayitlar.delete(kimlik);
    baglanti.kapaninca(() => {
      if (this.#baglanti === baglanti) this.#baglanti = null;
    });
  }

  /**
   * Bildirimi main'e iter. İdempotent: aynı `outboxId` bağlantı boyunca bir kez itilir.
   * `gecerlilikBitisMs` mutlak zamandır; dolduysa hiçbir şey itilmez.
   */
  gonder(yuk: MacBildirimYuku, gecerlilikBitisMs: number): MacTeslimDurumu {
    this.#buda();
    if (this.#kayitlar.has(yuk.outboxId)) return 'iletildi';
    if (this.#saat() >= gecerlilikBitisMs) return 'suresi_doldu';
    const baglanti = this.#baglanti;
    if (baglanti === null || this.#kayitModuAcik()) return 'bekliyor';
    const cerceve = MacBildirimCercevesiSemasi.safeParse({ tur: 'bildirim.mac', yuk: this.#adKapisi(yuk) });
    if (!cerceve.success) return 'bekliyor';
    if (!baglanti.cerceveGonder(cerceve.data)) return 'bekliyor';
    this.#kayitlar.set(yuk.outboxId, {
      durum: 'iletildi',
      eylemler: [...cerceve.data.yuk.eylemler],
      budamaMs: gecerlilikBitisMs + BUDAMA_PAYI_MS,
    });
    return 'iletildi';
  }

  /** Başka kanaldan (Telegram/panel) yanıt gelince main'e kapatma iter. İtilmediyse false. */
  kapat(outboxId: string): boolean {
    const kayit = this.#kayitlar.get(outboxId);
    if (kayit === undefined) return false;
    if (kayit.durum !== 'yanitlandi') kayit.durum = 'yanitlandi';
    return this.#kapatmaItele(outboxId);
  }

  /**
   * Kayıt modu açılırken (§28.4): itilmiş, yanıtlanmamış tüm bildirimleri kapattırır ve kaydı
   * unutur. Kayıt silinir (yanıtlandı sayılmaz): mod kapanınca outbox yeniden itebilir, Bildirim
   * Merkezi'nden gelen geç yanıt bilinmeyen kimlik olarak bir kez kabul edilir.
   */
  hepsiniKapat(): KapatmaSonucu {
    const sonuc: KapatmaSonucu = { kapatilan: 0, kapatilamayan: 0 };
    for (const [kimlik, k] of [...this.#kayitlar]) {
      if (k.durum === 'yanitlandi') continue;
      this.#kayitlar.delete(kimlik);
      if (this.#kapatmaItele(kimlik)) sonuc.kapatilan += 1;
      else sonuc.kapatilamayan += 1;
    }
    return sonuc;
  }

  /**
   * Main'in `bildirim.macSonuc` çağrısı. Yalnız abone olan bağlantıdan kabul edilir (çağıran denetler:
   * `baglantiNo`). `gosterildi` yalnız itilmiş kimlik için; `yanit` ilk yazanı kabul eder ve itilmiş
   * bildirimde yalnız sunulan eylemlerden biri olabilir. Bilinmeyen kimlik (host yeniden başlamış)
   * bir kez kabul edilir ve hatırlanır: aynı kimliğe tekrar yanıt reddedilir.
   */
  sonucAl(baglantiNo: number, p: MacSonucParams): { kabul: boolean } {
    if (this.#baglanti?.baglantiNo !== baglantiNo) return { kabul: false };
    this.#buda();
    const kayit = this.#kayitlar.get(p.outboxId);
    if ('gosterildi' in p) {
      if (kayit?.durum !== 'iletildi') return { kabul: false };
      kayit.durum = 'gosterildi';
      this.#yay(p.outboxId, { gosterildi: true });
      return { kabul: true };
    }
    if (kayit?.durum === 'yanitlandi') return { kabul: false };
    if (kayit !== undefined && !kayit.eylemler.includes(p.yanit)) return { kabul: false };
    if (kayit === undefined) {
      this.#kayitlar.set(p.outboxId, { durum: 'yanitlandi', eylemler: [], budamaMs: this.#saat() + BUDAMA_PAYI_MS });
    } else {
      kayit.durum = 'yanitlandi';
    }
    this.#yay(p.outboxId, { yanit: p.yanit });
    return { kabul: true };
  }

  /** Outbox çalışanı için: `gosterildi` ve `yanit` sonuçları. */
  sonucDinle(fn: MacSonucDinleyici): () => void {
    this.#dinleyiciler.add(fn);
    return () => this.#dinleyiciler.delete(fn);
  }

  /** `ad` yalnız onaylı açık ayarla ve yalnız yerel Mac çerçevesine girer; aksi halde nötr yük. */
  #adKapisi(yuk: MacBildirimYuku): MacBildirimYuku {
    if (yuk.ad === undefined) return yuk;
    let izinli: boolean;
    try {
      izinli = this.#adIzinli() === true;
    } catch {
      izinli = false;
    }
    if (izinli) return yuk;
    const notr: MacBildirimYuku = { ...yuk };
    delete notr.ad;
    return notr;
  }

  #kapatmaItele(outboxId: string): boolean {
    const cerceve = MacKapatCercevesiSemasi.safeParse({ tur: 'bildirim.macKapat', yuk: { outboxId } });
    return cerceve.success && this.#baglanti?.cerceveGonder(cerceve.data) === true;
  }

  #yay(outboxId: string, sonuc: Parameters<MacSonucDinleyici>[1]): void {
    for (const fn of this.#dinleyiciler) {
      try {
        fn(outboxId, sonuc);
      } catch {
        // dinleyici hatası kanalı bozmaz
      }
    }
  }

  #buda(): void {
    const simdi = this.#saat();
    for (const [kimlik, k] of this.#kayitlar) if (simdi >= k.budamaMs) this.#kayitlar.delete(kimlik);
  }
}
