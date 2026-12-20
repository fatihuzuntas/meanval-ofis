// Ajanın seçenekli sorusu (Claude AskUserQuestion): koşu sonunda `done.soru` olarak taşınır; masaüstü ve Cep
// seçenekleri düğme olarak gösterir, seçim `gorev.yanitla` ile aynı konuşmaya gider.
import { z } from 'zod';
import { redact } from './redact.js';

export const SORU_EN_COK = 4;
export const SECENEK_EN_COK = 8;

export const SoruSecenegiSemasi = z.strictObject({
  etiket: z.string().min(1).max(200),
  aciklama: z.string().max(500).optional(),
});
export const TekSoruSemasi = z.strictObject({
  soru: z.string().min(1).max(1000),
  baslik: z.string().max(60).optional(),
  coklu: z.boolean(),
  secenekler: z.array(SoruSecenegiSemasi).min(1).max(SECENEK_EN_COK),
});
export const GorevSorusuSemasi = z.strictObject({ sorular: z.array(TekSoruSemasi).min(1).max(SORU_EN_COK) });
export type GorevSorusu = z.infer<typeof GorevSorusuSemasi>;
export type TekSoru = z.infer<typeof TekSoruSemasi>;

/** Önce redakte, sonra kırp: sonraki redaksiyon (normalizer) metni sınırın üstüne taşımaz. */
function metin(d: unknown, en: number): string | undefined {
  return typeof d === 'string' && d.trim() !== '' ? redact(d.trim()).slice(0, en) : undefined;
}

/** Claude `AskUserQuestion` girdisi (`questions[].question/header/options[].label/description/multiSelect`) → soru; geçersizse undefined. */
export function aracSorusuAyristir(girdi: unknown): GorevSorusu | undefined {
  const ham = (girdi as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(ham)) return undefined;
  const sorular = ham.slice(0, SORU_EN_COK).flatMap((q: unknown): TekSoru[] => {
    const o = q as Record<string, unknown> | null;
    const soru = metin(o?.['question'], 1000);
    const secenekler = (Array.isArray(o?.['options']) ? o['options'] : []).slice(0, SECENEK_EN_COK).flatMap((s: unknown) => {
      const e = s as Record<string, unknown> | null;
      const etiket = metin(e?.['label'], 200);
      const aciklama = metin(e?.['description'], 500);
      return etiket === undefined ? [] : [{ etiket, ...(aciklama === undefined ? {} : { aciklama }) }];
    });
    if (soru === undefined || secenekler.length === 0) return [];
    const baslik = metin(o?.['header'], 60);
    return [{ soru, ...(baslik === undefined ? {} : { baslik }), coklu: o?.['multiSelect'] === true, secenekler }];
  });
  const s = GorevSorusuSemasi.safeParse({ sorular });
  return s.success ? s.data : undefined;
}

/** Seçimleri güncel soru setine süzer (eski sorudan kalan etiket yeni soruya taşınmaz). */
export function gecerliSecimler(soru: GorevSorusu, secimler: readonly (readonly string[])[]): string[][] {
  return soru.sorular.map((q, i) => (secimler[i] ?? []).filter((e) => q.secenekler.some((s) => s.etiket === e)));
}

/** Seçimden ajana gidecek yanıt metni; `secimler[i]` i. sorunun seçilen etiketleri, `not` serbest ek. */
export function secimMetni(soru: GorevSorusu, secimler: readonly (readonly string[])[], not = ''): string {
  const satirlar = soru.sorular.map((q, i) => `- ${q.baslik ?? q.soru}: ${(secimler[i] ?? []).join(', ') || '(seçilmedi)'}`);
  const ek = not.trim() === '' ? [] : ['', `Not: ${not.trim()}`];
  return ['Seçimim:', ...satirlar, ...ek].join('\n');
}
