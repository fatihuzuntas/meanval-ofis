import { vi } from 'vitest';
import { ClaudeAdaptor } from '../../src/adapters/claude/claudeAdaptor.js';
import type { ClaudeQuery } from '../../src/adapters/claude/sdk.js';
import { IntakeCikarimi } from '../../src/intake/cikarim.js';
import { IntakeOturumlari } from '../../src/intake/oturum.js';
import { BASLANGIC, sahteSorgu } from '../adapters/claude/yardimci.js';

/** 2026-11-22 Pazar 12:00 UTC (İstanbul 15:00). */
export const SIMDI = Date.parse('2026-11-22T12:00:00Z');

export const sonucMesaji = (rapor: string) => ({
  type: 'result', subtype: 'success', is_error: false, result: rapor, total_cost_usd: 0,
});

export const cevap = (o: unknown) => [BASLANGIC, sonucMesaji(typeof o === 'string' ? o : JSON.stringify(o))];
export const LIMIT = [BASLANGIC, {
  type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour' },
}, { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['limit'] }];

export const bos = (ek: object = {}) => ({ guncellemeler: [], sorular: [], ozet: '', ...ek });

/** Sıradaki mesaj dizilerini her query çağrısında verir; sahte `claude` çıktısı. */
export function sahteClaude(...siralar: (readonly unknown[])[]) {
  const kuyruk = [...siralar];
  const query = vi.fn<ClaudeQuery>(() => sahteSorgu(kuyruk.shift() ?? cevap(bos())));
  const adaptor = new ClaudeAdaptor({ query });
  return { query, adaptor };
}

export function servis(cwd: string, ...siralar: (readonly unknown[])[]) {
  const { query, adaptor } = sahteClaude(...siralar);
  const cikarim = new IntakeCikarimi({ adaptor, hesapId: 'hesap-1', calisanId: 'intake', cwd, simdi: () => SIMDI });
  let n = 0;
  const oturumlar = new IntakeOturumlari({ cikarim, simdi: () => SIMDI, kimlikUret: () => `o-${++n}` });
  return { query, oturumlar };
}
