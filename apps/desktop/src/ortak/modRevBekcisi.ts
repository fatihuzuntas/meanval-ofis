// Kayıt modu revizyon bekçisi (v4 §28.4):
// daha yeni bir `modRev` görüldükten sonra eski `modRev`'li geç yanıtları ve olayları reddeder.

export class ModRevBekcisi {
  #enYuksekRev = -1;

  get guncelRev(): number {
    return this.#enYuksekRev;
  }

  /** Geçerli ve güncel (veya daha yeni) revizyonsa kabul eder; eski revizyonu reddeder. */
  kabulEt(modRev: number): boolean {
    if (!Number.isSafeInteger(modRev) || modRev < 0) return false;
    if (modRev < this.#enYuksekRev) return false;
    this.#enYuksekRev = modRev;
    return true;
  }

  /** Bağlantı yenilendiğinde revizyon eşleşmesini sıfırlar. */
  sifirla(): void {
    this.#enYuksekRev = -1;
  }
}
