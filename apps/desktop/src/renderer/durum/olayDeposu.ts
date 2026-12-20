// Host olay akışının renderer tarafı tamponu. Tek abonelik; sekmeler buradan dinler.
import type { GmSonucu, KayitliOlay } from '@ofis/contracts';
import type { Uzlastirma } from './uzlastirma.js';

export type SakliGmPlani = Extract<GmSonucu, { tur: 'gorev' }>;

const TAMPON_SINIRI = 500;

export class OlayDeposu {
  #olaylar: KayitliOlay[] = [];
  #surum = 0;
  #uzlastirma: Uzlastirma | null = null;
  #planlar = new Map<string, SakliGmPlani>();
  readonly #dinleyiciler = new Set<(olay: KayitliOlay) => void>();
  readonly #surumDinleyicileri = new Set<() => void>();

  get surum(): number {
    return this.#surum;
  }

  get olaylar(): readonly KayitliOlay[] {
    return this.#olaylar;
  }

  /** Host'tan alınan kalıcı durum görüntüsü; `temizle()` ile düşer. */
  get uzlastirma(): Uzlastirma | null {
    return this.#uzlastirma;
  }

  /** Composer veya Görevler sekmesinden dönen GM plan özetleri (d7 Gorevler.tsx:35). */
  get planlar(): ReadonlyMap<string, SakliGmPlani> {
    return this.#planlar;
  }

  planEkle(plan: SakliGmPlani): void {
    const yeni = new Map(this.#planlar);
    yeni.set(plan.gorevId, plan);
    this.#planlar = yeni;
    this.#surum += 1;
    for (const cb of this.#surumDinleyicileri) cb();
  }

  uzlastirmaAyarla(u: Uzlastirma): void {
    this.#uzlastirma = u;
    this.#surum += 1;
    for (const cb of this.#surumDinleyicileri) cb();
  }

  ekle(olay: KayitliOlay): void {
    if (this.#olaylar.some((o) => o.id === olay.id)) return;
    this.#olaylar = [...this.#olaylar, olay].sort((a, b) => a.id - b.id).slice(-TAMPON_SINIRI);
    this.#surum += 1;
    for (const cb of this.#surumDinleyicileri) cb();
    for (const cb of this.#dinleyiciler) cb(olay);
  }

  /** Bağlantı yenilenince ya da kayıt modu değişince tamponu boşaltır. */
  temizle(): void {
    this.#olaylar = [];
    this.#uzlastirma = null;
    this.#planlar = new Map();
    this.#surum += 1;
    for (const cb of this.#surumDinleyicileri) cb();
  }

  dinle(cb: (olay: KayitliOlay) => void): () => void {
    this.#dinleyiciler.add(cb);
    return () => void this.#dinleyiciler.delete(cb);
  }

  /** `useSyncExternalStore` abonesi. */
  surumAbonesi = (cb: () => void): (() => void) => {
    this.#surumDinleyicileri.add(cb);
    return () => void this.#surumDinleyicileri.delete(cb);
  };
}
