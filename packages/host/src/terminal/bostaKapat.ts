// Boşta otomatik kapanış devre dışı. Tarama açılırsa Stop veya SessionStart sonrası
// girdi ya da kanca olayı almayan ve onay beklemeyen canlı terminalleri kapatır.
import type { TerminalKancaOlayi } from '@ofis/contracts';

/** Kullanıcı 4 Ara 2026: terminaller kendiliğinden kapanmaz; kod duruyor. */
export const TERMINAL_BOSTA_KAPAT_ACIK = false;
export const TERMINAL_BOSTA_KAPAT_DK = 30;
export const TERMINAL_BOSTA_KAPAT_MS = TERMINAL_BOSTA_KAPAT_DK * 60_000;
/** Tarama aralığı: kapanış en geç bu kadar gecikir. */
export const BOSTA_TARAMA_MS = 60_000;

export interface BostaKapaticiSecenekleri {
  saat: () => number;
  /** Onay bekliyor mu (bekleyen terminal kapatılmaz). */
  onayda: (termId: string) => boolean;
  kapat: (termId: string) => void;
  sureMs?: number;
}

/** Claude'un girdi beklediği son olaylar; SessionStart: açılmış ama hiç kullanılmamış (boş) terminal. */
const BOSTA_OLAYLAR: ReadonlySet<TerminalKancaOlayi['olay'] | undefined> = new Set(['Stop', 'SessionStart'] as const);

interface Iz {
  sonOlay: TerminalKancaOlayi['olay'] | undefined;
  sonEtkinlik: number;
}

export class BostaKapatici {
  readonly #s: BostaKapaticiSecenekleri;
  readonly #sure: number;
  readonly #izler = new Map<string, Iz>();

  constructor(s: BostaKapaticiSecenekleri) {
    this.#s = s;
    this.#sure = s.sureMs ?? TERMINAL_BOSTA_KAPAT_MS;
  }

  acildi(termId: string): void {
    this.#izler.set(termId, { sonOlay: undefined, sonEtkinlik: this.#s.saat() });
  }

  girdi(termId: string): void {
    const iz = this.#izler.get(termId);
    if (iz !== undefined) iz.sonEtkinlik = this.#s.saat();
  }

  olay(termId: string, olay: TerminalKancaOlayi): void {
    const iz = this.#izler.get(termId);
    if (iz === undefined) return;
    iz.sonOlay = olay.olay;
    iz.sonEtkinlik = this.#s.saat();
  }

  kapandi(termId: string): void {
    this.#izler.delete(termId);
  }

  /** Süresi dolan boştaki terminalleri kapatır; kapatılan kimlikler. */
  tara(): string[] {
    const simdi = this.#s.saat();
    const kapanan: string[] = [];
    for (const [termId, iz] of [...this.#izler]) {
      if (!BOSTA_OLAYLAR.has(iz.sonOlay) || simdi - iz.sonEtkinlik < this.#sure) continue;
      try { if (this.#s.onayda(termId)) continue; } catch { continue; }
      // İz kapanış bildirimiyle (kapandi) silinir; kapanmazsa bir süre sonra yeniden denenir.
      iz.sonEtkinlik = simdi;
      try { this.#s.kapat(termId); } catch { /* kapatma hatası taramayı bozmaz */ }
      kapanan.push(termId);
    }
    return kapanan;
  }

  /** Periyodik tarama; durdurma işlevi döner. */
  baslat(aralikMs = BOSTA_TARAMA_MS): () => void {
    const id = setInterval(() => { this.tara(); }, aralikMs);
    id.unref?.();
    return () => clearInterval(id);
  }
}
