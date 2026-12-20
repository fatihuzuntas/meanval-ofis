// İstek ve el sıkışma satırlarının ayrıştırılması (sunucudan bağımsız, saf fonksiyonlar).
import { IstekSemasi, MetodSemasi, type Istek } from '@ofis/contracts';

export type DogrulamaSonucu =
  | { tur: 'gecerli'; istek: Istek }
  | { tur: 'bilinmeyen' | 'gecersiz'; id: string | null };

/**
 * İsteği contracts `IstekSemasi` ile doğrular. Metot adı sözleşmede yoksa
 * `bilinmeyen`, biçim bozuksa `gecersiz`; kimlik okunamazsa `id: null`.
 */
export function istekDogrula(deger: unknown): DogrulamaSonucu {
  const sonuc = IstekSemasi.safeParse(deger);
  if (sonuc.success) return { tur: 'gecerli', istek: sonuc.data };
  const hamId = nesneMi(deger) ? deger['id'] : undefined;
  const id = typeof hamId === 'string' && hamId.length > 0 && hamId.length <= 200 ? hamId : null;
  if (nesneMi(deger) && typeof deger['method'] === 'string' && !MetodSemasi.safeParse(deger['method']).success) {
    return { tur: 'bilinmeyen', id };
  }
  return { tur: 'gecersiz', id };
}

export function jsonCoz(satir: string): unknown {
  try {
    return JSON.parse(satir) as unknown;
  } catch {
    return undefined;
  }
}

export function nesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}
