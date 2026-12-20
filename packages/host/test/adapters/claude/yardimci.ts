import type { KosuTanimi } from '@ofis/contracts';
import { vi } from 'vitest';
import type { ClaudeQuery, ClaudeSorgu } from '../../../src/adapters/claude/sdk.js';

export function kosu(ek: Partial<KosuTanimi> = {}): KosuTanimi {
  return {
    runId: 'kosu-1', calisanId: 'calisan-1', hesapId: 'hesap-1',
    cwd: '/proje', ekDizinler: ['/calisan'], model: 'sonnet', erisim: 'tam', kalkan: true,
    prompt: 'Görev metni', ekTalimat: 'Ofis kuralları',
    tavan: { maxTurns: 8, zamanAsimiDk: 1 }, ...ek,
  };
}

export const BASLANGIC = { type: 'system', subtype: 'init', session_id: 'claude-oturum' };
export const SONUC = { type: 'result', subtype: 'success', is_error: false, result: 'tamam', total_cost_usd: 0 };

export function sahteSorgu(mesajlar: readonly unknown[] = [BASLANGIC, SONUC]) {
  return {
    async *[Symbol.asyncIterator]() { yield* mesajlar; },
    close: vi.fn(),
    supportedModels: vi.fn(async () => [{ value: 'sonnet' }]),
  } satisfies ClaudeSorgu;
}

export function sahteQuery(mesajlar?: readonly unknown[]) {
  const sorgu = sahteSorgu(mesajlar);
  return { sorgu, query: vi.fn<ClaudeQuery>(() => sorgu) };
}
