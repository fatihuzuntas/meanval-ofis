// Kaynak izleyici: 30 sn'de bir bellek/takas/disk/RSS ölçer (timer unref, boşta kapanmayı etkilemez).
// Diske/DB'ye yazmaz; yalnız disk uyarı/kritik girişinde enjekte edilen WAL checkpoint'i çağırır.
import type { KaynakDurumSonucu, KaynakKademesi } from '@ofis/contracts';
import { KaynakGunlugu } from './gunluk.js';
import {
  BASLANGIC_BELLEK_DURUMU,
  bellekKademesiGuncelle,
  diskKademesiGuncelle,
  type BellekHisterezisDurumu,
} from './kademe.js';
import { kaynakOlc, type HamKaynakOlcumu, type OlcumDikisleri } from './olcum.js';

export const KAYNAK_OLCUM_ARALIGI_MS = 30_000;
/** Duvar saati sıçraması eşiği (packages/host/src/zamanlayici/tik.ts ile aynı: > 120 sn → uyku/uyanma). */
export const UYKU_SICRAMA_ESIGI_MS = 120_000;

/** Terminal ve orkestrasyon korumalarının gördüğü dar arayüz. */
export interface KaynakKoruma {
  diskKritikMi(): boolean;
  bellekKritikMi(): boolean;
}

export type PtyDuraklamaBildirimi =
  | { readonly tur: 'basladi'; readonly aktifSayi: number }
  | { readonly tur: 'bitti'; readonly aktifSayi: number; readonly sureMs: number };

export interface KaynakIzleyiciSecenekleri {
  veriDizini: string;
  aralikMs?: number;
  saat?: () => number;
  /** Özel ölçüm işlevi (test dikişi; yoksa `kaynakOlc(veriDizini, olcumDikis)`). */
  olc?: () => Promise<HamKaynakOlcumu>;
  olcumDikis?: OlcumDikisleri;
  canliTerminal?: () => number;
  kabukSayisi?: () => number;
  /** Boş ofis koruması (spawn 0): false döndüğünde periyodik ölçüm tiki atlanır. */
  etkinMi?: () => boolean;
  /** Disk `uyari` ya da `kritik`'e her girişte bir kez çağrılır (`db.walCheckpoint()`). */
  walCheckpoint?: () => void;
  log?: (satir: string) => void;
}

function guvenliSayi(fn: (() => number) | undefined): number {
  if (fn === undefined) return 0;
  try {
    const n = Math.floor(fn());
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

export class KaynakIzleyici implements KaynakKoruma {
  readonly #veriDizini: string;
  readonly #aralikMs: number;
  readonly #saat: () => number;
  readonly #olc: () => Promise<HamKaynakOlcumu>;
  readonly #walCheckpoint: (() => void) | undefined;
  readonly #log: ((satir: string) => void) | undefined;
  readonly #gunluk = new KaynakGunlugu();
  readonly #dinleyiciler = new Set<() => void>();

  #canliTerminal: (() => number) | undefined;
  #kabukSayisi: (() => number) | undefined;
  #etkinMi: (() => boolean) | undefined;

  #bellekDurum: BellekHisterezisDurumu = BASLANGIC_BELLEK_DURUMU;
  #basincDuzeyi: number | null = null;
  #takasKullanilanBayt: number | null = null;
  #takasToplamBayt: number | null = null;

  #diskKademe: KaynakKademesi = 'normal';
  #bosBayt: number | null = null;

  #rssBayt: number;
  #olculduMs: number | null = null;
  #oncekiTikMs: number | null = null;

  #duraklamaSayisi = 0;
  #duraklamaToplamMs = 0;

  #zamanlayici: ReturnType<typeof setInterval> | null = null;
  #suren: Promise<void> | null = null;

  constructor(sec: KaynakIzleyiciSecenekleri) {
    this.#veriDizini = sec.veriDizini;
    this.#aralikMs = sec.aralikMs ?? KAYNAK_OLCUM_ARALIGI_MS;
    this.#saat = sec.saat ?? Date.now;
    this.#olc = sec.olc ?? (() => kaynakOlc(this.#veriDizini, sec.olcumDikis));
    this.#canliTerminal = sec.canliTerminal;
    this.#kabukSayisi = sec.kabukSayisi;
    this.#etkinMi = sec.etkinMi;
    this.#walCheckpoint = sec.walCheckpoint;
    this.#log = sec.log;
    try {
      const rss = sec.olcumDikis?.rss?.() ?? process.memoryUsage().rss;
      this.#rssBayt = Number.isSafeInteger(Math.round(rss)) && rss >= 0 ? Math.round(rss) : 0;
    } catch {
      this.#rssBayt = 0;
    }
  }

  /** Terminal katmanı kurulduktan sonra canlı Claude ve zsh sayı kaynaklarını bağlar. */
  terminalKaynaklariBagla(canli: () => number, kabuk: () => number): void {
    this.#canliTerminal = canli;
    this.#kabukSayisi = kabuk;
  }

  /** Boş ofis süzgeci: false iken periyodik tik ölçüm yapmaz (alt süreç spawn 0). */
  etkinlikBagla(fn: () => boolean): void {
    this.#etkinMi = fn;
  }

  diskKritikMi(): boolean {
    return this.#diskKademe === 'kritik';
  }

  bellekKritikMi(): boolean {
    return this.#bellekDurum.kademe === 'kritik';
  }

  /** Bellek ya da disk kademesi değişince çağrılır (ör. kuyruk pompalama); dönen fonksiyon bırakır. */
  kademeDegisince(fn: () => void): () => void {
    this.#dinleyiciler.add(fn);
    return () => this.#dinleyiciler.delete(fn);
  }

  /** `TerminalAkisi` `pty.pause()`/`resume()` geri çağrısı: termId'siz yalnız sayı ve süre. */
  ptyDuraklama(olay: PtyDuraklamaBildirimi): void {
    const simdi = this.#saat();
    if (olay.tur === 'basladi') {
      this.#duraklamaSayisi += 1;
      this.#gunluk.ekle('pty_durakladi', simdi, `aktif=${Math.max(0, Math.floor(olay.aktifSayi))}`);
      return;
    }
    const sure = Number.isFinite(olay.sureMs) && olay.sureMs > 0 ? Math.round(olay.sureMs) : 0;
    this.#duraklamaToplamMs += sure;
    this.#gunluk.ekle('pty_surdu', simdi, `sureMs=${sure}`);
  }

  durum(): KaynakDurumSonucu {
    const simdi = this.#saat();
    return {
      bellek: {
        kademe: this.#bellekDurum.kademe,
        basincDuzeyi: this.#basincDuzeyi,
        takasKullanilanBayt: this.#takasKullanilanBayt,
        takasToplamBayt: this.#takasToplamBayt,
      },
      disk: {
        kademe: this.#diskKademe,
        bosBayt: this.#bosBayt,
      },
      host: {
        rssBayt: this.#rssBayt,
      },
      terminal: {
        canli: guvenliSayi(this.#canliTerminal),
        kabuk: guvenliSayi(this.#kabukSayisi),
        duraklamaSayisi: this.#duraklamaSayisi,
        duraklamaToplamMs: this.#duraklamaToplamMs,
      },
      olculdu: this.#olculduMs === null ? null : new Date(this.#olculduMs).toISOString(),
      gunluk: this.#gunluk.kayitlar(simdi),
    };
  }

  #tikEtkinMi(): boolean {
    if (this.#etkinMi === undefined) return true;
    try {
      return this.#etkinMi();
    } catch {
      return true;
    }
  }

  /** Periyodik ölçümü başlatır (30 sn aralık, timer unref; açılışta ve boş ofiste alt süreç başlatmaz). */
  baslat(): void {
    if (this.#zamanlayici !== null) return;
    this.#zamanlayici = setInterval(() => {
      if (!this.#tikEtkinMi()) {
        this.#oncekiTikMs = null;
        return;
      }
      void this.olcumYap();
    }, this.#aralikMs);
    this.#zamanlayici.unref();
  }

  durdur(): void {
    if (this.#zamanlayici !== null) {
      clearInterval(this.#zamanlayici);
      this.#zamanlayici = null;
    }
  }

  /** Tek ölçüm turu (tek uçuş): duvar saati sıçraması, kademeler, WAL checkpoint ve dinleyiciler. */
  olcumYap(): Promise<void> {
    if (this.#suren !== null) return this.#suren;
    this.#suren = this.#olcumIc().finally(() => {
      this.#suren = null;
    });
    return this.#suren;
  }

  async #olcumIc(): Promise<void> {
    const baslangic = this.#saat();
    if (this.#oncekiTikMs !== null && baslangic - this.#oncekiTikMs > UYKU_SICRAMA_ESIGI_MS) {
      const sn = Math.round((baslangic - this.#oncekiTikMs) / 1000);
      this.#gunluk.ekle('uyku_uyanma', baslangic, `${sn} sn`);
    }
    this.#oncekiTikMs = baslangic;

    let olcum: HamKaynakOlcumu;
    try {
      olcum = await this.#olc();
    } catch {
      return;
    }

    const simdi = this.#saat();
    this.#olculduMs = simdi;
    this.#basincDuzeyi = olcum.basincDuzeyi;
    this.#takasKullanilanBayt = olcum.takasKullanilanBayt;
    this.#takasToplamBayt = olcum.takasToplamBayt;
    this.#bosBayt = olcum.bosBayt;
    this.#rssBayt = olcum.rssBayt;

    const oncekiBellek = this.#bellekDurum.kademe;
    this.#bellekDurum = bellekKademesiGuncelle(this.#bellekDurum, olcum, simdi);
    const yeniBellek = this.#bellekDurum.kademe;

    const oncekiDisk = this.#diskKademe;
    this.#diskKademe = diskKademesiGuncelle(oncekiDisk, olcum.bosBayt);
    const yeniDisk = this.#diskKademe;

    if (oncekiBellek !== yeniBellek) {
      this.#gunluk.ekle('bellek_kademe', simdi, `${oncekiBellek} -> ${yeniBellek}`);
    }
    if (oncekiDisk !== yeniDisk) {
      this.#gunluk.ekle('disk_kademe', simdi, `${oncekiDisk} -> ${yeniDisk}`);
      if (yeniDisk === 'uyari' || yeniDisk === 'kritik') {
        try {
          this.#walCheckpoint?.();
        } catch {
          this.#log?.('kaynak: WAL checkpoint başarısız');
        }
      }
    }
    const rssMiB = Math.round(olcum.rssBayt / (1024 * 1024));
    this.#gunluk.ekle('rss_ornek', simdi, `${rssMiB} MiB`);

    if (oncekiBellek !== yeniBellek || oncekiDisk !== yeniDisk) {
      for (const fn of [...this.#dinleyiciler]) {
        try {
          fn();
        } catch {
          // dinleyici hatası izleyiciyi bozmaz
        }
      }
    }
  }
}
