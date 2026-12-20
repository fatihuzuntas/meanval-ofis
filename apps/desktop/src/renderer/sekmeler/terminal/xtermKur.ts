// xterm yüzeyi ve tuş işleyicisi.
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import './xtermKaydirma.css';
import { gorunenMetin, osc8AcilsinMi } from './osc8Baglanti.js';
import type { XtermYuzeyi } from './xtermBagla.js';

export function tusIsleyici(yeniSatir: () => void): (e: KeyboardEvent) => boolean {
  return (e) => {
    if (e.key !== 'Enter' || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return true;
    if (e.type === 'keydown') {
      e.preventDefault();
      yeniSatir();
    }
    return false;
  };
}

/** Tıklanan bağlantıyı köprüden sistem tarayıcısında açar; doğrulama preload ve main'de, hata sessiz. */
function baglantiAc(url: string): void {
  void window.ofis?.terminalBaglantiAc?.(url).catch(() => undefined);
}

function temaOku(kap: HTMLElement): ITheme {
  const prob = document.createElement('span');
  prob.hidden = true;
  kap.appendChild(prob);
  const oku = (degisken: string) => {
    prob.style.color = `var(${degisken})`;
    return getComputedStyle(prob).color;
  };
  const tema: ITheme = {
    background: oku('--t-zemin'), foreground: oku('--t-metin'), cursor: oku('--t-odak'),
    cursorAccent: oku('--t-zemin'), selectionBackground: oku('--t-surec-zemin'),
  };
  prob.remove();
  return tema;
}

export interface XtermSecenekleri {
  /** Geçmiş satırı; bellek baskısında daha kısa (`scrollbackSec`). */
  scrollback?: number;
}

/** WebGL çizici yalnız görünür panelde: gizlenince bırakılır (DOM çiziciye düşer), görününce yeniden yüklenir. */
export class WebglYoneticisi {
  #addon: { dispose(): void } | null = null;
  constructor(private readonly kur: () => { dispose(): void } | null) {}
  get yuklu(): boolean {
    return this.#addon !== null;
  }
  gorunurluk(gorunur: boolean): void {
    if (gorunur && this.#addon === null) this.#addon = this.kur();
    else if (!gorunur) this.birak();
  }
  /** Bağlam kaybında da çağrılır; sonraki görünürlükte yeniden denenir. */
  birak(addon?: { dispose(): void }): void {
    const a = this.#addon;
    if (a === null || (addon !== undefined && addon !== a)) return;
    this.#addon = null;
    a.dispose();
  }
}

export function xtermKur(kap: HTMLElement, yeniSatir: () => void, secenek: XtermSecenekleri = {}): XtermYuzeyi {
  const term = new Terminal({
    fontFamily: '"SF Mono", Menlo, Monaco, monospace', fontSize: 13, lineHeight: 1.15,
    cursorBlink: true, scrollback: secenek.scrollback ?? 10_000, allowProposedApi: false, theme: temaOku(kap),
  });
  // OSC 8: varsayılan window.open gezinme kilidine takılır. Yanıltıcı metinde Cmd ister, üzerine gelince gerçek adres.
  term.options.linkHandler = {
    allowNonHttpProtocols: false,
    activate: (e, uri, aralik) => {
      if (osc8AcilsinMi(gorunenMetin(term, aralik), uri, e.metaKey)) baglantiAc(uri);
    },
    hover: (_e, uri) => { if (term.element) term.element.title = uri; },
    leave: () => { if (term.element) term.element.title = ''; },
  };
  const fit = new FitAddon();
  term.loadAddon(fit);
  // Düz metin URL'leri: tek kullanıcılı uygulama, düz tıklama açar.
  term.loadAddon(new WebLinksAddon((_e, uri) => baglantiAc(uri)));
  term.open(kap);
  // Chromium ~16 WebGL bağlamıyla sınırlı (3B sahne de birini kullanır): yalnız görünür panel tutar. İlk yükleme
  // panelin `gorunurluk(true)` bildirimiyle.
  const webgl: WebglYoneticisi = new WebglYoneticisi(() => {
    try {
      const w = new WebglAddon();
      w.onContextLoss(() => webgl.birak(w));
      term.loadAddon(w);
      return w;
    } catch {
      // WebGL yoksa ya da bağlam kaybında DOM çizici; renkler style-src-attr ile.
      return null;
    }
  });
  term.attachCustomKeyEventHandler(tusIsleyici(yeniSatir));
  const koyu = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  const temaDegisti = () => { term.options.theme = temaOku(kap); };
  koyu?.addEventListener('change', temaDegisti);
  return {
    yaz: (bayt, bitti) => term.write(bayt, bitti),
    // reset yazım kuyruğunu boşaltmaz: kuyruktaki bayt sıfırlamadan sonra çizilmesin diye kuyruk sonunda bir kez daha.
    sifirla: () => {
      term.reset();
      term.write(new Uint8Array(0), () => term.reset());
    },
    odakla: () => term.focus(),
    yapistir: (metin) => term.paste(metin),
    girdiDinle: (cb) => {
      const d = term.onData(cb);
      return () => d.dispose();
    },
    sigdir: () => {
      if (kap.clientWidth === 0 || kap.clientHeight === 0) return null;
      const o = fit.proposeDimensions();
      if (o === undefined || !Number.isFinite(o.cols) || !Number.isFinite(o.rows)) return null;
      fit.fit();
      return { cols: term.cols, rows: term.rows };
    },
    gorunurluk: (gorunur) => webgl.gorunurluk(gorunur),
    birak: () => {
      koyu?.removeEventListener('change', temaDegisti);
      term.dispose();
    },
  };
}
