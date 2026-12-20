import type { ClaudeKullaniciMesaji } from './sdk.js';

function kullaniciMesaji(metin: string): ClaudeKullaniciMesaji {
  return { type: 'user', message: { role: 'user', content: metin }, parent_tool_use_id: null };
}

/**
 * Claude akış girdisi: SDK çektikçe kullanıcı mesajı verir (spike 09 §11.4). Zamanlayıcı yok; `kapat()` ya da
 * abort sinyaliyle biter. Bekletilen mesaj (yumuşak kesme yönlendirmesi) `birak()` çağrılana dek SDK'ya gitmez.
 */
export class GirdiKuyrugu implements AsyncIterable<ClaudeKullaniciMesaji> {
  readonly #bekleyen: string[] = [];
  #bekletilen: string | undefined;
  #uyan: (() => void) | undefined;
  #kapandi = false;
  /** Kabul edilen mesaj sayısı (bekletilen, bırakılınca sayılır): her mesaj ayrı tur ve ayrı result açar. */
  eklenen = 0;

  constructor(private readonly sinyal: AbortSignal) {
    sinyal.addEventListener('abort', () => this.#uyandir(), { once: true });
  }

  get acik(): boolean {
    return !this.#kapandi && !this.sinyal.aborted;
  }

  ekle(metin: string): 'iletildi' | 'kapali' {
    if (!this.acik) return 'kapali';
    this.#bekleyen.push(metin);
    this.eklenen += 1;
    this.#uyandir();
    return 'iletildi';
  }

  /** Tek mesajı `birak()`'a dek tutar; girdi kapalıysa ya da zaten bekletilen varsa false. */
  beklet(metin: string): boolean {
    if (!this.acik || this.#bekletilen !== undefined) return false;
    this.#bekletilen = metin;
    return true;
  }

  /** Bekletileni kuyruğa verir; girdi kapalıysa 'kapali'. */
  birak(): 'iletildi' | 'kapali' | 'yok' {
    const metin = this.#bekletilen;
    this.#bekletilen = undefined;
    return metin === undefined ? 'yok' : this.ekle(metin);
  }

  bekletileniAt(): void {
    this.#bekletilen = undefined;
  }

  /** Sonraki `ekle` 'kapali' döner; kuyruktaki mesajlar verildikten sonra iterator biter. */
  kapat(): void {
    this.#kapandi = true;
    this.#bekletilen = undefined;
    this.#uyandir();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<ClaudeKullaniciMesaji> {
    while (!this.sinyal.aborted) {
      const metin = this.#bekleyen.shift();
      if (metin !== undefined) {
        yield kullaniciMesaji(metin);
        continue;
      }
      if (this.#kapandi) return;
      await new Promise<void>(coz => {
        this.#uyan = coz;
      });
      this.#uyan = undefined;
    }
  }

  #uyandir(): void {
    this.#uyan?.();
  }
}
