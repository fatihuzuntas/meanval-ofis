// Gemini soru adaptörü (mobil-uygulama §10): SDK'sız, fetch + SSE; araçsız, düşük düşünme.
// Anahtar, soru ve yanıt loga yazılmaz; hata mesajları yalnız kod taşır.
import { SoruIptalHatasi, SoruModelHatasi, type SoruAkisGirdisi, type SoruAkisSonucu, type SoruIstemcisi } from './istemci.js';

export type GeminiYaniti = { status: number; body: ReadableStream<Uint8Array> | null };
export type GeminiFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<GeminiYaniti>;

export const GEMINI_KOKU = 'https://generativelanguage.googleapis.com';
/** Yanıt akışı üst sınırı (bayt); aşılırsa akış kesilir. */
export const GEMINI_YANIT_EN_BUYUK = 4 * 1024 * 1024;
const RET_NEDENLERI = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']);
/** `thinkingLevel` yalnız Gemini 3 ve sonrasında var; eskilerde alan gönderilmez. */
const DUSUNME_SEVIYELI = /^gemini-(?:[3-9]|\d{2,})/;

const yerelGeminiFetch: GeminiFetch = (url, init) => fetch(url, init);

type Kayit = Record<string, unknown>;
const nesne = (d: unknown): Kayit | null => (typeof d === 'object' && d !== null && !Array.isArray(d) ? (d as Kayit) : null);
const sayi = (d: unknown): number | null => (typeof d === 'number' && Number.isFinite(d) && d >= 0 ? d : null);

type Durum = { girdi: number; cikti: number; durdurma: string | null; ret: boolean };

export function geminiUrl(model: string): string {
  return `${GEMINI_KOKU}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
}

export function geminiGovdesi(g: SoruAkisGirdisi): Kayit {
  return {
    systemInstruction: { parts: [{ text: g.sistem }] },
    contents: g.mesajlar.map((m) => ({ role: m.rol === 'assistant' ? 'model' : 'user', parts: [{ text: m.metin }] })),
    generationConfig: {
      maxOutputTokens: g.maxTokens,
      ...(DUSUNME_SEVIYELI.test(g.model) ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
    },
  };
}

/** Tek SSE `data` yükünü işler: metin parçaları, kullanım, ret ve gömülü hata. */
function yukIsle(veri: string, d: Durum, parca: (metin: string) => void): void {
  let ham: unknown;
  try {
    ham = JSON.parse(veri);
  } catch {
    throw new SoruModelHatasi('bozuk_yanit');
  }
  const o = nesne(ham);
  if (o === null) throw new SoruModelHatasi('bozuk_yanit');
  const hata = nesne(o['error']);
  if (hata !== null) {
    const kod = sayi(hata['code']);
    throw new SoruModelHatasi(kod === 429 ? 'hiz_siniri' : `api_${kod ?? 'bilinmiyor'}`);
  }
  const geri = nesne(o['promptFeedback']);
  const engel = geri?.['blockReason'];
  if (typeof engel === 'string' && engel !== 'BLOCK_REASON_UNSPECIFIED') d.ret = true;
  const u = nesne(o['usageMetadata']);
  if (u !== null) {
    d.girdi = Math.max(d.girdi, sayi(u['promptTokenCount']) ?? 0);
    d.cikti = Math.max(d.cikti, (sayi(u['candidatesTokenCount']) ?? 0) + (sayi(u['thoughtsTokenCount']) ?? 0));
  }
  const adaylar = o['candidates'];
  const aday = Array.isArray(adaylar) ? nesne(adaylar[0]) : null;
  if (aday === null) return;
  const parcalar = nesne(aday['content'])?.['parts'];
  if (Array.isArray(parcalar)) {
    for (const p of parcalar) {
      const pn = nesne(p);
      const metin = pn?.['text'];
      // Düşünce özetleri istemciye gitmez.
      if (typeof metin === 'string' && metin.length > 0 && pn?.['thought'] !== true) parca(metin);
    }
  }
  const neden = aday['finishReason'];
  if (typeof neden === 'string' && neden.length > 0) d.durdurma = neden;
}

/** SSE gövdesini satır satır okur; olay sonunda (boş satır) birikmiş `data` yükünü işler. */
async function akisOku(govde: ReadableStream<Uint8Array>, d: Durum, parca: (metin: string) => void): Promise<void> {
  const okuyucu = govde.getReader();
  const cozucu = new TextDecoder();
  let tampon = '';
  let veri: string[] = [];
  let toplam = 0;
  const satir = (s: string) => {
    const t = s.endsWith('\r') ? s.slice(0, -1) : s;
    if (t === '') {
      if (veri.length > 0) yukIsle(veri.join('\n'), d, parca);
      veri = [];
    } else if (t.startsWith('data:')) {
      veri.push(t.slice(t.startsWith('data: ') ? 6 : 5));
    }
  };
  try {
    for (;;) {
      const { done, value } = await okuyucu.read();
      if (done) break;
      toplam += value.byteLength;
      if (toplam > GEMINI_YANIT_EN_BUYUK) throw new SoruModelHatasi('yanit_buyuk');
      tampon += cozucu.decode(value, { stream: true });
      let i = tampon.indexOf('\n');
      while (i !== -1) {
        satir(tampon.slice(0, i));
        tampon = tampon.slice(i + 1);
        i = tampon.indexOf('\n');
      }
    }
    tampon += cozucu.decode();
    if (tampon.length > 0) satir(tampon);
    satir('');
  } finally {
    await okuyucu.cancel().catch(() => undefined);
  }
}

/** Tek sorunun en uzun süresi: telefon açık kalsa da takılan akış bütçe ayırmasını tutmasın. */
export const GEMINI_ZAMAN_ASIMI_MS = 120_000;

/** Gemini API adaptörü: `streamGenerateContent?alt=sse`, `x-goog-api-key` başlığı. */
export function geminiIstemcisi(
  apiKey: string, fetchFn: GeminiFetch = yerelGeminiFetch, zamanAsimiMs = GEMINI_ZAMAN_ASIMI_MS,
): SoruIstemcisi {
  return {
    async akis(g): Promise<SoruAkisSonucu> {
      const d: Durum = { girdi: 0, cikti: 0, durdurma: null, ret: false };
      const sure = AbortSignal.timeout(zamanAsimiMs);
      try {
        const yanit = await fetchFn(geminiUrl(g.model), {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'x-goog-api-key': apiKey },
          body: JSON.stringify(geminiGovdesi(g)),
          signal: AbortSignal.any([g.sinyal, sure]),
        });
        if (yanit.status < 200 || yanit.status >= 300) {
          await yanit.body?.cancel().catch(() => undefined);
          throw new SoruModelHatasi(yanit.status === 429 ? 'hiz_siniri' : `api_${yanit.status}`);
        }
        if (yanit.body === null) throw new SoruModelHatasi('bozuk_yanit');
        await akisOku(yanit.body, d, g.parca);
      } catch (h) {
        if (g.sinyal.aborted) throw new SoruIptalHatasi();
        if (sure.aborted) throw new SoruModelHatasi('zaman_asimi');
        if (h instanceof SoruModelHatasi) throw h;
        throw new SoruModelHatasi('baglanti');
      }
      const durdurma = d.ret || (d.durdurma !== null && RET_NEDENLERI.has(d.durdurma)) ? 'refusal' : d.durdurma;
      return { girdi: d.girdi, cikti: d.cikti, durdurma };
    },
  };
}
