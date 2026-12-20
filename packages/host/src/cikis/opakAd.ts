// Kayıt modunda kullanıcı tanımlı serbest kimlikler (hesap, rutin, çalışan, MCP sunucu adı) için kararlı
// opak takma ad (lead kararı, W10a). Sözlükte anahtar olan kimlik ham kalır (çıkıştaki sunum() takma adına
// çevirir); sözlük dışı kimlik fail-closed `hesap-1` biçimine iner. Biçim sözleşmelerin kimlik desenine
// (`^[A-Za-z0-9][A-Za-z0-9._-]*$`) uyar; aynı gerçek kimlik host ömrü boyunca aynı takma adı alır.
import type { TakmaAdlar } from './kayitModu.js';

// Sahne türleri (`kurum`, `oda`, `proje`) contracts `SahneKimlikTuru` ile aynıdır.
export type OpakTur = 'hesap' | 'rutin' | 'calisan' | 'mcp' | 'kurum' | 'oda' | 'proje';

/** Tür başına üst sınır; aşılırsa numarasız genel ad döner (bellek sınırlı, yine opak). */
const TUR_SINIRI = 10_000;

export class OpakAdlar {
  readonly #haritalar = new Map<OpakTur, Map<string, string>>();

  /** Gerçek kimliğin takma adı; sözlükte anahtarsa (sunum çevirecek) olduğu gibi döner. */
  ad(tur: OpakTur, gercek: string, sozluk: TakmaAdlar | null): string {
    if (sozluk !== null && Object.hasOwn(sozluk, gercek)) return gercek;
    return this.opak(tur, gercek);
  }

  /** Sözlüğe bakmadan opak takma ad (sözlük eşleşmesine çağıran karar verdi). */
  opak(tur: OpakTur, gercek: string): string {
    let harita = this.#haritalar.get(tur);
    if (harita === undefined) {
      harita = new Map();
      this.#haritalar.set(tur, harita);
    }
    const var_ = harita.get(gercek);
    if (var_ !== undefined) return var_;
    if (harita.size >= TUR_SINIRI) return tur;
    const takma = `${tur}-${harita.size + 1}`;
    harita.set(gercek, takma);
    return takma;
  }

  /** Takma addan gerçek kimlik (ters eşleme); bu örnek vermediyse undefined. */
  coz(tur: OpakTur, takma: string): string | undefined {
    for (const [gercek, t] of this.#haritalar.get(tur) ?? []) if (t === takma) return gercek;
    return undefined;
  }
}
