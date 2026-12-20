// Ayrık terminal penceresi: tek örnek, ana pencereden açılır/öne getirilir, kendinden ana pencereye birleşir.
// PTY'ler host'ta kalır; pencere yalnız terminal panellerini gösterir. Mod uygulama yeniden açılınca hatırlanmaz.
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { TerminalBirakParamsSemasi } from '@ofis/contracts';
import { KANALLAR, type KopruOnayi, type TerminalPenceresiDurumu } from '../ortak/kopru.js';
import type { IzinliKaynak } from './kopruDogrulama.js';
import { pencereRolu } from './pencereYetkisi.js';

const YETKISIZ_ONAY: KopruOnayi = { ok: false, hata: { kod: 'yetkisiz', mesaj: 'Çağıran çerçeve izinli değil' } };
const GECERSIZ: KopruOnayi = { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Terminal penceresi isteği geçersiz' } };

/** BrowserWindow'un burada gereken yüzü (test dikişi). */
export interface AyrikPencere {
  readonly webContents: WebContents;
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  close(): void;
  once(olay: 'closed', dinleyici: () => void): unknown;
}

interface GezinmeAyrintisi {
  readonly isMainFrame: boolean;
  readonly isSameDocument: boolean;
}

export class TerminalPenceresiYoneticisi {
  readonly #pencereAc: () => AyrikPencere;
  readonly #dinleyiciler = new Set<(ayrik: boolean) => void>();
  #pencere: AyrikPencere | null = null;
  // Renderer seçim dinleyicisini kurmadan (`terminalSecSor`) gelen son seçim burada bekler.
  #dinleyiciHazir = false;
  #bekleyenSecim: string | null = null;

  constructor(pencereAc: () => AyrikPencere) {
    this.#pencereAc = pencereAc;
  }

  get ayrik(): boolean {
    return this.#pencere !== null && !this.#pencere.isDestroyed();
  }

  /** Yaşayan ayrık pencerenin webContents'i; yoksa null. */
  wc(): WebContents | null {
    const p = this.#pencere;
    if (p === null || p.isDestroyed() || p.webContents.isDestroyed()) return null;
    return p.webContents;
  }

  /** Pencere yoksa açar (gösterimi fabrika `ready-to-show` ile yapar), varsa öne getirir. */
  ac(): void {
    if (this.ayrik) {
      this.#oneGetir();
      return;
    }
    const p = this.#pencereAc();
    this.#pencere = p;
    this.#dinleyiciHazir = false;
    this.#bekleyenSecim = null;
    // Yenilenen sayfa dinleyicisini yeniden kurana dek seçim bekletilir.
    p.webContents.on('did-start-navigation', (ayrinti: GezinmeAyrintisi) => {
      if (this.#pencere === p && ayrinti.isMainFrame && !ayrinti.isSameDocument) this.#dinleyiciHazir = false;
    });
    p.once('closed', () => {
      if (this.#pencere !== p) return;
      this.#pencere = null;
      this.#bekleyenSecim = null;
      this.#bildir(false);
    });
    this.#bildir(true);
  }

  /** Açık ayrık pencereyi öne getirir ve istenen oturumu seçtirir; pencere yoksa false. */
  goster(termId?: string): boolean {
    const p = this.#pencere;
    if (p === null || p.isDestroyed()) return false;
    this.#oneGetir();
    if (termId === undefined) return true;
    if (this.#dinleyiciHazir && !p.webContents.isDestroyed()) p.webContents.send(KANALLAR.terminalSec, termId);
    else this.#bekleyenSecim = termId;
    return true;
  }

  /** Ayrık renderer seçim dinleyicisini kurdu: bekleyen seçimi bir kez verir, sonrakiler doğrudan itilir. */
  secimAl(): string | null {
    this.#dinleyiciHazir = true;
    const termId = this.#bekleyenSecim;
    this.#bekleyenSecim = null;
    return termId;
  }

  kapat(): void {
    const p = this.#pencere;
    if (p !== null && !p.isDestroyed()) p.close();
  }

  /** Ayrık durum değişimlerini dinler; dönen fonksiyon bırakır. */
  dinle(cb: (ayrik: boolean) => void): () => void {
    this.#dinleyiciler.add(cb);
    return () => {
      this.#dinleyiciler.delete(cb);
    };
  }

  #oneGetir(): void {
    const p = this.#pencere;
    if (p === null || p.isDestroyed()) return;
    if (p.isMinimized()) p.restore();
    p.show();
    p.focus();
  }

  #bildir(ayrik: boolean): void {
    for (const cb of [...this.#dinleyiciler]) cb(ayrik);
  }
}

export interface TerminalPenceresiKopruSecenekleri {
  yonetici: TerminalPenceresiYoneticisi;
  izinli: IzinliKaynak;
  /** Ana pencerenin webContents'i. */
  hedef: () => WebContents | null;
}

/**
 * `ayir`/`goster` yalnız ana pencereden, `birlestir` yalnız ayrık pencereden; `terminalPenceresiSor`
 * yalnız ana pencere. Ayrık durum değişimi ana pencereye itilir. Dönen fonksiyon hepsini kaldırır.
 */
export function terminalPenceresiKopruKur({ yonetici, izinli, hedef }: TerminalPenceresiKopruSecenekleri): () => void {
  const rol = (olay: IpcMainInvokeEvent) => pencereRolu(olay, hedef(), yonetici.wc(), izinli);

  ipcMain.handle(KANALLAR.terminalPenceresi, (olay, eylem: unknown, termId: unknown): KopruOnayi => {
    const cagiran = rol(olay);
    if (cagiran === null) return YETKISIZ_ONAY;
    if (eylem === 'birlestir') {
      if (cagiran !== 'terminal') return YETKISIZ_ONAY;
      yonetici.kapat();
      return { ok: true };
    }
    if (eylem !== 'ayir' && eylem !== 'goster') return GECERSIZ;
    if (cagiran !== 'ana') return YETKISIZ_ONAY;
    if (eylem === 'ayir') {
      yonetici.ac();
      return { ok: true };
    }
    // termId biçimi sözleşmedeki terminal kimliği (uuid) şemasıyla.
    if (termId !== undefined && !TerminalBirakParamsSemasi.safeParse({ termId }).success) return GECERSIZ;
    return yonetici.goster(typeof termId === 'string' ? termId : undefined)
      ? { ok: true }
      : { ok: false, hata: { kod: 'pencere_yok', mesaj: 'Terminal penceresi açık değil' } };
  });

  ipcMain.handle(KANALLAR.terminalPenceresiSor, (olay): TerminalPenceresiDurumu | null =>
    (rol(olay) === 'ana' ? { ayrik: yonetici.ayrik } : null));

  ipcMain.handle(KANALLAR.terminalSecSor, (olay): string | null => (rol(olay) === 'terminal' ? yonetici.secimAl() : null));

  const birak = yonetici.dinle((ayrik) => {
    const wc = hedef();
    if (wc !== null && !wc.isDestroyed()) wc.send(KANALLAR.terminalPenceresiDurumu, { ayrik });
  });

  return () => {
    birak();
    ipcMain.removeHandler(KANALLAR.terminalPenceresi);
    ipcMain.removeHandler(KANALLAR.terminalPenceresiSor);
    ipcMain.removeHandler(KANALLAR.terminalSecSor);
  };
}
