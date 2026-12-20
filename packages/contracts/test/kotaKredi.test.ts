// Kota sözleşmesi: pencere grubu ve kredi durumu isteğe bağlıdır; eski yükler geçerli kalır.
import { describe, expect, it } from 'vitest';
import { HesapDurumuSemasi, HesapGorunumuSemasi } from '../src/index.js';

const GORUNUM = {
  hesapId: 'agy-ana', saglayici: 'agy', saglik: 'hazir', haftalik: null, limitBitis: null, gozlemTs: 1,
  kaynak: 'yokla', ofisDurUstunde: false, tasarrufUstunde: false, not: null,
  pencereler: [{ ad: 'gemini-weekly', kullanim: 0.8, sifirlanma: 2, durum: null, grup: 'Gemini Models' }],
} as const;
const KREDI = { etkin: null, bakiye: 12.5, kullanim: null, sinirsiz: false };

describe('kota grup ve kredi alanları', () => {
  it('görünüm grup ve krediyi kabul eder; yoksa da geçerlidir', () => {
    expect(HesapGorunumuSemasi.safeParse({ ...GORUNUM, kredi: KREDI }).success).toBe(true);
    expect(HesapGorunumuSemasi.safeParse({ ...GORUNUM, kredi: null }).success).toBe(true);
    const eski = { ...GORUNUM, pencereler: [{ ad: 'x', kullanim: null, sifirlanma: null, durum: null }] };
    expect(HesapGorunumuSemasi.safeParse(eski).success).toBe(true);
  });

  it('kredi katıdır; yoklama sonucu grup ve kredi taşır', () => {
    expect(HesapGorunumuSemasi.safeParse({ ...GORUNUM, kredi: { ...KREDI, eposta: 'x' } }).success).toBe(false);
    expect(HesapGorunumuSemasi.safeParse({ ...GORUNUM, kredi: { ...KREDI, kullanim: -1 } }).success).toBe(false);
    const ek = { ...KREDI, kapaliNedeni: 'out_of_credits', harcamaSiniriDolu: false, ucretsizSifirlama: 2 };
    expect(HesapGorunumuSemasi.safeParse({ ...GORUNUM, kredi: ek }).success).toBe(true);
    expect(HesapGorunumuSemasi.safeParse({ ...GORUNUM, kredi: { ...ek, kapaliNedeni: 'Serbest metin!' } }).success).toBe(false);
    expect(HesapGorunumuSemasi.safeParse({ ...GORUNUM, kredi: { ...ek, ucretsizSifirlama: 1.5 } }).success).toBe(false);
    expect(HesapDurumuSemasi.safeParse({
      hesapId: 'agy-ana', durum: 'hazir', kredi: KREDI,
      pencereler: [{ ad: 'gemini-5h', kullanim: 0.1, sifirlanma: null, grup: 'Gemini Models' }],
    }).success).toBe(true);
  });
});
