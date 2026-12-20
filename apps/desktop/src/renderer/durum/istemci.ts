// `window.ofis.cagir` sarmalayıcısı: kayıt modu revizyon bekçisi (v4 §28.4) ve şema doğrulaması.
// Eski `modRev`'li yanıt atılır (null döner); yeni revizyon görülünce dinleyiciler uyarılır.
import type { OfisKoprusu } from '../../ortak/kopru.js';
import { ModRevBekcisi } from '../../ortak/modRevBekcisi.js';
import { hataKoduMetni } from './hataMetinleri.js';

/** Zod şemalarının yapısal alt kümesi (renderer zod'a doğrudan bağımlı değil). */
export interface Sema<T> {
  safeParse(deger: unknown): { success: true; data: T } | { success: false };
}

export type Sonuc<T> = { ok: true; veri: T } | { ok: false; kod: string; mesaj: string };

export class RpcIstemcisi {
  readonly #bekci = new ModRevBekcisi();
  readonly #dinleyiciler = new Set<(modRev: number) => void>();

  constructor(private readonly kopru: Pick<OfisKoprusu, 'cagir'>) {}

  get modRev(): number {
    return this.#bekci.guncelRev;
  }

  /** Revizyon ARTTIĞINDA çağrılır (ilk görülen değer artış sayılmaz). */
  modRevDinle(cb: (modRev: number) => void): () => void {
    this.#dinleyiciler.add(cb);
    return () => void this.#dinleyiciler.delete(cb);
  }

  /** Olay ve yanıtlar için ortak kapı; false → eski revizyon, at. */
  kabulEt(modRev: number): boolean {
    const onceki = this.#bekci.guncelRev;
    if (!this.#bekci.kabulEt(modRev)) return false;
    if (onceki >= 0 && modRev > onceki) for (const cb of this.#dinleyiciler) cb(modRev);
    return true;
  }

  sifirla(): void {
    this.#bekci.sifirla();
  }

  /** `null` → yanıt eski revizyondandı, yok sayılmalı. */
  async cagir<T>(method: string, params: unknown, sema: Sema<T>): Promise<Sonuc<T> | null> {
    return this.cagirHam(method, params, sema);
  }

  /** Küçük, şemasız sonuçlar için: sonuç `unknown` döner, çağıran daraltır. */
  cagirDaralt(method: string, params: unknown): Promise<Sonuc<unknown> | null> {
    return this.cagirHam(method, params, { safeParse: (d) => ({ success: true, data: d }) });
  }

  async cagirHam<T>(method: string, params: unknown, sema: Sema<T>): Promise<Sonuc<T> | null> {
    let sonuc;
    try {
      sonuc = await this.kopru.cagir(method, params);
    } catch (e) {
      return { ok: false, kod: 'kopru_hatasi', mesaj: e instanceof Error ? e.message : 'Köprü hatası' };
    }
    if (sonuc.modRev !== undefined && !this.kabulEt(sonuc.modRev)) return null;
    if (!sonuc.ok) return { ok: false, kod: sonuc.hata.kod, mesaj: sonuc.hata.mesaj };
    const ayrisan = sema.safeParse(sonuc.result);
    if (!ayrisan.success) return { ok: false, kod: 'yanit_gecersiz', mesaj: `${method} yanıtı beklenen biçimde değil` };
    return { ok: true, veri: ayrisan.data };
  }
}

/** Bilinen kodda Türkçe metin, değilse host mesajı; ham kod kullanıcıya gösterilmez (canlı 5 bulgu 10). */
export function hataMetni(s: { kod: string; mesaj: string }): string {
  return hataKoduMetni(s.kod) ?? s.mesaj;
}
