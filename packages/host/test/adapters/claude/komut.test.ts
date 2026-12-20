// İlk prompt kaçışı, devam koşusundaki slash komutunun raporu ve yoklamada model listesi.
import { describe, expect, it } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { kullanimAyristir } from '../../../src/adapters/claude/kullanim.js';
import { BASLANGIC, SONUC, kosu, sahteQuery } from './yardimci.js';

const BOS_SONUC = { ...SONUC, result: '' };

describe('Claude ilk prompt kaçışı', () => {
  it('yeni oturumda "/" ile başlayan prompt öneklenir; devam koşusunda değişmez', async () => {
    const { query } = sahteQuery();
    const adaptor = new ClaudeAdaptor({ query });
    await adaptor.baslat(kosu({ prompt: '/compact' }), () => undefined).bitti;
    await adaptor.baslat(kosu({ prompt: '  /context' }), () => undefined).bitti;
    await adaptor.baslat(kosu({ prompt: 'Görev metni /compact' }), () => undefined).bitti;
    await adaptor.baslat(kosu({ prompt: '/compact', resumeSessionId: 'eski' }), () => undefined).bitti;
    expect(query.mock.calls.map(c => c[0].prompt)).toEqual([
      'Görev:\n/compact', 'Görev:\n  /context', 'Görev metni /compact', '/compact',
    ]);
  });

  it('prompt yazıldığı gibi gider (@yol genişlemez); yalnız devam koşusundaki izinli komut dağıtılır', async () => {
    const { query } = sahteQuery();
    const adaptor = new ClaudeAdaptor({ query });
    await adaptor.baslat(kosu({ prompt: '@package.json oku' }), () => undefined).bitti;
    await adaptor.baslat(kosu({ prompt: 'Kullanıcı yanıt verdi: @x', resumeSessionId: 'eski' }), () => undefined).bitti;
    await adaptor.baslat(kosu({ prompt: '/permissions', resumeSessionId: 'eski' }), () => undefined).bitti;
    await adaptor.baslat(kosu({ prompt: '/compact', resumeSessionId: 'eski' }), () => undefined).bitti;
    expect(query.mock.calls.map(c => c[0].options.verbatimPrompts)).toEqual([true, true, true, undefined]);
  });
});

describe('Claude komut koşusu raporu', () => {
  it('/compact boş sonucu sabit metinle raporlanır; done olayı da aynı raporu taşır', async () => {
    const { query } = sahteQuery([BASLANGIC, BOS_SONUC]);
    const raporlar: string[] = [];
    const sonuc = await new ClaudeAdaptor({ query }).baslat(
      kosu({ prompt: '/compact', resumeSessionId: 'eski' }), o => { if (o.type === 'done') raporlar.push(o.rapor); },
    ).bitti;
    expect(sonuc).toMatchObject({ durum: 'tamam', rapor: 'Bağlam özetlendi.' });
    expect(raporlar).toEqual(['Bağlam özetlendi.']);
  });

  it('boş sonuçta komutun yazdığı metin rapora geçer; dolu sonuç ve komut olmayan koşu değişmez', async () => {
    const sentetik = {
      type: 'assistant', session_id: 'eski',
      message: { model: '<synthetic>', content: [{ type: 'text', text: 'Error: No messages to compact' }] },
    };
    const a = sahteQuery([BASLANGIC, sentetik, BOS_SONUC]);
    const s1 = await new ClaudeAdaptor({ query: a.query }).baslat(kosu({ prompt: '/compact', resumeSessionId: 'eski' }), () => undefined).bitti;
    expect(s1.rapor).toBe('Error: No messages to compact');

    const b = sahteQuery([BASLANGIC, { ...SONUC, result: '| Kategori | Token |' }]);
    const s2 = await new ClaudeAdaptor({ query: b.query }).baslat(kosu({ prompt: '/context', resumeSessionId: 'eski' }), () => undefined).bitti;
    expect(s2.rapor).toBe('| Kategori | Token |');

    const c = sahteQuery([BASLANGIC, BOS_SONUC]);
    const s3 = await new ClaudeAdaptor({ query: c.query }).baslat(kosu({ prompt: 'devam et', resumeSessionId: 'eski' }), () => undefined).bitti;
    expect(s3.rapor).toBe('');

    const d = sahteQuery([BASLANGIC, BOS_SONUC]);
    const s4 = await new ClaudeAdaptor({ query: d.query }).baslat(kosu({ prompt: '/usage', resumeSessionId: 'eski' }), () => undefined).bitti;
    expect(s4.rapor).toBe('/usage komutu çalıştı.');
  });
});

describe('Claude yoklamasında model listesi', () => {
  it('supportedModels() değer, ad, açıklama ve effort düzeylerini doldurur; geçersiz satır ve fazlası atılır', async () => {
    const { query, sorgu } = sahteQuery();
    const modeller = [
      {
        value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.5',
        supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'],
      },
      { value: 'haiku', displayName: 'Haiku', description: 'x'.repeat(900) },
      { displayName: 'değersiz' },
      'bozuk',
      ...Array.from({ length: 40 }, (_, i) => ({ value: `m${i}`, displayName: `M${i}`, description: '' })),
    ];
    query.mockImplementation(() => ({ ...sorgu, supportedModels: async () => modeller }));
    const d = await new ClaudeAdaptor({ query }).yokla('hesap-1');
    expect(d.durum).toBe('hazir');
    expect(d.modeller).toHaveLength(32);
    expect(d.modeller?.[0]).toEqual({
      deger: 'default', ad: 'Default (recommended)', aciklama: 'Opus 5.5', effortlar: ['low', 'medium', 'high', 'xhigh', 'max'],
    });
    expect(d.modeller?.[1]).toMatchObject({ deger: 'haiku', ad: 'Haiku' });
    expect(d.modeller?.[1]?.aciklama).toHaveLength(500);
    expect(d.modeller?.[1]?.effortlar).toBeUndefined();
    expect(d.modeller?.[2]).toEqual({ deger: 'm0', ad: 'M0' });
  });

  it('model listesi boşsa alan eklenmez', async () => {
    const { query, sorgu } = sahteQuery();
    query.mockImplementation(() => ({ ...sorgu, supportedModels: async () => [] }));
    const d = await new ClaudeAdaptor({ query }).yokla('hesap-1');
    expect(d).toMatchObject({ durum: 'bilinmiyor' });
    expect(d.modeller).toBeUndefined();
  });
});

describe('Claude komut koşusu maliyeti', () => {
  it('boş fark tablosu sıfır maliyettir; oturum toplamına yalnız fark alanı yokken düşülür', () => {
    const komut = { total_cost_usd: 0.0007475, usage: { input_tokens: 0, output_tokens: 0 }, model_usage_since_last_result: {} };
    expect(kullanimAyristir(komut)).toEqual({ type: 'usage', in: 0, out: 0, costUsd: 0 });
    const fark = { inputTokens: 10, outputTokens: 2, costUSD: 0.0006 };
    expect(kullanimAyristir({ ...komut, model_usage_since_last_result: { m: fark } })).toMatchObject({ in: 10, out: 2, costUsd: 0.0006 });
    const eski = { total_cost_usd: 0.12, usage: { input_tokens: 5, output_tokens: 1 } };
    expect(kullanimAyristir(eski)).toMatchObject({ in: 5, out: 1, costUsd: 0.12 });
  });
});
