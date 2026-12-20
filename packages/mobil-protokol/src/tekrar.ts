// Tekrar oynatma koruması (mobil-uygulama §4): id ve (gonderen, sira) bitis + 1 gün saklanır.
import { TEKRAR_SAKLAMA_EK_MS } from './ttl.js';

type BelkiSoz<T> = T | Promise<T>;

/** Host SQLite ile, PWA IndexedDB ile uygular; yöntemler eşzamanlı ya da Promise dönebilir. */
export interface TekrarDeposu {
  gorulduMu(id: string): BelkiSoz<boolean>;
  /** Bu (gonderen, sira) çiftini kullanan zarf id'si; yoksa null. */
  siraVarMi(gonderen: string, sira: number): BelkiSoz<string | null>;
  /** `saklaBitis`e (zarf bitis + 1 gün) kadar saklar. */
  kaydet(id: string, gonderen: string, sira: number, saklaBitis: number): BelkiSoz<void>;
  temizle(simdi: number): BelkiSoz<void>;
}

export type TekrarSonucu = 'yeni' | 'ayni' | 'tekrar';
type TekrarBasligi = { id: string; gonderen: string; sira: number; bitis: number };

/** 'ayni': aynı id işlendi (işleme, ama teslim et); 'tekrar': farklı id aynı (gonderen, sira) → reddet. */
export async function tekrarDenetle(depo: TekrarDeposu, baslik: TekrarBasligi): Promise<TekrarSonucu> {
  if (await depo.gorulduMu(baslik.id)) return 'ayni';
  const mevcut = await depo.siraVarMi(baslik.gonderen, baslik.sira);
  if (mevcut !== null && mevcut !== baslik.id) return 'tekrar';
  return 'yeni';
}

export async function tekrarKaydet(depo: TekrarDeposu, baslik: TekrarBasligi): Promise<void> {
  await depo.kaydet(baslik.id, baslik.gonderen, baslik.sira, baslik.bitis + TEKRAR_SAKLAMA_EK_MS);
}

/** Bellek içi depo (testler ve röle dışı kısa ömürlü kullanım). */
export class BellekTekrarDeposu implements TekrarDeposu {
  private readonly idler = new Map<string, { gonderen: string; sira: number; saklaBitis: number }>();
  private readonly siralar = new Map<string, string>();

  private static siraAnahtari(gonderen: string, sira: number): string {
    return `${gonderen}\u0000${sira}`;
  }

  gorulduMu(id: string): boolean {
    return this.idler.has(id);
  }

  siraVarMi(gonderen: string, sira: number): string | null {
    return this.siralar.get(BellekTekrarDeposu.siraAnahtari(gonderen, sira)) ?? null;
  }

  kaydet(id: string, gonderen: string, sira: number, saklaBitis: number): void {
    this.idler.set(id, { gonderen, sira, saklaBitis });
    this.siralar.set(BellekTekrarDeposu.siraAnahtari(gonderen, sira), id);
  }

  temizle(simdi: number): void {
    for (const [id, kayit] of this.idler) {
      if (kayit.saklaBitis >= simdi) continue;
      this.idler.delete(id);
      const anahtar = BellekTekrarDeposu.siraAnahtari(kayit.gonderen, kayit.sira);
      if (this.siralar.get(anahtar) === id) this.siralar.delete(anahtar);
    }
  }

  get boyut(): number {
    return this.idler.size;
  }
}
