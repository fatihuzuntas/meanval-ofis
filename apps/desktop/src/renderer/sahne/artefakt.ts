// Resim çıktısı önizlemesi (plan §16 M4 kabul 4, §23.4): `artifact.created` (resim/svg) üreten karakterin
// üstünde kısa süre küçük resimli hap. Küçük resim prosedüreldir (renk tonu çıktı kimliğinden); renderer dosya
// içeriği okumaz, kayıt modunda da ad/yol göstermez. Three'siz (yalnız nokta tipi).
import type { Efekt } from '@ofis/sahne-model';
import type { NoktaEki } from './mantik/etiket.js';
import { kimlikHash } from './mantik/renk.js';

/** Önizleme sahne saatinde bu kadar görünür. */
export const ARTEFAKT_MS = 12_000;
/** Aynı anda en çok bu kadar önizleme (etiket bütçesi). */
const EN_COK = 4;

interface Onizleme {
  readonly artifactId: string;
  readonly kind: string;
  readonly bitis: number;
}

export class ArtefaktOnizlemeleri {
  readonly #harita = new Map<string, Onizleme>();

  get sayi(): number {
    return this.#harita.size;
  }

  ekle(e: Extract<Efekt, { tur: 'artefakt' }>, saat: number): void {
    this.#harita.delete(e.karakterId);
    this.#harita.set(e.karakterId, { artifactId: e.artifactId, kind: e.kind, bitis: saat + ARTEFAKT_MS });
    while (this.#harita.size > EN_COK) {
      const ilk = this.#harita.keys().next().value;
      if (ilk === undefined) break;
      this.#harita.delete(ilk);
    }
  }

  sureDoldu(saat: number): void {
    for (const [id, o] of this.#harita) if (saat >= o.bitis) this.#harita.delete(id);
  }

  temizle(): void {
    this.#harita.clear();
  }

  /** Görünen karakterin başının üstünde hap; çizilmeyen karakterin önizlemesi çıkmaz. */
  ekler(bas: ReadonlyMap<string, { readonly x: number; readonly y: number; readonly z: number }>): NoktaEki[] {
    const sonuc: NoktaEki[] = [];
    for (const [id, o] of this.#harita) {
      const n = bas.get(id);
      if (!n) continue;
      sonuc.push({
        anahtar: `a:${id}`, tur: 'artefakt', metin: o.kind === 'svg' ? 'SVG çıktısı' : 'Resim çıktısı',
        x: n.x, y: n.y + 0.85, z: n.z, onizleme: kimlikHash(o.artifactId || id) % 360,
      });
    }
    return sonuc;
  }
}
