import { describe, expect, it } from 'vitest';
import { GEMINI_YANIT_EN_BUYUK, geminiIstemcisi, type GeminiFetch } from '../src/soru/gemini.js';
import { SoruIptalHatasi, SoruModelHatasi, type SoruAkisGirdisi } from '../src/soru/istemci.js';

type Cagri = { url: string; headers: Record<string, string>; body: string };

/** Verilen bayt parçalarını sırayla akıtan gövde; ağa çıkılmaz. */
function akis(parcalar: readonly string[]): ReadableStream<Uint8Array> {
  const kod = new TextEncoder();
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(k) {
      const p = parcalar[i++];
      if (p === undefined) k.close();
      else k.enqueue(kod.encode(p));
    },
  });
}

function sahteFetch(durum: number, parcalar: readonly string[], cagrilar: Cagri[] = []): GeminiFetch {
  return (url, init) => {
    cagrilar.push({ url, headers: init.headers, body: init.body });
    return Promise.resolve({ status: durum, body: akis(parcalar) });
  };
}

function girdi(ek: Partial<SoruAkisGirdisi> = {}): SoruAkisGirdisi & { metinler: string[] } {
  const metinler: string[] = [];
  return {
    model: 'gemini-3.8-flash',
    maxTokens: 512,
    sistem: 'SİSTEM',
    mesajlar: [
      { rol: 'user', metin: 'Soru' },
      { rol: 'assistant', metin: 'Yanıt' },
      { rol: 'user', metin: 'İkinci' },
    ],
    sinyal: new AbortController().signal,
    parca: (m) => metinler.push(m),
    metinler,
    ...ek,
  };
}

const olay = (o: unknown) => `data: ${JSON.stringify(o)}\r\n\r\n`;
const metinOlayi = (text: string, ek: Record<string, unknown> = {}) => olay({ candidates: [{ content: { role: 'model', parts: [{ text }] }, ...ek }] });

describe('geminiIstemcisi', () => {
  it('istek biçimi: URL, anahtar başlığı, rol eşlemesi, sistem istemi ve tavan', async () => {
    const cagrilar: Cagri[] = [];
    const g = girdi();
    await geminiIstemcisi('gizli-anahtar', sahteFetch(200, [metinOlayi('a')], cagrilar)).akis(g);
    const c = cagrilar[0];
    expect(c?.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse',
    );
    expect(c?.headers['x-goog-api-key']).toBe('gizli-anahtar');
    expect(c?.url).not.toContain('gizli-anahtar');
    expect(JSON.parse(c?.body ?? '{}')).toEqual({
      systemInstruction: { parts: [{ text: 'SİSTEM' }] },
      contents: [
        { role: 'user', parts: [{ text: 'Soru' }] },
        { role: 'model', parts: [{ text: 'Yanıt' }] },
        { role: 'user', parts: [{ text: 'İkinci' }] },
      ],
      generationConfig: { maxOutputTokens: 512, thinkingConfig: { thinkingLevel: 'low' } },
    });
    const eski: Cagri[] = [];
    await geminiIstemcisi('k', sahteFetch(200, [metinOlayi('a')], eski)).akis(girdi({ model: 'gemini-2.5-flash' }));
    expect(JSON.parse(eski[0]?.body ?? '{}')).toMatchObject({ generationConfig: { maxOutputTokens: 512 } });
    expect(eski[0]?.body).not.toContain('thinkingConfig');
  });

  it('bölünmüş SSE parçaları birleşir; düşünce parçası atlanır; kullanım ve durdurma döner', async () => {
    const tam =
      metinOlayi('Merhaba ') +
      olay({ candidates: [{ content: { parts: [{ text: 'gizli düşünce', thought: true }, { text: 'dün' }] } }] }) +
      metinOlayi('ya 🙂', { finishReason: 'STOP' }).replace('\r\n\r\n', '') +
      `\r\n\r\n${olay({ usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 7, thoughtsTokenCount: 5 } })}`;
    // Çok baytlı karakter ve satır sonu ortadan bölünür.
    const bayt = new TextEncoder().encode(tam);
    const g = girdi();
    const bolunmus: GeminiFetch = () => {
      let i = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(k) {
          if (i >= bayt.length) return k.close();
          k.enqueue(bayt.slice(i, i + 7));
          i += 7;
        },
      });
      return Promise.resolve({ status: 200, body });
    };
    const sonuc = await geminiIstemcisi('k', bolunmus).akis(g);
    expect(g.metinler.join('')).toBe('Merhaba dünya 🙂');
    expect(g.metinler).not.toContain('gizli düşünce');
    expect(sonuc).toEqual({ girdi: 40, cikti: 12, durdurma: 'STOP' });
  });

  it('SAFETY ve promptFeedback.blockReason ret sayılır; diğer nedenler aynen geçer', async () => {
    const guvenlik = await geminiIstemcisi('k', sahteFetch(200, [metinOlayi('x', { finishReason: 'SAFETY' })])).akis(girdi());
    expect(guvenlik.durdurma).toBe('refusal');
    const engel = await geminiIstemcisi('k', sahteFetch(200, [olay({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } })])).akis(girdi());
    expect(engel.durdurma).toBe('refusal');
    const uzun = await geminiIstemcisi('k', sahteFetch(200, [metinOlayi('x', { finishReason: 'MAX_TOKENS' })])).akis(girdi());
    expect(uzun.durdurma).toBe('MAX_TOKENS');
  });

  it('HTTP 429 hız sınırı, diğer durumlar api_<durum>; anahtar hata mesajına girmez', async () => {
    const hata = async (durum: number) => {
      try {
        await geminiIstemcisi('gizli-anahtar', sahteFetch(durum, ['{"error":{"message":"gizli-anahtar"}}'])).akis(girdi());
        return null;
      } catch (h) {
        expect(h).toBeInstanceOf(SoruModelHatasi);
        return (h as Error).message;
      }
    };
    expect(await hata(429)).toBe('hiz_siniri');
    expect(await hata(400)).toBe('api_400');
    expect(await hata(503)).toBe('api_503');
  });

  it('akış içi hata nesnesi, bozuk JSON ve ağ hatası koda çevrilir', async () => {
    await expect(geminiIstemcisi('k', sahteFetch(200, [olay({ error: { code: 500, message: 'x' } })])).akis(girdi())).rejects.toThrow('api_500');
    await expect(geminiIstemcisi('k', sahteFetch(200, ['data: {bozuk\n\n'])).akis(girdi())).rejects.toThrow('bozuk_yanit');
    const agHatasi: GeminiFetch = () => Promise.reject(new TypeError('fetch failed'));
    await expect(geminiIstemcisi('k', agHatasi).akis(girdi())).rejects.toThrow(new SoruModelHatasi('baglanti'));
  });

  it('yanıt boyutu üst sınırı aşılırsa akış kesilir', async () => {
    const buyuk = 'x'.repeat(1024 * 1024);
    const parcalar = Array.from({ length: Math.ceil(GEMINI_YANIT_EN_BUYUK / buyuk.length) + 1 }, () => buyuk);
    await expect(geminiIstemcisi('k', sahteFetch(200, parcalar)).akis(girdi())).rejects.toThrow('yanit_buyuk');
  });

  it('sinyal iptal edilirse SoruIptalHatasi', async () => {
    const ac = new AbortController();
    const asili: GeminiFetch = (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(k) {
          k.enqueue(new TextEncoder().encode(metinOlayi('ilk')));
          init.signal.addEventListener('abort', () => k.error(new DOMException('iptal', 'AbortError')));
        },
      });
      return Promise.resolve({ status: 200, body });
    };
    const g = girdi({ sinyal: ac.signal });
    const p = geminiIstemcisi('k', asili).akis({ ...g, parca: (m) => { g.parca(m); ac.abort(); } });
    await expect(p).rejects.toBeInstanceOf(SoruIptalHatasi);
    expect(g.metinler).toEqual(['ilk']);
    const once = new AbortController();
    once.abort();
    const reddeden: GeminiFetch = () => Promise.reject(new DOMException('iptal', 'AbortError'));
    await expect(geminiIstemcisi('k', reddeden).akis(girdi({ sinyal: once.signal }))).rejects.toBeInstanceOf(SoruIptalHatasi);
  });

  it('takılan akış zaman aşımında SoruModelHatasi(zaman_asimi) verir, iptal sayılmaz', async () => {
    const asili: GeminiFetch = (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(k) {
          init.signal.addEventListener('abort', () => k.error(new DOMException('zaman', 'TimeoutError')));
        },
      });
      return Promise.resolve({ status: 200, body });
    };
    const p = geminiIstemcisi('k', asili, 20).akis(girdi());
    await expect(p).rejects.toMatchObject({ name: 'SoruModelHatasi', message: 'zaman_asimi' });
  });
});
