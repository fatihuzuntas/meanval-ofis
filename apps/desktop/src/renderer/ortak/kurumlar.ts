// Kurum seçici verisi (v4 §26.6). Renderer yalnız kurum KİMLİĞİ gönderir.
// Host henüz kurum listesi döndürmediği için tohum liste (yalnız Meanval + Kişisel) + verideki ek kimlikler kullanılır.

export const TUMU = 'tumu';

export interface KurumBilgisi {
  readonly id: string;
  readonly ad: string;
  readonly renk: string;
}

export const VARSAYILAN_KURUMLAR: readonly KurumBilgisi[] = [
  { id: 'meanval', ad: 'Meanval', renk: '#2F80ED' },
  { id: 'kisisel', ad: 'Kişisel', renk: '#56CCF2' },
];

export const BILINMEYEN_KURUM_RENGI = '#8a8f98';

/** Sahne yerleşim girdisinden gelen kurum (ofis.yaml sırası ve rengi); renk yoksa nötr gri. */
export interface YamlKurumu {
  readonly id: string;
  readonly ad: string;
  readonly renk?: string | undefined;
}

/**
 * Seçici kurumları. `yaml` verilmişse (doğrulanmış normal mod) ofis.yaml sırası ve rengi esastır; verideki ek kimlikler
 * (proje panosu, vade) sona eklenir. `yaml` yoksa (bağlantı/mod doğrulanana dek, kayıt modu) yalnız tohum liste + ekler.
 */
export function kurumListesi(ekler: ReadonlyMap<string, string>, yaml?: readonly YamlKurumu[]): KurumBilgisi[] {
  const liste: KurumBilgisi[] = yaml !== undefined && yaml.length > 0
    ? yaml.map((k) => ({ id: k.id, ad: k.ad, renk: k.renk ?? VARSAYILAN_KURUMLAR.find((v) => v.id === k.id)?.renk ?? BILINMEYEN_KURUM_RENGI }))
    : [...VARSAYILAN_KURUMLAR];
  for (const [id, ad] of ekler) {
    if (!liste.some((k) => k.id === id)) liste.push({ id, ad, renk: BILINMEYEN_KURUM_RENGI });
  }
  return liste;
}

export function kurumAdi(kurumlar: readonly KurumBilgisi[], id: string): string {
  return kurumlar.find((k) => k.id === id)?.ad ?? id;
}

interface TusOlayi {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/** ⌘1–⌘6: sıfır tabanlı kısayol dizini (0 = Tümü) ya da null. */
export function kurumKisayolu(e: TusOlayi): number | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return null;
  if (!/^[1-6]$/.test(e.key)) return null;
  return Number(e.key) - 1;
}

/** Seçici sırası: Tümü + kurumlar. */
export function secimKimlikleri(kurumlar: readonly KurumBilgisi[]): string[] {
  return [TUMU, ...kurumlar.map((k) => k.id)];
}
