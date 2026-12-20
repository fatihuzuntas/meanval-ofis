// "Ajan koşarken host o depoda git çalıştırmaz" (plan §7.4): yazan koşusu süren depoların kaydı.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export class HostGitYasakHatasi extends Error {
  constructor() {
    super('Bu depoda ajan koşusu sürüyor; host git çalıştırmaz');
    this.name = 'HostGitYasakHatasi';
  }
}

function anahtar(depo: string): string {
  try {
    return realpathSync(depo);
  } catch {
    return resolve(depo);
  }
}

export class DepoBekcisi {
  readonly #kosular = new Map<string, Set<string>>();

  kosuBasladi(depo: string, runId: string): void {
    const a = anahtar(depo);
    const kume = this.#kosular.get(a) ?? new Set<string>();
    kume.add(runId);
    this.#kosular.set(a, kume);
  }

  kosuBitti(depo: string, runId: string): void {
    const a = anahtar(depo);
    const kume = this.#kosular.get(a);
    if (kume === undefined) return;
    kume.delete(runId);
    if (kume.size === 0) this.#kosular.delete(a);
  }

  mesgulMu(depo: string): boolean {
    return this.#kosular.has(anahtar(depo));
  }

  /** Koşu sürüyorsa `HostGitYasakHatasi` fırlatır. */
  dogrula(depo: string): void {
    if (this.mesgulMu(depo)) throw new HostGitYasakHatasi();
  }
}
