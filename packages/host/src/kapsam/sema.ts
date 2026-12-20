import { z } from 'zod';
import { TUTAR_GIZLI, tutarMaskele } from '../intake/finans.js';
import { TURKCE_EK } from '../kimlik/maske.js';
import { kimlikKatla } from '../kimlik/sozluk.js';

const kisaMetin = z.string().max(300);
const zarfSemasi = z.object({
  kalemler: z.array(z.unknown()).max(20),
  sorular: z.array(kisaMetin).max(3).optional(),
});

export function kapsamSemasiKur<const K extends string>(kalemKodlari: readonly K[]) {
  return zarfSemasi.extend({
    kalemler: z.array(z.object({
      kalem: z.enum(kalemKodlari),
      adet: z.int().min(1).max(20),
      karmasiklik: z.enum(['basit', 'orta', 'yuksek']),
      belirsizlik: kisaMetin.optional(),
      kanit: kisaMetin.min(1),
    })).max(20),
  });
}

export interface KapsamKalemi<K extends string = string> {
  kalem: K;
  adet: number;
  karmasiklik: 'basit' | 'orta' | 'yuksek';
  belirsizlik?: string;
  kanit: string;
}

export interface KapsamModelCiktisi<K extends string = string> {
  kalemler: KapsamKalemi<K>[];
  sorular: string[];
  atilanAdet: number;
}

function fazlaAlanAdedi(ham: unknown, sekil: object): number {
  if (typeof ham !== 'object' || ham === null || Array.isArray(ham)) return 0;
  return Object.keys(ham).filter((anahtar) => !Object.hasOwn(sekil, anahtar)).length;
}

const metniSuz = (metin: string): string => tutarMaskele(metin, { zayifDa: true }).replace(/\p{N}+/gu, TUTAR_GIZLI);

/** Süre ya da ücret birimi taşıyan model metni atılır (yazıyla sayı listesi kapalı değil: "onlarca saat"). */
const BIRIMLI = new RegExp(String.raw`(?<![\p{L}])(?:saat|gun|hafta|dakika|mesai|lira|tl|try|usd|eur|euro|avro|dolar|ucret|`
  + String.raw`hours?|days?|weeks?|minutes?|dollars?|euros?|liras?)${TURKCE_EK}?(?![\p{L}])`, 'u');
const birimli = (metin: string): boolean => BIRIMLI.test(kimlikKatla(metin));

/** Kanıt talepte en az üç harflik, sözcük sınırlarına oturan birebir alıntı olmalı (`"i"` gibi tek harf geçmez). */
function kanitGecerli(kanit: string, metin: string): boolean {
  const k = kanit.trim();
  if ((k.match(/\p{L}/gu) ?? []).length < 3) return false;
  for (let i = metin.indexOf(k); i >= 0; i = metin.indexOf(k, i + 1)) {
    const once = metin.slice(0, i).at(-1) ?? ' ';
    const sonra = metin.charAt(i + k.length) || ' ';
    if (!/[\p{L}\p{N}]/u.test(once) && !/[\p{L}\p{N}]/u.test(sonra)) return true;
  }
  return false;
}

export function modelCiktisiniSuz<const K extends string>(
  ham: unknown, maskeliMetin: string, kalemKodlari: readonly K[],
): KapsamModelCiktisi<K> | null {
  const zarf = zarfSemasi.safeParse(ham);
  if (!zarf.success) return null;
  const kalemSemasi = kapsamSemasiKur(kalemKodlari).shape.kalemler.element;
  let atilanAdet = fazlaAlanAdedi(ham, zarfSemasi.shape);
  const kalemler: KapsamKalemi<K>[] = [];
  for (const aday of zarf.data.kalemler) {
    atilanAdet += fazlaAlanAdedi(aday, kalemSemasi.shape);
    const kalem = kalemSemasi.safeParse(aday);
    if (!kalem.success) continue;
    const { belirsizlik, kanit, ...kalan } = kalem.data;
    if (!kanitGecerli(kanit, maskeliMetin)) continue;
    const b = belirsizlik === undefined || birimli(belirsizlik) ? undefined : metniSuz(belirsizlik);
    kalemler.push({ ...kalan, kanit, ...(b === undefined ? {} : { belirsizlik: b }) });
  }
  return { kalemler, sorular: (zarf.data.sorular ?? []).filter((q) => !birimli(q)).map(metniSuz), atilanAdet };
}
