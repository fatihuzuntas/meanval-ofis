// Akış girdili Claude koşusu için denetimli sahte Query: mesajlar elle itilir, prompt'tan çekilen kullanıcı mesajları kaydedilir.
import { vi } from 'vitest';
import type { ClaudeKullaniciMesaji, ClaudeQuery, ClaudeSdkSecenekleri, ClaudeSorgu } from '../../../src/adapters/claude/sdk.js';

export const INIT = { type: 'system', subtype: 'init', session_id: 'claude-oturum' };

export function asistan(text: string) {
  return { type: 'assistant', session_id: 'claude-oturum', message: { content: [{ type: 'text', text }] } };
}

export function sonuc(result: string, ek: Record<string, unknown> = {}) {
  return { type: 'result', subtype: 'success', is_error: false, session_id: 'claude-oturum', result, total_cost_usd: 0, ...ek };
}

export function kesilmis(terminalReason: 'aborted_streaming' | 'aborted_tools') {
  return {
    type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 'claude-oturum',
    terminal_reason: terminalReason, errors: ['[ede_diagnostic] result_type=user'], total_cost_usd: 0,
  };
}

/** claude.ai'den gelen komutun yaşam döngüsü çerçevesi (spike 12). */
export function komut(uuid: string, state: 'queued' | 'started' | 'completed' | 'cancelled' | 'discarded' | 'refused') {
  return { type: 'command_lifecycle', command_uuid: uuid, state, session_id: 'claude-oturum' };
}

/** Bekleyen mikro/makro görevlerin işlenmesi. */
export function tik(): Promise<void> {
  return new Promise(coz => setImmediate(coz));
}

export interface AkisSecenekleri {
  /** false → sorguda `interrupt` yok. */
  interrupt?: false | (() => Promise<unknown>);
  /** Tanımlıysa sorguda `enableRemoteControl` (RC) bulunur. */
  enableRemoteControl?: (acik: boolean, ad?: string) => Promise<unknown>;
}

export function akisQuery(sec: AkisSecenekleri = {}) {
  const kuyruk: unknown[] = [];
  let bitti = false;
  let uyan: (() => void) | undefined;
  const alinan: ClaudeKullaniciMesaji[] = [];
  let secenekler: ClaudeSdkSecenekleri | undefined;
  const interrupt = vi.fn(sec.interrupt === false || sec.interrupt === undefined
    ? async (): Promise<unknown> => ({ still_queued: [] }) : sec.interrupt);
  const enableRemoteControl = sec.enableRemoteControl === undefined ? undefined : vi.fn(sec.enableRemoteControl);
  const uyandir = () => {
    const u = uyan;
    uyan = undefined;
    u?.();
  };

  const sorgu: ClaudeSorgu = {
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (kuyruk.length > 0) yield kuyruk.shift();
        if (bitti) return;
        await new Promise<void>(coz => {
          uyan = coz;
        });
      }
    },
    close: vi.fn(),
    ...(sec.interrupt === false ? {} : { interrupt }),
    ...(enableRemoteControl === undefined ? {} : { enableRemoteControl }),
  };
  const query = vi.fn<ClaudeQuery>(({ prompt, options }) => {
    secenekler = options;
    if (typeof prompt !== 'string') {
      void (async () => {
        for await (const m of prompt) alinan.push(m);
      })();
    }
    return sorgu;
  });
  return {
    query, interrupt, alinan, enableRemoteControl,
    secenekler: () => secenekler,
    /** Mesajları akışa iter ve adaptörün işlemesini bekler. */
    async it(...mesajlar: unknown[]) {
      kuyruk.push(...mesajlar);
      uyandir();
      await tik();
    },
    async bitir() {
      bitti = true;
      uyandir();
      await tik();
    },
  };
}
