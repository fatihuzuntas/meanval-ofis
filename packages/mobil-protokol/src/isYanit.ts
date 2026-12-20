// Bitmiş telefon işine yanıt (tel → mac): Mac aynı konuşmayı (sağlayıcı oturumu) bu metinle sürdürür, iş yeniden açılır.
// Kart telefondaki ilk işin kartıdır; `gorevId` Mac'in `is.durum`/`is.sonuc` ile bildirdiği görev kimliği.
// `IsSorusuSemasi`: ajanın seçenekli sorusu (`is.sonuc.soru`; contracts `GorevSorusuSemasi` ile alan alan aynı).
import { z } from 'zod';
import { IsEkleriSemasi } from './isEk.js';
import { Kimlik22Semasi } from './kimlik.js';

/** Masaüstü `GOREV_YANIT_SINIRI` ile aynı. */
export const IS_YANIT_SINIRI = 8000;

export const IsYanitlaYukuSemasi = z.strictObject({
  tur: z.literal('is.yanitla'),
  islemId: Kimlik22Semasi,
  gorevId: z.string().min(1).max(64),
  metin: z.string().trim().min(1).max(IS_YANIT_SINIRI),
  ekler: IsEkleriSemasi.optional(),
  /** Telefonun yanıtı yazarken gördüğü son güncelleme (masaüstü görevi `MasaIsi.guncellendi`); sonra koşu varsa bayat. */
  gordu: z.number().int().nonnegative().optional(),
});

export const IsSorusuSemasi = z.strictObject({
  sorular: z.array(z.strictObject({
    soru: z.string().min(1).max(1000),
    baslik: z.string().max(60).optional(),
    coklu: z.boolean(),
    secenekler: z.array(z.strictObject({ etiket: z.string().min(1).max(200), aciklama: z.string().max(500).optional() })).min(1).max(8),
  })).min(1).max(4),
});
export type IsSorusu = z.infer<typeof IsSorusuSemasi>;

/** Seçimleri güncel soru setine süzer (contracts `gecerliSecimler` ile aynı). */
export function isGecerliSecimler(soru: IsSorusu, secimler: readonly (readonly string[])[]): string[][] {
  return soru.sorular.map((q, i) => (secimler[i] ?? []).filter((e) => q.secenekler.some((s) => s.etiket === e)));
}

/** Seçimden yanıt metni (contracts `secimMetni` ile aynı biçim). */
export function isSecimMetni(soru: IsSorusu, secimler: readonly (readonly string[])[], not = ''): string {
  const satirlar = soru.sorular.map((q, i) => `- ${q.baslik ?? q.soru}: ${(secimler[i] ?? []).join(', ') || '(seçilmedi)'}`);
  const ek = not.trim() === '' ? [] : ['', `Not: ${not.trim()}`];
  return ['Seçimim:', ...satirlar, ...ek].join('\n');
}
