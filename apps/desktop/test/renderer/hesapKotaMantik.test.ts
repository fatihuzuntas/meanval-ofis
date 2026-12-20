import { describe, expect, it } from 'vitest';
import {
  kapaliNedeniMetni, kotaDuzeni, kotaTonu, krediGorunumu, pencereAdi, saglayiciOzetleri, sifirlanmaMetni,
} from '../../src/renderer/sekmeler/hesaplar/kotaMantik.js';

const p = (ad: string, kullanim: number | null, ek: object = {}) => ({ ad, kullanim, sifirlanma: null, durum: 'allowed' as const, ...ek });

describe('kotaTonu', () => {
  it('eşikler: <%60 iyi, %60-85 uyarı, >%85 hata, rejected hata, null bilinmiyor', () => {
    expect(kotaTonu(0.59, 'allowed')).toBe('iyi');
    expect(kotaTonu(0.6, 'allowed')).toBe('uyari');
    expect(kotaTonu(0.85, 'allowed')).toBe('uyari');
    expect(kotaTonu(0.86, 'allowed')).toBe('hata');
    expect(kotaTonu(0.1, 'rejected')).toBe('hata');
    expect(kotaTonu(0.2, 'allowed_warning')).toBe('uyari');
    expect(kotaTonu(null, null)).toBe('bilinmiyor');
  });
});

describe('pencereAdi', () => {
  it('5 saat, Haftalık ve grup eki', () => {
    expect(pencereAdi('five_hour')).toBe('5 saat');
    expect(pencereAdi('seven_day')).toBe('Haftalık');
    expect(pencereAdi('seven_day_model:Fable', 'Fable')).toBe('Haftalık · Fable');
    expect(pencereAdi('seven_day_model:Fable')).toBe('Haftalık · Fable');
    expect(pencereAdi('seven_day_opus')).toBe('Haftalık · Opus');
    expect(pencereAdi('pencere_300dk')).toBe('5 saat');
    expect(pencereAdi('pencere_10080dk')).toBe('Haftalık');
    expect(pencereAdi('pencere_1440dk')).toBe('1 gün');
    expect(pencereAdi('pencere_90dk')).toBe('90 dk');
    expect(pencereAdi('bucket_x', 'Gemini Models')).toBe('bucket_x · Gemini Models');
  });
});

describe('kotaDuzeni', () => {
  it('Claude: ana 5 saat + haftalık, Fable grup altında; kompakt yalnız ana', () => {
    const d = kotaDuzeni([p('seven_day_model:Fable', 0.4, { grup: 'Fable' }), p('seven_day', 0.2), p('five_hour', 0.1)]);
    expect(d.ana.map((s) => s.etiket)).toEqual(['5 saat', 'Haftalık']);
    expect(d.gruplar.map((g) => g.grup)).toEqual(['Fable']);
    expect(d.kompakt.map((s) => s.etiket)).toEqual(['5 saat', 'Haftalık']);
    expect(d.toplam).toBe(3);
  });
  it('agy: ana yok; kompakt her grubun en dolusu', () => {
    const d = kotaDuzeni([
      p('a', 0.2, { grup: 'Gemini Models' }), p('b', 0.7, { grup: 'Gemini Models' }), p('c', 0.5, { grup: 'Gemini 4 Argon' }),
    ]);
    expect(d.gruplar.map((g) => g.grup)).toEqual(['Gemini Models', 'Gemini 4 Argon']);
    expect(d.kompakt.map((s) => s.ad)).toEqual(['b', 'c']);
  });
  it('allowed_warning simgesi ve ton', () => {
    const [s] = kotaDuzeni([p('five_hour', 0.3, { durum: 'allowed_warning' })]).ana;
    expect(s?.uyariSimgesi).toBe(true);
    expect(s?.ton).toBe('uyari');
  });
});

describe('sifirlanmaMetni', () => {
  const S = 1_000_000_000_000;
  it('göreli biçim', () => {
    expect(sifirlanmaMetni(S + (2 * 60 + 14) * 60_000, S)).toBe('2 sa 14 dk sonra sıfırlanır');
    expect(sifirlanmaMetni(S + 2 * 3_600_000, S)).toBe('2 sa sonra sıfırlanır');
    expect(sifirlanmaMetni(S + 45 * 60_000, S)).toBe('45 dk sonra sıfırlanır');
    expect(sifirlanmaMetni(S + (3 * 24 + 4) * 3_600_000, S)).toBe('3 gün 4 sa sonra sıfırlanır');
    expect(sifirlanmaMetni(S - 1, S)).toBe('Sıfırlanma zamanı geçti');
    expect(sifirlanmaMetni(null, S)).toBe('Sıfırlanma bilinmiyor');
  });
});

describe('krediGorunumu', () => {
  const taban = { etkin: null, bakiye: null, kullanim: null, sinirsiz: false };
  it('null ve boş', () => {
    expect(krediGorunumu(null)).toBeNull();
    expect(krediGorunumu(taban)).toBeNull();
  });
  it('bakiye, sınırsız, kapalı nedeni, harcama sınırı, ücretsiz sıfırlama', () => {
    expect(krediGorunumu({ ...taban, bakiye: 12.5, etkin: true })?.etiket).toBe('Kredi 12,5');
    expect(krediGorunumu({ ...taban, sinirsiz: true })?.etiket).toBe('Sınırsız kredi');
    const k = krediGorunumu({ ...taban, etkin: false, kapaliNedeni: 'out_of_credits', harcamaSiniriDolu: true, ucretsizSifirlama: 2 });
    expect(k?.uyarilar).toEqual(['Kredi bitti', 'Harcama sınırı doldu']);
    expect(k?.ton).toBe('hata');
    expect(k?.satirlar).toContainEqual(['Ücretsiz sıfırlama', '2 hak']);
    expect(kapaliNedeniMetni('baska')).toBe('Ek kullanım kapalı (baska)');
  });
});

describe('saglayiciOzetleri', () => {
  it('sağlayıcı başına en yüksek kullanım ve ton', () => {
    const o = saglayiciOzetleri([
      { saglayici: 'claude', pencereler: [p('five_hour', 0.3)] },
      { saglayici: 'claude', pencereler: [p('seven_day', 0.9)] },
      { saglayici: 'codex', pencereler: [p('five_hour', 0.65)] },
      { saglayici: 'agy', pencereler: [p('a', null)] },
    ]);
    expect(o.claude).toEqual({ yuzde: 90, ton: 'hata' });
    expect(o.codex).toEqual({ yuzde: 65, ton: 'uyari' });
    expect(o.agy).toBeUndefined();
  });
});

import { saklanmisKotaGorunumu } from '../../src/renderer/ortak/kota.js';
import { yoklanacaklar } from '../../src/renderer/sekmeler/hesaplar/kotaMantik.js';

describe('saklanmisKotaGorunumu grup ve kredi', () => {
  it('grup ve krediyi taşır; yoksa alan eklemez', () => {
    const kredi = { etkin: true, bakiye: 3, kullanim: null, sinirsiz: false };
    const g = saklanmisKotaGorunumu({
      hesapId: 'a', saglayici: 'agy', hesapEtiketi: null, saglik: 'hazir', limitBitis: null, source: 'yokla',
      observedAt: 1, stale: false, confidence: 'verified', kredi,
      pencereler: [
        { ad: 'k', kullanim: 0.1, sifirlanma: null, durum: null, grup: 'Gemini Models', observedAt: 1, stale: false, confidence: 'verified' },
        { ad: 'five_hour', kullanim: 0.1, sifirlanma: null, durum: null, observedAt: 1, stale: false, confidence: 'verified' },
      ],
    });
    expect(g.pencereler[0]?.grup).toBe('Gemini Models');
    expect('grup' in (g.pencereler[1] ?? {})).toBe(false);
    expect(g.kredi).toEqual(kredi);
  });
});

describe('yoklanacaklar', () => {
  const S = 10_000_000;
  it('gözlemsiz ve 15 dk\'dan eski olanlar; denenen ve taze atlanır; sağlayıcıya göre', () => {
    const r = yoklanacaklar([
      { hesapId: 'c1', saglayici: 'claude', observedAt: null },
      { hesapId: 'c2', saglayici: 'claude', observedAt: S - 16 * 60_000 },
      { hesapId: 'c3', saglayici: 'claude', observedAt: S - 5 * 60_000 },
      { hesapId: 'x1', saglayici: 'codex', observedAt: null },
      { hesapId: 'a1', saglayici: 'agy', observedAt: null },
    ], S, new Set(['a1']));
    expect(r).toEqual({ claude: ['c1', 'c2'], codex: ['x1'], agy: [] });
  });
});
