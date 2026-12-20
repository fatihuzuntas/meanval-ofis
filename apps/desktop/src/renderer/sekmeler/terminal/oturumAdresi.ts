// Remote Control oturum adresi: PTY çıktısında claude.ai/code/session_… yakalanır. Yalnız bellekte; DB, log, Cep yok.
import { TERMINAL_OTURUM_DESENI } from '../../../ortak/kopru.js';
import type { XtermYuzeyi } from './xtermBagla.js';

const KUYRUK = 4096;
// OSC 8 köprüsü adresi bölünmeden taşır; önce oradan bakılır.
// eslint-disable-next-line no-control-regex
const OSC8 = /\x1b\]8;[^;\x07\x1b]*;(https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+)(?:\x07|\x1b\\)/g;
// CSI, OSC, DCS/SOS/PM/APC, tek karakterli ESC dizileri ve 8 bit CSI.
// eslint-disable-next-line no-control-regex
const KACIS = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[PX^_][^\x1b]*\x1b\\|\x1b[ -/]*[0-~]|\x9b[0-?]*[ -/]*[@-~]/g;
// Kimlikten sonra URL devam ediyorsa (`session_X-y`, `session_X/…`) başka bir adrestir; önek alınmaz.
const ADRES = /https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+(?![-_~%/A-Za-z0-9])/g;
const SATIR = /\r\n|\n|\r/;

/**
 * Kaçışları atıp satırları birleştirir. Satır sütun genişliğine ulaşmışsa (CLI sert kırması) sonraki satır
 * girintisiz eklenir; kısa satırda kırılma boşluk olur ve adres orada biter. `sutun` 0 ise her kırılma birleşir.
 */
export function sadelestir(ham: string, sutun = 0): string {
  const satirlar = ham.replace(KACIS, '').split(SATIR);
  let sonuc = satirlar[0] ?? '';
  let onceki = sonuc;
  for (const satir of satirlar.slice(1)) {
    const dolu = sutun <= 0 || Array.from(onceki).length >= sutun - 1;
    sonuc += dolu ? satir.replace(/^[ \t]+/, '') : ` ${satir}`;
    onceki = satir;
  }
  return sonuc;
}

/** Metindeki son tam adres; metnin sonuna değen eşleşme sürebilir, beklenir. */
export function sonAdres(ham: string, sutun = 0): string | null {
  let son: string | null = null;
  for (const m of ham.matchAll(OSC8)) {
    if (m[1] !== undefined && TERMINAL_OTURUM_DESENI.test(m[1])) son = m[1];
  }
  const sade = sadelestir(ham, sutun);
  for (const m of sade.matchAll(ADRES)) {
    if (m.index + m[0].length < sade.length && TERMINAL_OTURUM_DESENI.test(m[0])) son = m[0];
  }
  return son;
}

export class OturumAdresiTarayici {
  private cozucu = new TextDecoder();
  private kuyruk = '';
  private bulunan: string | null = null;
  /** Son ölçülen xterm sütun sayısı (sert kırma tespiti). */
  sutun = 0;

  get adres(): string | null {
    return this.bulunan;
  }

  ekle(bayt: Uint8Array): void {
    const metin = this.kuyruk + this.cozucu.decode(bayt, { stream: true });
    const a = sonAdres(metin, this.sutun);
    if (a !== null) this.bulunan = a;
    this.kuyruk = metin.slice(-KUYRUK);
  }

  sifirla(): void {
    this.cozucu = new TextDecoder();
    this.kuyruk = '';
    this.bulunan = null;
  }
}

/** Yüzeyi sarar: yazılan bayt tarayıcıdan geçer, sıfırlama adresi unutur, boyut sütunu günceller. */
export function adresiIzle(y: XtermYuzeyi, t: OturumAdresiTarayici): XtermYuzeyi {
  return {
    odakla: () => y.odakla(),
    yapistir: (metin) => y.yapistir(metin),
    girdiDinle: (cb) => y.girdiDinle(cb),
    birak: () => y.birak(),
    gorunurluk: (gorunur) => y.gorunurluk?.(gorunur),
    yaz: (bayt, bitti) => {
      t.ekle(bayt);
      y.yaz(bayt, bitti);
    },
    sifirla: () => {
      t.sifirla();
      y.sifirla();
    },
    sigdir: () => {
      const s = y.sigdir();
      if (s !== null) t.sutun = s.cols;
      return s;
    },
  };
}
