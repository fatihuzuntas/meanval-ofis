// Ekran başı arama: Türkçe küçük harf, aksan katlama (İ/ı dahil), çok sözcüklü VE eşleşme. Saf; DOM yok.
const HARITA: Readonly<Record<string, string>> = { ı: 'i', ğ: 'g', ü: 'u', ş: 's', ö: 'o', ç: 'c', â: 'a', î: 'i', û: 'u' };

/** `İ` → i, `I`/`ı` → i; kalan aksanlar ASCII'ye; küçük harf. Aranan ve alan aynı biçime katlanır. */
export function aramaKatla(metin: string): string {
  return metin
    .replace(/İ/g, 'i')
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[ığüşöçâîû]/g, (h) => HARITA[h] ?? h);
}

export function aramaSozcukleri(sorgu: string): string[] {
  return aramaKatla(sorgu).split(/\s+/).filter((t) => t !== '');
}

export type AramaAlani = string | number | null | undefined;

/** Tüm sözcükler (sırasız) alanların birleşiminde alt dize olarak geçmeli; boş sorgu her şeyi eşler. */
export function aramaEslesir(sorgu: string | readonly string[], alanlar: readonly AramaAlani[]): boolean {
  const sozcukler = typeof sorgu === 'string' ? aramaSozcukleri(sorgu) : sorgu;
  if (sozcukler.length === 0) return true;
  const saman = aramaKatla(alanlar.filter((a) => a !== null && a !== undefined && a !== '').join(' '));
  return sozcukler.every((t) => saman.includes(t));
}

/** Sorguya uyan öğeler; sorgu boşsa aynı dizi döner. */
export function aramaSuz<T>(liste: readonly T[], sorgu: string, alanlar: (oge: T) => readonly AramaAlani[]): readonly T[] {
  const sozcukler = aramaSozcukleri(sorgu);
  return sozcukler.length === 0 ? liste : liste.filter((o) => aramaEslesir(sozcukler, alanlar(o)));
}

export const aramaAktifMi = (sorgu: string): boolean => aramaSozcukleri(sorgu).length > 0;
