// Paylaşım adresi yalnız düzenlenebilir taslağa dönüşür.
export const PAYLASIM_YOLU = '/paylas';
export const IS_METNI_EN_COK = 20_000;

export function paylasimMetniniAl(
  konum: { pathname: string; search: string },
  gecmis: { replaceState(veri: unknown, baslik: string, url: string): void },
): string | null {
  if (konum.pathname !== PAYLASIM_YOLU) return null;
  const sorgu = new URLSearchParams(konum.search);
  gecmis.replaceState({ ekran: 'isver' }, '', '/');
  const alanlar = ['title', 'text', 'url'].map((ad) => sorgu.get(ad)?.trim() ?? '').filter((metin) => metin !== '');
  return [...new Set(alanlar)].join('\n\n').slice(0, IS_METNI_EN_COK) || null;
}
