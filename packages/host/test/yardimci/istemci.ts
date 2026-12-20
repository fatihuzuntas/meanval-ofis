// Test istemcisi: NDJSON satırlarını toplar, kapanışı izler.
import { connect, type Socket } from 'node:net';

export class Istemci {
  readonly satirlar: unknown[] = [];
  kapali = false;
  #tampon = '';
  #bekleyenler: (() => void)[] = [];

  private constructor(readonly soket: Socket) {
    soket.setEncoding('utf8');
    soket.on('data', (veri: string) => {
      this.#tampon += veri;
      let i = this.#tampon.indexOf('\n');
      while (i !== -1) {
        this.satirlar.push(JSON.parse(this.#tampon.slice(0, i)));
        this.#tampon = this.#tampon.slice(i + 1);
        i = this.#tampon.indexOf('\n');
      }
      this.#uyandir();
    });
    soket.on('error', () => undefined);
    soket.on('close', () => {
      this.kapali = true;
      this.#uyandir();
    });
  }

  static ac(yol: string): Promise<Istemci> {
    return new Promise((coz, reddet) => {
      const s = connect(yol, () => coz(new Istemci(s)));
      s.once('error', reddet);
    });
  }

  gonder(deger: unknown): void {
    this.soket.write(typeof deger === 'string' ? deger : `${JSON.stringify(deger)}\n`);
  }

  /** `n` satır gelene ya da bağlantı kapanana dek bekler. */
  async bekle(n: number): Promise<unknown[]> {
    while (this.satirlar.length < n && !this.kapali) {
      await new Promise<void>((coz) => this.#bekleyenler.push(coz));
    }
    return this.satirlar;
  }

  /** Koşulu sağlayan satır gelene dek bekler. */
  async bul(kosul: (satir: unknown) => boolean): Promise<unknown> {
    for (;;) {
      const bulunan = this.satirlar.find(kosul);
      if (bulunan !== undefined) return bulunan;
      if (this.kapali) throw new Error('Bağlantı kapandı; satır gelmedi');
      await new Promise<void>((coz) => this.#bekleyenler.push(coz));
    }
  }

  async kapanmayiBekle(): Promise<void> {
    while (!this.kapali) await new Promise<void>((coz) => this.#bekleyenler.push(coz));
  }

  #uyandir(): void {
    for (const fn of this.#bekleyenler.splice(0)) fn();
  }
}

/** Kimliği verilen yanıtı (id alanı eşleşen satırı) döndürür. */
export function idIle(id: string | null): (satir: unknown) => boolean {
  return (s) => typeof s === 'object' && s !== null && 'id' in s && (s as { id: unknown }).id === id;
}
