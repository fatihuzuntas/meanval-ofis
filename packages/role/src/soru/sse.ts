// Server-Sent Events yazıcısı (soru akışı): `event: <ad>` + `data: <json>`.
import type { ServerResponse } from 'node:http';

export type SseOlayi = 'kaynak' | 'parca' | 'bitti' | 'hata';

export type SseYazici = {
  olay(ad: SseOlayi, veri: unknown): void;
  bitir(): void;
  /** İstemci koparsa iptal edilen sinyal. */
  readonly sinyal: AbortSignal;
  readonly kopuk: () => boolean;
};

/** Yanıtı SSE olarak açar; istemci bağlantıyı keserse AbortController tetiklenir. */
export function sseBaslat(res: ServerResponse): SseYazici {
  const denetci = new AbortController();
  let bitti = false;
  const koptu = () => {
    if (!bitti) denetci.abort();
  };
  // Yanıt bitmeden kapanırsa istemci kopmuştur (req 'close' gövde okununca da tetiklenir; kullanılmaz).
  res.on('close', koptu);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  });
  res.flushHeaders();
  return {
    olay(ad, veri) {
      if (bitti || res.writableEnded || denetci.signal.aborted) return;
      res.write(`event: ${ad}\ndata: ${JSON.stringify(veri)}\n\n`);
    },
    bitir() {
      if (bitti) return;
      bitti = true;
      if (!res.writableEnded) res.end();
    },
    sinyal: denetci.signal,
    kopuk: () => denetci.signal.aborted,
  };
}
