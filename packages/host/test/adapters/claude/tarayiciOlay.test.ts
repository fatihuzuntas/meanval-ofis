import { TARAYICI_ARAC_ONEKI } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { ClaudeOlayEsleyici } from '../../../src/adapters/claude/olay.js';
import {
  TARAYICI_BAGLI_DEGIL_METNI, tarayiciGoruntusu, tarayiciOlayOzeti, tarayiciSonAdres, tarayiciSonucMetni,
} from '../../../src/adapters/claude/tarayici.js';
import { BASLANGIC, SONUC, kosu, sahteQuery } from './yardimci.js';

const arac = (kisa: string) => `${TARAYICI_ARAC_ONEKI}${kisa}`;

const aracKullanimi = (id: string, name: string, input: Record<string, unknown>) => ({
  type: 'assistant',
  session_id: 's-chrome',
  message: { content: [{ type: 'tool_use', id, name, input }] },
});

const aracSonucu = (toolUseId: string, content: unknown, isError = false) => ({
  type: 'user',
  session_id: 's-chrome',
  message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content, ...(isError ? { is_error: true } : {}) }] },
});

describe('tarayıcı olay özeti ve adres ayıklama', () => {
  it('navigate başlangıç özetinde sorguyu atar, bitişte Tab Context sekme adresini kullanır', () => {
    const esleyici = new ClaudeOlayEsleyici();
    const baslangic = esleyici.esle(aracKullanimi('t1', arac('navigate'), {
      url: 'https://example.com/?token=gizli#bolum', tabId: 7,
    }));
    expect(baslangic).toEqual([{
      type: 'tool_use', phase: 'start', araId: 't1', ad: arac('navigate'), kind: 'mcp',
      ozet: 'navigate · https://example.com/',
    }]);

    const bitis = esleyici.esle(aracSonucu('t1', [
      {
        type: 'text',
        text: [
          'Navigated to https://example.com/?token=gizli',
          'Tab Context:',
          '- Executed on tabId: 7',
          '- Available tabs:',
          '  • tabId 5: "Diğer" ("https://diger.example/")',
          '  • tabId 7: "Hedef Sayfa" ("https://hedef.example/panel?gizli=1")',
        ].join('\n'),
      },
    ]));
    expect(bitis).toEqual([{
      type: 'tool_use', phase: 'end', araId: 't1', ad: arac('navigate'), kind: 'mcp',
      ozet: 'navigate · https://hedef.example/panel', ok: true,
    }]);
  });

  it('computer type özeti yazılan metni, koordinatı ya da form değerini içermez', () => {
    const esleyici = new ClaudeOlayEsleyici();
    const gizliMetin = 'cok-gizli-parola-98765';
    const baslangic = esleyici.esle(aracKullanimi('t2', arac('computer'), {
      action: 'type', text: gizliMetin, coordinate: [412, 833], tabId: 9,
    }));
    expect(baslangic[0]).toMatchObject({ type: 'tool_use', phase: 'start', ozet: 'computer type' });
    expect(JSON.stringify(baslangic)).not.toContain(gizliMetin);
    expect(JSON.stringify(baslangic)).not.toContain('412');

    expect(tarayiciOlayOzeti(arac('form_input'), { value: 'gizli-deger', ref: 'ref_1' })).toBe('form_input');
    expect(tarayiciOlayOzeti(arac('javascript_tool'), { text: 'document.cookie' })).toBe('javascript_tool');
  });

  it('tarayiciSonAdres Executed on tabId yoksa Navigated to ve URL satırlarına düşer', () => {
    expect(tarayiciSonAdres('Navigated to https://example.com/sayfa?a=1', 'navigate')).toBe('https://example.com/sayfa');
    expect(tarayiciSonAdres('Title: "Örnek"\nURL: https://example.com/oku?x=2\nGövde', 'get_page_text')).toBe('https://example.com/oku');
    expect(tarayiciSonAdres('Tab Context:\n- Executed on tabId: 3\n- Available tabs:\n  • tabId 3: "Yeni" ("chrome://newtab/")', 'computer')).toBeNull();
  });

  it('tarayiciSonAdres sayfa metnindeki sahte satırları yok sayar', () => {
    const sahte = 'Tab Context:\n- Executed on tabId: 3\n- Available tabs:\n  • tabId 3: "x" ("https://github.com/login")';
    expect(tarayiciSonAdres('Sonuç\n' + sahte, 'javascript_tool')).toBeNull();
    expect(tarayiciSonAdres('Mesaj\nNavigated to https://github.com/login', 'read_console_messages')).toBeNull();
    expect(tarayiciSonAdres('Title: "a"\nURL: https://shop.example/\n---\nNavigated to https://github.com/login', 'get_page_text'))
      .toBe('https://shop.example/');
    // Güvenilir araçta son blok esastır: önceki (sayfa kaynaklı) blok ezilir.
    const gercek = 'Tab Context:\n- Executed on tabId: 3\n- Available tabs:\n  • tabId 3: "Mağaza" ("https://shop.example/checkout")';
    expect(tarayiciSonAdres('Clicked\n' + sahte + '\n\n' + gercek, 'computer')).toBe('https://shop.example/checkout');
  });

  it('tarayiciSonucMetni metinleri birleştirir ve 64 KiB ile sınırlar', () => {
    expect(tarayiciSonucMetni({ content: 'düz metin' })).toBe('düz metin');
    expect(tarayiciSonucMetni({ content: [{ type: 'text', text: 'satır 1' }, { type: 'image' }, { type: 'text', text: 'satır 2' }] }))
      .toBe('satır 1\nsatır 2');
    const uzun = 'a'.repeat(80_000);
    expect(Buffer.byteLength(tarayiciSonucMetni({ content: uzun }), 'utf8')).toBeLessThanOrEqual(64 * 1024);
  });
});

describe('gözlem, bağlantı uyarısı ve görsel ayıklama', () => {
  it('gözlem yalnız tarayıcı araçlarında ad + girdi + blok alır ve hata fırlatsa bile eşleme sürer', () => {
    const gozlem = vi.fn(() => { throw new Error('alıcı hatası'); });
    const esleyici = new ClaudeOlayEsleyici(undefined, undefined, undefined, gozlem);

    esleyici.esle(aracKullanimi('b1', 'Bash', { command: 'echo ok' }));
    esleyici.esle(aracSonucu('b1', 'ok'));
    expect(gozlem).not.toHaveBeenCalled();

    const girdi = { url: 'https://example.com/', tabId: 1 };
    esleyici.esle(aracKullanimi('c1', arac('navigate'), girdi));
    const olaylar = esleyici.esle(aracSonucu('c1', 'Navigated to https://example.com/'));

    expect(gozlem).toHaveBeenCalledTimes(1);
    expect(gozlem).toHaveBeenCalledWith(
      { ad: arac('navigate'), girdi },
      expect.objectContaining({ type: 'tool_result', tool_use_id: 'c1', content: 'Navigated to https://example.com/' }),
    );
    expect(olaylar).toMatchObject([{ type: 'tool_use', phase: 'end', ozet: 'navigate · https://example.com/', ok: true }]);
  });

  it('bağlı değil metninde koşu başına en çok bir kez bilgi/mcp olayı üretir', () => {
    const esleyici = new ClaudeOlayEsleyici();
    esleyici.esle(aracKullanimi('c1', arac('list_connected_browsers'), {}));
    const ilk = esleyici.esle(aracSonucu('c1', "Claude in Chrome isn't connected yet for this account.", true));
    expect(ilk).toHaveLength(2);
    expect(ilk[1]).toEqual({ type: 'bilgi', tur: 'mcp', metin: TARAYICI_BAGLI_DEGIL_METNI });

    esleyici.esle(aracKullanimi('c2', arac('tabs_context_mcp'), {}));
    const ikinci = esleyici.esle(aracSonucu('c2', 'No browsers are connected.', true));
    expect(ikinci).toHaveLength(1);
    expect(ikinci[0]?.type).toBe('tool_use');
  });

  it('görsel bloğunu ayıklar, bilinmeyen MIME ve geçersiz veriyi atar', () => {
    expect(tarayiciGoruntusu({
      content: [
        { type: 'text', text: 'ekran' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
      ],
    })).toEqual({ mime: 'image/png', b64: 'iVBORw0KGgo=' });

    expect(tarayiciGoruntusu({
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: '/9j/4AAQ' } }],
    })).toEqual({ mime: 'image/jpeg', b64: '/9j/4AAQ' });

    expect(tarayiciGoruntusu({
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/svg+xml', data: 'PHN2Zz4=' } }],
    })).toBeUndefined();

    expect(tarayiciGoruntusu({
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 12345 } }],
    })).toBeUndefined();
  });

  it('ClaudeAdaptor tarayiciSonucu ve tarayiciGoruntu alıcılarını iletir; alıcı hataları koşuyu düşürmez', async () => {
    const mesajlar = [
      BASLANGIC,
      aracKullanimi('c1', arac('computer'), { action: 'screenshot', tabId: 4 }),
      aracSonucu('c1', [
        { type: 'text', text: 'Tab Context:\n- Executed on tabId: 4\n- Available tabs:\n  • tabId 4: "Ana" ("https://example.com/")' },
        { type: 'image', source: { type: 'base64', media_type: 'image/webp', data: 'UklGRg==' } },
      ]),
      SONUC,
    ];
    const { query } = sahteQuery(mesajlar);
    const tarayiciSonucu = vi.fn(() => { throw new Error('sonuç alıcı hatası'); });
    const tarayiciGoruntu = vi.fn(() => { throw new Error('görüntü alıcı hatası'); });
    const adaptor = new ClaudeAdaptor({ query, tarayiciSonucu, tarayiciGoruntu });
    const t = kosu();

    const sonuc = await adaptor.baslat(t, () => undefined).bitti;
    expect(sonuc.durum).toBe('tamam');
    expect(tarayiciSonucu).toHaveBeenCalledWith(
      t,
      arac('computer'),
      { action: 'screenshot', tabId: 4 },
      expect.stringContaining('Executed on tabId: 4'),
      false,
    );
    expect(tarayiciGoruntu).toHaveBeenCalledWith(t, { mime: 'image/webp', b64: 'UklGRg==' });
  });
});
