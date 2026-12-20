// xterm kabının giriş olayları: Cmd+V görseli ve dosya bırakma (xtermBagla'dan ayrıldı; oradan yeniden dışa aktarılır).
import type { TerminalBaglantisi } from './xtermBagla.js';

const gorselMi = (f: File) => f.type.startsWith('image/');

// Cmd+V görseli ve dosya bırakma. Ctrl+V doğrudan PTY'ye gider. Kabukta (ek yok) görsel de yol olarak yapışır.
export function girisOlaylariniBagla(
  kap: HTMLElement, b: TerminalBaglantisi, dosyaYolu?: (f: File) => string, kabuk = false,
): () => void {
  const yapistir = (e: ClipboardEvent) => {
    const gorseller = Array.from(e.clipboardData?.files ?? []).filter(gorselMi);
    if (kabuk || gorseller.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    for (const f of gorseller) void b.gorselEkle(f);
  };
  const dosyaVar = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const uzerinde = (e: DragEvent) => {
    if (!dosyaVar(e)) return;
    e.preventDefault();
    if (e.dataTransfer !== null) e.dataTransfer.dropEffect = 'copy';
  };
  const birak = (e: DragEvent) => {
    if (!dosyaVar(e)) return;
    e.preventDefault();
    e.stopPropagation();
    for (const f of Array.from(e.dataTransfer?.files ?? [])) {
      if (gorselMi(f) && !kabuk) void b.gorselEkle(f);
      else b.yolYapistir(dosyaYolu?.(f) ?? '');
    }
  };
  kap.addEventListener('paste', yapistir, true);
  kap.addEventListener('dragover', uzerinde);
  kap.addEventListener('drop', birak);
  return () => {
    kap.removeEventListener('paste', yapistir, true);
    kap.removeEventListener('dragover', uzerinde);
    kap.removeEventListener('drop', birak);
  };
}
