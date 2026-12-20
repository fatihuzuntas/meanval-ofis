// Claude get_usage pencereleri: model bazlı 7g satırları Hesaplar'da, üst bar yalnız 7g/5s.
import { describe, expect, it } from 'vitest';
import type { HesapGorunumu } from '@ofis/contracts';
import { claudeKotaOzeti, kotaMetni, pencereEtiketi } from '../../src/renderer/ortak/kota.js';

function hesap(pencereler: HesapGorunumu['pencereler']): HesapGorunumu {
  return {
    hesapId: 'claude-ana', saglayici: 'claude', saglik: 'hazir', pencereler, haftalik: null, limitBitis: null,
    gozlemTs: 1_000, kaynak: 'yokla', ofisDurUstunde: false, tasarrufUstunde: false, not: null,
  };
}

describe('kota pencere etiketleri', () => {
  it('model ve aile pencerelerini ayrı adlandırır, özet penceresini okunur yazar', () => {
    expect(pencereEtiketi('seven_day_model:Fable')).toBe('7g Fable');
    expect(pencereEtiketi('seven_day_opus')).toBe('7g Opus');
    expect(pencereEtiketi('seven_day_sonnet')).toBe('7g Sonnet');
    expect(pencereEtiketi('seven_day')).toBe('7g');
    expect(pencereEtiketi('five_hour')).toBe('5s');
    expect(pencereEtiketi('enDolu')).toBe('en dolu');
  });

  it('üst bar özeti yalnız 7g ve 5s satırlarını sırayla gösterir', () => {
    const ozet = claudeKotaOzeti([hesap([
      { ad: 'five_hour', kullanim: 0.64, sifirlanma: null, durum: null },
      { ad: 'seven_day_model:Fable', kullanim: 0.95, sifirlanma: null, durum: null },
      { ad: 'seven_day', kullanim: 0.84, sifirlanma: null, durum: null },
    ])], 2_000);
    expect(ozet?.satirlar.map((s) => s.etiket)).toEqual(['7g', '5s']);
    expect(kotaMetni(ozet)).toBe('7g %84 · 5s %64');
  });
});
