// Anthropic soru adaptörü (mobil-uygulama §10): araçsız, düşük çaba; SDK bu arayüzün arkasında.
import Anthropic, { APIConnectionError, APIError, APIUserAbortError, RateLimitError } from '@anthropic-ai/sdk';
import { SoruIptalHatasi, SoruModelHatasi, type SoruIstemcisi } from './istemci.js';

// Geriye dönük: arayüz ve hata tipleri `istemci.ts`te.
export { SoruIptalHatasi, SoruModelHatasi } from './istemci.js';
export type { SoruAkisGirdisi, SoruAkisSonucu, SoruIstemcisi, SoruMesaji } from './istemci.js';

/** Anthropic SDK adaptörü: `client.beta.messages.stream` + `finalMessage().usage`. */
export function anthropicIstemcisi(apiKey: string): SoruIstemcisi {
  const client = new Anthropic({ apiKey, maxRetries: 1 });
  return {
    async akis(g) {
      try {
        const akis = client.beta.messages.stream(
          {
            model: g.model,
            max_tokens: g.maxTokens,
            output_config: { effort: 'low' },
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            system: g.sistem,
            messages: g.mesajlar.map((m) => ({ role: m.rol, content: m.metin })),
          },
          { signal: g.sinyal },
        );
        akis.on('text', (metin) => g.parca(metin));
        const mesaj = await akis.finalMessage();
        const u = mesaj.usage;
        const girdi = u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
        return { girdi, cikti: u.output_tokens, durdurma: mesaj.stop_reason ?? null };
      } catch (h) {
        if (h instanceof APIUserAbortError || g.sinyal.aborted) throw new SoruIptalHatasi();
        if (h instanceof RateLimitError) throw new SoruModelHatasi('hiz_siniri');
        if (h instanceof APIConnectionError) throw new SoruModelHatasi('baglanti');
        if (h instanceof APIError) throw new SoruModelHatasi(`api_${h.status ?? 'bilinmiyor'}`);
        throw new SoruModelHatasi('bilinmiyor');
      }
    },
  };
}
