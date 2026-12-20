// agy kota ayrıştırma: `agy -p "/usage|/credits" --output-format json` ajan turu başlatmaz, token harcamaz,
// sohbet bırakmaz (agy changelog; 23 Kas ölçümü: num_turns 0, total_tokens 0). Yalnız sayılar ve grup adı alınır.
import { z } from 'zod';
import type { HesapDurumu, KrediDurumu } from '@ofis/contracts';

type Pencere = NonNullable<HesapDurumu['pencereler']>[number];

export const AGY_KULLANIM_ARGS = ['-p', '/usage', '--output-format', 'json'] as const;
export const AGY_KREDI_ARGS = ['-p', '/credits', '--output-format', 'json'] as const;

const EN_FAZLA_PENCERE = 16;
const AD_SINIRI = 64;

const KovaSemasi = z.object({
  id: z.string(),
  remaining_fraction: z.number().nullish(),
  reset_time: z.string().nullish(),
});
const KullanimSemasi = z.object({
  command: z.object({
    name: z.literal('usage'),
    data: z.object({ groups: z.array(z.object({ name: z.string(), buckets: z.array(KovaSemasi) })) }),
  }),
});
const KrediSemasi = z.object({
  command: z.object({ name: z.literal('credits'), data: z.object({ remaining_credits: z.number().nullish() }) }),
});

/** Satırlardan ilk geçerli JSON nesnesini şemaya göre bulur. */
function jsonBul<T>(satirlar: readonly string[], sema: z.ZodType<T>): T | undefined {
  for (const satir of satirlar) {
    const s = satir.trim();
    if (!s.startsWith('{')) continue;
    try {
      const sonuc = sema.safeParse(JSON.parse(s));
      if (sonuc.success) return sonuc.data;
    } catch {
      // JSON olmayan satır atlanır.
    }
  }
  return undefined;
}

/** Ad, saklanan kotayı okuyan simdi.durum süzgecinin karakter kümesine indirgenir. */
function temizAd(ham: string, izinli: RegExp): string | undefined {
  const ad = ham.replace(izinli, '').replace(/^[^A-Za-z0-9]+/, '').trim().slice(0, AD_SINIRI);
  return ad === '' ? undefined : ad;
}

/** `/usage` grupları → pencereler: ad = kova kimliği, grup = model grubu, kullanım = 1 − kalan oran. */
export function agyPencereleri(satirlar: readonly string[]): Pencere[] {
  const yanit = jsonBul(satirlar, KullanimSemasi);
  if (yanit === undefined) return [];
  const sonuc: Pencere[] = [];
  for (const g of yanit.command.data.groups) {
    const grup = temizAd(g.name, /[^A-Za-z0-9_. -]/g);
    for (const k of g.buckets) {
      const ad = temizAd(k.id, /[^A-Za-z0-9_.-]/g);
      const kalan = k.remaining_fraction;
      const ms = k.reset_time ? Date.parse(k.reset_time) : Number.NaN;
      if (ad === undefined || sonuc.some(p => p.ad === ad)) continue;
      if ((kalan === null || kalan === undefined) && Number.isNaN(ms)) continue;
      sonuc.push({
        ad,
        kullanim: kalan === null || kalan === undefined ? null : Math.min(1, Math.max(0, 1 - kalan)),
        sifirlanma: Number.isNaN(ms) ? null : ms,
        ...(grup === undefined ? {} : { grup }),
      });
    }
  }
  return sonuc.slice(0, EN_FAZLA_PENCERE);
}

/** `/credits` → AI kredisi bakiyesi; yoksa undefined. */
export function agyKredisi(satirlar: readonly string[]): KrediDurumu | undefined {
  const kalan = jsonBul(satirlar, KrediSemasi)?.command.data.remaining_credits;
  if (kalan === undefined || kalan === null) return undefined;
  // Bakiye varken kullanımı `UseG1Credits` ayarına bağlı; ayar okunmaz.
  return { etkin: kalan > 0 ? null : false, bakiye: kalan, kullanim: null, sinirsiz: false };
}
