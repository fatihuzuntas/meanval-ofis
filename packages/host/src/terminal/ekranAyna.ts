// Gömülü terminalin telefon ekranı: her canlı PTY'nin çıktısı bellekte bir headless xterm'e yazılır (aynı boyut,
// scrollback 200); Cep görünen ekranı düz metin satırları olarak ister. DB'ye ve loga gitmez, oturum bitince atılır.
// Tuşlar sabit kümeden PTY dizisine çevrilir (ham metin yok).
import xtermHeadless from '@xterm/headless';
import {
  TERMINAL_EKRAN_SATIR_EN_COK, TERMINAL_EKRAN_SUTUN_EN_COK, type TerminalTusu,
} from '@ofis/mobil-protokol';
import type { PtySureci } from './pty.js';

// Paket CJS (exports alanı yok): sistem Node'unda adlı import çözülmez.
const { Terminal } = xtermHeadless;
type HeadlessTerminal = InstanceType<typeof Terminal>;

export const EKRAN_SCROLLBACK = 200;

export interface TerminalEkrani {
  satirlar: string[];
  sutun: number;
  imlecSatir?: number;
}

const TUS_DIZILERI: Record<TerminalTusu, string> = {
  enter: '\r', esc: '\x1b', yukari: '\x1b[A', asagi: '\x1b[B', sag: '\x1b[C', sol: '\x1b[D',
  tab: '\t', bosluk: ' ', sil: '\x7f', 'ctrl-c': '\x03', 1: '1', 2: '2', 3: '3', 4: '4', 5: '5',
};

/** Tuşun PTY'ye yazılacak dizisi. */
export function tusDizisi(tus: TerminalTusu): string {
  return TUS_DIZILERI[tus];
}

export class TerminalEkranAynasi {
  readonly #terminaller = new Map<string, HeadlessTerminal>();

  /** PTY'yi sarar: çıktı ve boyut değişimi aynaya da gider, çıkışta ayna atılır; davranış aynen geçer. */
  sarmala(p: PtySureci, termId: string, cols: number, rows: number): PtySureci {
    this.kapat(termId);
    const t = new Terminal({ cols, rows, scrollback: EKRAN_SCROLLBACK, allowProposedApi: true });
    this.#terminaller.set(termId, t);
    p.onData((veri) => {
      try { t.write(veri); } catch { /* akışı bozmaz */ }
    });
    p.onExit(() => { this.#at(termId, t); });
    return {
      pid: p.pid,
      onData: (f) => p.onData(f),
      onExit: (f) => p.onExit(f),
      pause: () => { p.pause(); },
      resume: () => { p.resume(); },
      write: (v) => { p.write(v); },
      resize: (c, r) => {
        try { t.resize(c, r); } catch { /* akışı bozmaz */ }
        p.resize(c, r);
      },
      kill: (s) => { p.kill(s); },
    };
  }

  /** Görünen ekran (bekleyen çıktı işlendikten sonra); canlı ayna yoksa undefined. */
  async ekran(termId: string): Promise<TerminalEkrani | undefined> {
    const t = this.#terminaller.get(termId);
    if (t === undefined) return undefined;
    await new Promise<void>((coz) => { t.write('', coz); });
    if (this.#terminaller.get(termId) !== t) return undefined;
    return ekranOku(t);
  }

  kapat(termId: string): void {
    const t = this.#terminaller.get(termId);
    if (t !== undefined) this.#at(termId, t);
  }

  hepsiniKapat(): void {
    for (const [termId, t] of [...this.#terminaller]) this.#at(termId, t);
  }

  #at(termId: string, t: HeadlessTerminal): void {
    if (this.#terminaller.get(termId) === t) this.#terminaller.delete(termId);
    try { t.dispose(); } catch { /* zaten atıldı */ }
  }
}

/** Görünen alanın son 80 satırı, satır başına en çok 300 karakter; sondaki boş satırlar kırpılır. */
function ekranOku(t: HeadlessTerminal): TerminalEkrani {
  const b = t.buffer.active;
  const bas = Math.max(0, t.rows - TERMINAL_EKRAN_SATIR_EN_COK);
  const satirlar: string[] = [];
  for (let i = bas; i < t.rows; i++) {
    satirlar.push((b.getLine(b.baseY + i)?.translateToString(true) ?? '').slice(0, TERMINAL_EKRAN_SUTUN_EN_COK));
  }
  while (satirlar.length > 0 && satirlar[satirlar.length - 1]?.trim() === '') satirlar.pop();
  const imlec = b.cursorY - bas;
  return {
    satirlar,
    sutun: Math.min(Math.max(1, t.cols), TERMINAL_EKRAN_SUTUN_EN_COK),
    ...(imlec >= 0 && imlec < TERMINAL_EKRAN_SATIR_EN_COK ? { imlecSatir: imlec } : {}),
  };
}
