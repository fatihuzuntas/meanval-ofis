// Tam geçmiş yeni xterm'e yeniden oynatılınca TUI ekranı bozuk kalabilir (boyut aynıysa SIGWINCH yok).
// Boyut bir satır kısaltılıp geri verilir; PTY iki SIGWINCH alır, Claude ekranı baştan çizer.
import { TerminalOkSonucuSemasi } from '@ofis/contracts';
import type { RpcIstemcisi } from '../../durum/istemci.js';

export const YENIDEN_CIZIM_MS = 300;

export interface YenidenCizimKancalari {
  /** Bağlantı açık ve perdesiz mi. */
  gecerli(): boolean;
  gorunur(): boolean;
  boyutAl(): { cols: number; rows: number } | null;
  /** Sarsarak boyut gönderir (`boyutSars`). */
  ciz(cols: number, rows: number): void;
}

/** Tek bekleyen yeniden çizim. Süre dolduğunda panel gizli ya da boyutsuzsa bekler; ilk görünürlükte ya da
 *  ilk boyut bildiriminde çizilir. Yeni plan ya da iptal öncekini düşürür. */
export class YenidenCizici {
  readonly #k: YenidenCizimKancalari;
  #zaman: ReturnType<typeof setTimeout> | null = null;
  #bekliyor = false;

  constructor(k: YenidenCizimKancalari) {
    this.#k = k;
  }

  planla(): void {
    this.iptal();
    this.#zaman = setTimeout(() => {
      this.#zaman = null;
      if (!this.#k.gecerli()) return;
      this.#bekliyor = true;
      this.firsat();
    }, YENIDEN_CIZIM_MS);
  }

  /** Bekleyen çizim varsa ve panel görünür, boyut biliniyorsa çizer. */
  firsat(): void {
    if (!this.#bekliyor || !this.#k.gecerli() || !this.#k.gorunur()) return;
    const b = this.#k.boyutAl();
    if (b === null || b.cols < 2 || b.rows < 2) return;
    this.#bekliyor = false;
    this.#k.ciz(b.cols, b.rows);
  }

  /** Bekleyen çizim varsa bu boyutla sarsarak çizer; `true` ise düz boyut gönderilmez. */
  boyutla(cols: number, rows: number): boolean {
    if (!this.#bekliyor || !this.#k.gecerli()) return false;
    this.#bekliyor = false;
    this.#k.ciz(cols, rows);
    return true;
  }

  iptal(): void {
    if (this.#zaman !== null) clearTimeout(this.#zaman);
    this.#zaman = null;
    this.#bekliyor = false;
  }
}

/** Önce `rows - 1` (en az 2), sonra gerçek boyut. Dönüş: host terminali tanımıyor mu (`terminal_yok`). */
export async function boyutSars(istemci: RpcIstemcisi, termId: string, cols: number, rows: number): Promise<boolean> {
  const kisa = await istemci.cagir('terminal.boyut', { termId, cols, rows: Math.max(2, rows - 1) }, TerminalOkSonucuSemasi);
  if (kisa !== null && !kisa.ok && kisa.kod === 'terminal_yok') return true;
  const tam = await istemci.cagir('terminal.boyut', { termId, cols, rows }, TerminalOkSonucuSemasi);
  return tam !== null && !tam.ok && tam.kod === 'terminal_yok';
}
