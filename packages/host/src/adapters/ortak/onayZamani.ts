/** Birden fazla onay beklerken yalnız son karar saati yeniden başlatır. */
export class OnayZamani {
  readonly #bekleyenler = new Set<string>();
  readonly #toplam: number;
  #sure: number;
  #baslangic = 0;
  #sayac: NodeJS.Timeout | undefined;
  #kapali = false;

  constructor(ms: number, private readonly doldu: () => void) {
    this.#toplam = Math.min(ms, 2_147_483_647);
    this.#sure = this.#toplam;
    this.#baslat();
  }

  #baslat(): void {
    this.#baslangic = performance.now();
    this.#sayac = setTimeout(() => {
      this.kapat();
      this.doldu();
    }, this.#sure);
    this.#sayac.unref();
  }

  bekle(id: string, bekliyor: boolean): void {
    if (this.#kapali) return;
    if (bekliyor) {
      if (this.#bekleyenler.size === 0) {
        clearTimeout(this.#sayac);
        this.#sure = Math.max(0, this.#sure - (performance.now() - this.#baslangic));
      }
      this.#bekleyenler.add(id);
    } else if (this.#bekleyenler.delete(id) && this.#bekleyenler.size === 0) {
      this.#baslat();
    }
  }

  /** Süreyi baştan başlatır (yönlendirilen tur taze süre alır); onay beklerken sayaç durur kalır. */
  yenile(): void {
    if (this.#kapali) return;
    clearTimeout(this.#sayac);
    this.#sure = this.#toplam;
    if (this.#bekleyenler.size === 0) this.#baslat();
  }

  kapat(): void {
    this.#kapali = true;
    clearTimeout(this.#sayac);
    this.#bekleyenler.clear();
  }
}
