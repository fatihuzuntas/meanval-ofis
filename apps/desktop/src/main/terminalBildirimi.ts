// Terminal bekleme bildirimi (harita terminal §1.5): izin ya da girdi bekleyen oturum için
// pencere odakta değilse içeriksiz Mac bildirimi; terminal başına aralıkla seyreltilir.
import type { TerminalKancaOlayi } from '@ofis/contracts';

const VARSAYILAN_ARALIK_MS = 60_000;
const KAYIT_SINIRI = 64;

export interface TerminalBekleyenSecenekleri {
  /** İçeriksiz bildirimi gösterir (proje, komut, hedef taşımaz). */
  goster: () => void;
  odakta: () => boolean;
  saat?: () => number;
  aralikMs?: number;
}

export class TerminalBekleyenBildirimi {
  readonly #goster: () => void;
  readonly #odakta: () => boolean;
  readonly #saat: () => number;
  readonly #aralikMs: number;
  /** termId → son gösterim anı; ekleme sırası en eskiyi verir. */
  readonly #son = new Map<string, number>();

  constructor(sec: TerminalBekleyenSecenekleri) {
    this.#goster = sec.goster;
    this.#odakta = sec.odakta;
    this.#saat = sec.saat ?? Date.now;
    this.#aralikMs = sec.aralikMs ?? VARSAYILAN_ARALIK_MS;
  }

  olay(termId: string, olay: TerminalKancaOlayi['olay']): void {
    if (olay === 'SessionEnd') {
      this.#son.delete(termId);
      return;
    }
    if (olay !== 'Notification' && olay !== 'PermissionRequest') return;
    if (this.#odakta()) return;
    const simdi = this.#saat();
    const son = this.#son.get(termId);
    if (son !== undefined && simdi - son < this.#aralikMs) return;
    this.#son.delete(termId);
    this.#son.set(termId, simdi);
    for (const eski of this.#son.keys()) {
      if (this.#son.size <= KAYIT_SINIRI) break;
      this.#son.delete(eski);
    }
    this.#goster();
  }
}
