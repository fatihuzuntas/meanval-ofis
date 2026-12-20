// Defter sorgusu: Türkçe büyük/küçük harf ve aksan katlama, çok sözcüklü VE eşleşmesi.
import type { DefterSatiri } from '@ofis/contracts';

const TR_HARFLER: Record<string, string> = { ı: 'i', ğ: 'g', ü: 'u', ş: 's', ö: 'o', ç: 'c' };

/** `İ`/`I`/`ı` → i; aksanlar ASCII'ye; küçük harf. */
export function katla(metin: string): string {
  return metin
    .replace(/İ/g, 'i')
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[ığüşöç]/g, (h) => TR_HARFLER[h] ?? h);
}

function degerler(v: unknown, cikti: string[]): void {
  if (typeof v === 'string') cikti.push(v);
  else if (typeof v === 'number') cikti.push(String(v));
  else if (Array.isArray(v)) for (const e of v) degerler(e, cikti);
  else if (v !== null && typeof v === 'object') for (const e of Object.values(v)) degerler(e, cikti);
}

/** Başlık + tür + içeriğin tüm metin/sayı değerleri. */
function samanlik(s: DefterSatiri): string {
  const parcalar: string[] = [s.icerik.tur];
  if (s.baslik !== null) parcalar.push(s.baslik);
  degerler(s.icerik, parcalar);
  return katla(parcalar.join(' '));
}

export function sorguSozcukleri(sorgu: string | undefined): string[] {
  return katla(sorgu ?? '').split(/\s+/).filter((t) => t !== '');
}

export function sorguyaUyar(s: DefterSatiri, sozcukler: readonly string[]): boolean {
  if (sozcukler.length === 0) return true;
  const sa = samanlik(s);
  return sozcukler.every((t) => sa.includes(t));
}
