// Ayrık pencere: `terminalSec` itmesi tembel kök yüklenmeden gelirse kaybolmasın; giriş erken abone olur, son termId'yi tutar.
import type { OfisKoprusu } from '../../ortak/kopru.js';

type Dinleyici = (termId: string) => void;

interface Tampon {
  son: string | null;
  readonly dinleyiciler: Set<Dinleyici>;
}

let tampon: Tampon | null = null;

/** Girişte (main.tsx) bir kez çağrılır; dinleyici yokken gelen son termId saklanır. */
export function terminalSecTamponla(kopru: OfisKoprusu): void {
  if (tampon !== null || kopru.terminalSecDinle === undefined) return;
  const t: Tampon = { son: null, dinleyiciler: new Set() };
  tampon = t;
  kopru.terminalSecDinle((termId) => {
    if (t.dinleyiciler.size === 0) t.son = termId;
    else for (const cb of t.dinleyiciler) cb(termId);
  });
}

/** Tampon kuruluysa önce bekleyen termId verilir; kurulu değilse (testler) doğrudan köprüye abone olunur. */
export function terminalSecDinle(kopru: OfisKoprusu, cb: Dinleyici): () => void {
  const t = tampon;
  if (t === null) return kopru.terminalSecDinle?.(cb) ?? (() => undefined);
  t.dinleyiciler.add(cb);
  if (t.son !== null) {
    const termId = t.son;
    t.son = null;
    cb(termId);
  }
  return () => void t.dinleyiciler.delete(cb);
}

/** Yalnız testler: modül durumunu sıfırlar. */
export function terminalSecTamponuSifirla(): void {
  tampon = null;
}
