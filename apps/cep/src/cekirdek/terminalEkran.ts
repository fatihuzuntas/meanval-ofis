// Gömülü terminal ekranı (Cep): Mac'in canlı `terminal.ekran` yükleri termId başına yalnız bellekte tutulur;
// IndexedDB'ye ve önbelleğe yazılmaz, kayıt modu açılınca silinir (isleyici.ts).
import type { TerminalEkranYuku } from '@ofis/mobil-protokol';

export class TerminalEkranDeposu {
  private readonly ekranlar = new Map<string, TerminalEkranYuku>();
  private readonly dinleyiciler = new Set<() => void>();

  readonly abone = (fn: () => void): (() => void) => {
    this.dinleyiciler.add(fn);
    return () => this.dinleyiciler.delete(fn);
  };

  readonly al = (termId: string): TerminalEkranYuku | undefined => this.ekranlar.get(termId);

  /** Sırası bozulmuş eski ekran yenisini ezmez. */
  yaz(y: TerminalEkranYuku): void {
    const onceki = this.ekranlar.get(y.termId);
    if (onceki !== undefined && onceki.zaman > y.zaman) return;
    this.ekranlar.set(y.termId, y);
    this.bildir();
  }

  temizle(): void {
    if (this.ekranlar.size === 0) return;
    this.ekranlar.clear();
    this.bildir();
  }

  private bildir(): void {
    for (const d of this.dinleyiciler) d();
  }
}
