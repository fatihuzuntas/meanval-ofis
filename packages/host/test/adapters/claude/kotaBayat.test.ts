// Koşu içi son kota kaydı bayatlayınca silinir: eski red yoklamada `limitli` üretip kilidi uzatmaz.
import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import type { ClaudeQuery } from '../../../src/adapters/claude/sdk.js';
import { BASLANGIC, SONUC, kosu, sahteSorgu } from './yardimci.js';

const T = Date.parse('2026-11-24T09:00:00Z');
const DK = 60_000;

async function reddedilmis(resetsAt?: number) {
  const zaman = { saat: T };
  const sorgu = sahteSorgu([BASLANGIC, {
    type: 'rate_limit_event',
    rate_limit_info: { status: 'rejected', utilization: 1, ...(resetsAt === undefined ? {} : { resetsAt }) },
  }, SONUC]);
  const yoklama = vi.fn(async () => ({ models: [{ value: 'sonnet' }], claude_code_version: 'sahte-surum' }));
  const query = vi.fn<ClaudeQuery>(({ prompt }) =>
    typeof prompt === 'string' ? sorgu : { ...sorgu, initializationResult: yoklama });
  const adaptor = new ClaudeAdaptor({ query, simdi: () => zaman.saat });
  const t = kosu();
  expect(await adaptor.baslat(t, () => undefined).bitti).toMatchObject({ durum: 'limitli' });
  return { adaptor, zaman, hesapId: t.hesapId };
}

describe('Claude koşu içi kota kaydı bayatlığı', () => {
  it('sıfırlanması geçen red yoklamada limitli dönmez', async () => {
    const reset = (T + 30 * DK) / 1000;
    const { adaptor, zaman, hesapId } = await reddedilmis(reset);
    zaman.saat = T + 31 * DK;
    const d = await adaptor.yokla(hesapId);
    expect(d.durum).toBe('hazir');
    expect(d).not.toHaveProperty('resetsAt');
  });

  it('resetsAt yoksa kayıt 60 dakika geçerli kalır', async () => {
    const { adaptor, zaman, hesapId } = await reddedilmis();
    zaman.saat = T + 59 * DK;
    expect(await adaptor.yokla(hesapId)).toMatchObject({ durum: 'limitli' });
    zaman.saat = T + 61 * DK;
    const d = await adaptor.yokla(hesapId);
    expect(d.durum).not.toBe('limitli');
    expect(d).not.toHaveProperty('resetsAt');
  });

  it('resetsAt yoksa tam 60. dakikada kayıt bayattır (kota kilidiyle aynı sınır)', async () => {
    const { adaptor, zaman, hesapId } = await reddedilmis();
    zaman.saat = T + 60 * DK;
    expect((await adaptor.yokla(hesapId)).durum).not.toBe('limitli');
  });

  it('gelecekteki sıfırlanmada limitli kalır', async () => {
    const reset = (T + 5 * 60 * DK) / 1000;
    const { adaptor, zaman, hesapId } = await reddedilmis(reset);
    zaman.saat = T + 2 * 60 * DK;
    expect(await adaptor.yokla(hesapId)).toMatchObject({ durum: 'limitli', resetsAt: reset });
  });
});
