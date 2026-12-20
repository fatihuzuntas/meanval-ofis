// TCMB gösterge kurları bülteni: arşiv adresi ve XML çözümü. Yalnız Döviz Satış (`ForexSelling`), birim 1 olan
// USD ve EUR; kur dizgeden 10^4 ölçekli tamsayıya çevrilir (kayan nokta yok). İstek parametresiz ve sırsızdır.
import { KUR_E4_ALT, KUR_E4_UST, type DovizPara } from '@ofis/contracts';

export const TCMB_KOKU = 'https://www.tcmb.gov.tr/kurlar/';
const PARALAR: readonly DovizPara[] = ['USD', 'EUR'];

export interface TcmbBulteni {
  gun: string;
  kurlar: ReadonlyMap<DovizPara, number>;
}

/** 'YYYY-AA-GG' → `${TCMB_KOKU}YYYYAA/GGAAYYYY.xml` (o günün bülteni). */
export function tcmbAdresi(gun: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(gun);
  if (m === null) throw new RangeError('Geçersiz gün');
  const [, yil, ay, g] = m;
  return `${TCMB_KOKU}${yil}${ay}/${g}${ay}${yil}.xml`;
}

/** '50.6441' → 506441; dört haneden fazla ondalık ya da sınır dışı kur null. */
export function kurE4Coz(ham: string): number | null {
  const m = /^(\d{1,5})(?:\.(\d{1,4}))?$/.exec(ham.trim());
  if (m === null) return null;
  const deger = Number(m[1]) * 10_000 + Number((m[2] ?? '').padEnd(4, '0'));
  return deger >= KUR_E4_ALT && deger <= KUR_E4_UST ? deger : null;
}

function etiket(blok: string, ad: string): string | null {
  return new RegExp(`<${ad}>([^<]*)</${ad}>`).exec(blok)?.[1] ?? null;
}

/** Bülten günü ve USD/EUR satış kuru; birimi 1 olmayan para atlanır, hiçbiri yoksa ya da tarih bozuksa null. */
export function tcmbCoz(xml: string): TcmbBulteni | null {
  const t = /<Tarih_Date\b[^>]*\bTarih="(\d{2})\.(\d{2})\.(\d{4})"/.exec(xml);
  if (t === null) return null;
  const gun = `${t[3]}-${t[2]}-${t[1]}`;
  const ms = Date.parse(`${gun}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== gun) return null;
  const kurlar = new Map<DovizPara, number>();
  for (const m of xml.matchAll(/<Currency\b[^>]*\bKod="([A-Z]{3})"[^>]*>([\s\S]*?)<\/Currency>/g)) {
    const para = PARALAR.find((p) => p === m[1]);
    const blok = m[2] ?? '';
    if (para === undefined || kurlar.has(para) || etiket(blok, 'Unit')?.trim() !== '1') continue;
    const satis = etiket(blok, 'ForexSelling');
    const kur = satis === null ? null : kurE4Coz(satis);
    if (kur !== null) kurlar.set(para, kur);
  }
  return kurlar.size === 0 ? null : { gun, kurlar };
}
