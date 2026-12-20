// Kota kusuru: tembel SDK sarmalayıcısı control isteklerini iletmiyordu; gerçek host'ta Claude yoklaması
// CLI'yi hiç başlatmadan 'bilinmiyor' dönüyordu. Sarmalayıcı yolu burada sahte SDK ile sınanır.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../src/adapters/claude/claudeAdaptor.js';
import type { ClaudeQuery } from '../../src/adapters/claude/sdk.js';
import { tembelSdkQuery } from '../../src/baslat/adaptorler.js';

const sdk = vi.hoisted(() => ({
  init: vi.fn(async (): Promise<unknown> => ({ models: [{ value: 'sonnet' }], claude_code_version: '9.9.9' })),
  modeller: vi.fn(async (): Promise<unknown> => [{ value: 'sonnet' }]),
  kullanim: vi.fn<(sec?: { skipBehaviors?: boolean }) => Promise<unknown>>(async () => ({
    rate_limits_available: true,
    rate_limits: { five_hour: { utilization: 64, resets_at: '2026-11-23T11:40:00Z' } },
  })),
  kapat: vi.fn(),
}));

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: () => ({
    async *[Symbol.asyncIterator]() { yield* []; },
    close: sdk.kapat,
    initializationResult: sdk.init,
    supportedModels: sdk.modeller,
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: sdk.kullanim,
  }),
}));

function girdi(): Parameters<ClaudeQuery>[0] {
  return { prompt: 'deneme', options: {} as Parameters<ClaudeQuery>[0]['options'] };
}

describe('tembel SDK sarmalayıcısı', () => {
  beforeEach(() => vi.clearAllMocks());

  it('control isteklerini yüklenen sorguya iletir', async () => {
    const sorgu = tembelSdkQuery()(girdi());
    expect(await sorgu.initializationResult?.()).toMatchObject({ claude_code_version: '9.9.9' });
    expect(await sorgu.supportedModels?.()).toEqual([{ value: 'sonnet' }]);
    await sorgu.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true });
    expect(sdk.kullanim).toHaveBeenCalledWith({ skipBehaviors: true });
    sorgu.close();
    expect(sdk.kapat).toHaveBeenCalledOnce();
  });

  it('import bitmeden kapatılan sorguda control isteği reddedilir', async () => {
    const sorgu = tembelSdkQuery()(girdi());
    sorgu.close();
    await expect(sorgu.initializationResult?.()).rejects.toThrow();
    expect(sdk.init).not.toHaveBeenCalled();
  });

  it('gerçek host yolu: adaptör yoklaması sarmalayıcıyla hazır ve kota pencereli döner', async () => {
    const d = await new ClaudeAdaptor({ query: tembelSdkQuery() }).yokla('h');
    expect(d).toMatchObject({ hesapId: 'h', durum: 'hazir', surum: '9.9.9', kotaYuzdesi: 64 });
    expect(d.pencereler).toEqual([{ ad: 'five_hour', kullanim: 0.64, sifirlanma: Date.parse('2026-11-23T11:40:00Z') }]);
    expect(d.not).toBeUndefined();
  });
});
