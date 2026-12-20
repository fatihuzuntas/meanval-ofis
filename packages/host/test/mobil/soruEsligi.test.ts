// contracts `GorevSorusuSemasi`/`secimMetni`/`gecerliSecimler` ile mobil-protokol kopyaları aynı kalmalı.
import { describe, expect, it } from 'vitest';
import { gecerliSecimler, GorevSorusuSemasi, secimMetni } from '@ofis/contracts';
import { isGecerliSecimler, isSecimMetni, IsSorusuSemasi } from '@ofis/mobil-protokol';

const ORNEKLER: unknown[] = [
  { sorular: [{ soru: 'A?', coklu: false, secenekler: [{ etiket: 'x' }] }] },
  { sorular: [{ soru: 'A?', baslik: 'B', coklu: true, secenekler: [{ etiket: 'x', aciklama: 'y' }, { etiket: 'z' }] }] },
  { sorular: [] },
  { sorular: [{ soru: '', coklu: false, secenekler: [{ etiket: 'x' }] }] },
  { sorular: [{ soru: 'A?', coklu: false, secenekler: [] }] },
  { sorular: [{ soru: 'A?', coklu: false, secenekler: [{ etiket: 'x', fazla: 1 }] }] },
  { sorular: [{ soru: 'A?', baslik: 'b'.repeat(61), coklu: false, secenekler: [{ etiket: 'x' }] }] },
  { sorular: Array.from({ length: 5 }, () => ({ soru: 'A?', coklu: false, secenekler: [{ etiket: 'x' }] })) },
];

describe('soru şeması eşliği', () => {
  it.each(ORNEKLER.map((o, i) => [i, o]))('örnek %i iki şemada aynı sonucu verir', (_i, o) => {
    expect(IsSorusuSemasi.safeParse(o).success).toBe(GorevSorusuSemasi.safeParse(o).success);
  });

  it('seçim metni ve süzme aynı; eski etiket yeni soruya taşınmaz', () => {
    const soru = GorevSorusuSemasi.parse(ORNEKLER[1]);
    expect(isSecimMetni(soru, [['x', 'z']], 'not')).toBe(secimMetni(soru, [['x', 'z']], 'not'));
    expect(gecerliSecimler(soru, [['Evet', 'z']])).toEqual([['z']]);
    expect(isGecerliSecimler(soru, [['Evet', 'z']])).toEqual([['z']]);
    expect(secimMetni(soru, [[]])).toBe('Seçimim:\n- B: (seçilmedi)');
  });
});
