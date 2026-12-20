// Telefon durumu için PTY girdi sınıflaması ve çıktı sarmalayıcısı (mobilDurum.ts'ten yeniden ihraç edilir).
import type { PtySureci } from './pty.js';

// eslint-disable-next-line no-control-regex
const KACIS_DIZILERI = /\x1b\[200~[\s\S]*?\x1b\[201~|\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[\s\S]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\/g;

/**
 * Onay diyaloğunu kapatan girdi mi: Enter (`\r`), tek başına Esc (ret), Ctrl+C ya da tek rakam (seçenek
 * kısayolu). CSI/SS3/OSC/DCS dizileri (ok tuşları, xterm odak `ESC[I`/`ESC[O`, DA yanıtları) ve bracketed
 * paste içeriği sayılmaz: diyalog hâlâ açıktır.
 */
export function onayiCozenGirdi(veri: string): boolean {
  if (veri === '\x1b') return true;
  const kalan = veri.replace(KACIS_DIZILERI, '');
  return kalan.includes('\r') || kalan.includes('\x03') || /^[1-9]$/.test(kalan);
}

/** Yazılan iş gönderildi mi: bracketed paste ve kaçışlar dışında Enter var. */
export function gonderenGirdi(veri: string): boolean {
  return veri.replace(KACIS_DIZILERI, '').includes('\r');
}

/**
 * Onay sonrası çıktı kanıtı (A0 ölçümü, CLI 2.1.330): onayı bildiren kanca yok. Diyalog beklerken PTY ~0,6 sn'de
 * bir ~40 B'lık kare basar (≤ 110 B/sn; Remote Control bağlıyken de 40–82 B/sn); onaydan sonra araç koşarken
 * 370–560 B/sn akar; retten sonra 0 B/sn. PR anından (susturmadan sonra) sayılan art arda bu kadar TAMAMLANMIŞ
 * 1 sn'lik pencerenin her biri eşiği aşarsa bölüm çözülür; karar son pencere bitince ilk çıktıda verilir.
 */
export const CIKTI_ESIK_BAYT = 200;
export const CIKTI_ARDISIK_SANIYE = 3;
export const CIKTI_SUSTUR_MS = 1000;

/** Çıktı kanıtı alanları (mobilDurum canlı kaydı). */
export interface CiktiKaniti { pencereBas: number; pencere: number; pencereBayt: number; ardisik: number }

/** Kanıtı sıfırlar; pencereler `bas` anından başlar, öncesindeki çıktı sayılmaz. */
export function kanitSifirla(k: CiktiKaniti, bas: number): void {
  k.pencereBas = bas;
  k.pencere = -1;
  k.pencereBayt = 0;
  k.ardisik = 0;
}

/** Sarmalayıcının beslediği hedef (TerminalMobilDurumu). */
export interface CiktiHedefi {
  cikti(termId: string, bayt: number, veri?: string | Uint8Array): void;
  boyut(termId: string, sutun?: number): void;
}

/** PTY'yi sarar: çıktı (sayı + RC adresi taraması) ve boyut değişimi telefon durumuna gider; davranış aynen geçer. */
export function ciktiKanitiSarmala(p: PtySureci, termId: string, hedef: CiktiHedefi): PtySureci {
  return {
    pid: p.pid,
    onData: (f) => p.onData((veri) => {
      try { hedef.cikti(termId, typeof veri === 'string' ? Buffer.byteLength(veri) : veri.byteLength, veri); } catch { /* akışı bozmaz */ }
      f(veri);
    }),
    onExit: (f) => p.onExit(f),
    pause: () => { p.pause(); },
    resume: () => { p.resume(); },
    write: (v) => { p.write(v); },
    resize: (c, r) => {
      try { hedef.boyut(termId, c); } catch { /* akışı bozmaz */ }
      p.resize(c, r);
    },
    kill: (s) => { p.kill(s); },
  };
}
