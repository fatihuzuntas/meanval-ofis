// Başsız koşuda Claude AskUserQuestion: soru `done.soru` olur, araç açıklamalı ret alır; kalkan kartı açılmaz.
import type { KosuOlayi } from '@ofis/contracts';
import { aracSorusuAyristir, secimMetni } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { SORU_ILETILDI } from '../../../src/adapters/claude/onay.js';
import type { ClaudeQuery } from '../../../src/adapters/claude/sdk.js';
import { BASLANGIC, SONUC, kosu, sahteSorgu } from './yardimci.js';

const SORU_GIRDISI = {
  questions: [{
    question: 'Hangi yolla ilerleyelim?', header: 'Yön', multiSelect: false,
    options: [
      { label: 'Mevcut projeye ekle', description: 'CourseApplication modeli, kabul/ret düğmeleri' },
      { label: 'Ayrı örnek uygulama', description: 'Canlıya dokunmaz' },
    ],
  }],
};

describe('Claude seçenekli soru', () => {
  it.each([true, false])('soru done olayına girer, araç açıklamalı ret alır (kalkan: %s)', async kalkan => {
    const degerlendir = vi.fn(() => undefined);
    const yanit = vi.fn();
    const query: ClaudeQuery = ({ options }) => ({
      ...sahteSorgu(),
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        if (kalkan) {
          yanit(await options.hooks?.PreToolUse?.[0]?.hooks[0]?.({ tool_name: 'AskUserQuestion', tool_input: SORU_GIRDISI }, 'a-1', { signal: new AbortController().signal }));
        }
        yanit(await options.canUseTool?.('AskUserQuestion', SORU_GIRDISI, { signal: new AbortController().signal, toolUseID: 'a-1' }));
        yield SONUC;
      },
    });
    const olaylar: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query, kalkan: { degerlendir } }).baslat(kosu({ kalkan }), (o) => olaylar.push(o));
    const sonuc = await kosan.bitti;
    expect(sonuc.reddedilenler).toEqual([]);
    expect(yanit).toHaveBeenLastCalledWith({ behavior: 'deny', message: SORU_ILETILDI });
    expect(degerlendir).not.toHaveBeenCalled();
    expect(olaylar.some((o) => o.type === 'waiting_permission')).toBe(false);
    expect(olaylar.find((o) => o.type === 'done')).toMatchObject({
      soru: { sorular: [{ soru: 'Hangi yolla ilerleyelim?', baslik: 'Yön', coklu: false, secenekler: [
        { etiket: 'Mevcut projeye ekle', aciklama: 'CourseApplication modeli, kabul/ret düğmeleri' }, { etiket: 'Ayrı örnek uygulama', aciklama: 'Canlıya dokunmaz' },
      ] }] },
    });
  });

  it('bozuk soru girdisi soru üretmez ve düz ret alır; seçim metni okunur biçimde kurulur', () => {
    expect(aracSorusuAyristir({ questions: [{ question: 'x', options: [] }] })).toBeUndefined();
    expect(aracSorusuAyristir(null)).toBeUndefined();
    const soru = aracSorusuAyristir(SORU_GIRDISI);
    if (soru === undefined) throw new Error('soru yok');
    expect(secimMetni(soru, [['Mevcut projeye ekle']], ' migration onayımı sor ')).toBe(
      'Seçimim:\n- Yön: Mevcut projeye ekle\n\nNot: migration onayımı sor');
  });
});

describe('soru dayanıklılığı', () => {
  it('soru metnindeki sır önce maskelenir; redaksiyon sınırı aşırsa done sorusuz geçer, rapor kaybolmaz', async () => {
    const { Normalizer } = await import('../../../src/adapters/ortak/normalizer.js');
    const sir = 'sk-ant-api03-SAHTEsahteSAHTEsahte1234567890';
    const s = aracSorusuAyristir({ questions: [{ question: `Anahtar ${sir} kullanılsın mı?`, options: [{ label: 'Evet' }] }] });
    expect(s?.sorular[0]?.soru).not.toContain(sir);
    const n = new Normalizer({ provider: 'claude', accountId: 'h', runId: 'r', simdi: () => 1 });
    const uzun = { sorular: [{ soru: `${'x'.repeat(990)} API_KEY=abc`, coklu: false, secenekler: [{ etiket: 'Evet' }] }] };
    const o = n.normalle({ type: 'done', rapor: 'Rapor duruyor', soru: uzun });
    expect(o).toMatchObject({ type: 'done', rapor: 'Rapor duruyor' });
    expect(o).not.toHaveProperty('soru');
  });

  it('sorudan sonra başka araç istenirse soru düşer (ajan beklemeden sürdü)', async () => {
    const query: ClaudeQuery = ({ options }) => ({
      ...sahteSorgu(),
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        await options.canUseTool?.('AskUserQuestion', SORU_GIRDISI, { signal: new AbortController().signal, toolUseID: 'a-1' });
        await options.canUseTool?.('Bash', { command: 'ls' }, { signal: new AbortController().signal, toolUseID: 'a-2' });
        yield SONUC;
      },
    });
    const olaylar: KosuOlayi[] = [];
    await new ClaudeAdaptor({ query }).baslat(kosu({ kalkan: false }), (o) => olaylar.push(o)).bitti;
    expect(olaylar.find((o) => o.type === 'done')).not.toHaveProperty('soru');
  });
});
