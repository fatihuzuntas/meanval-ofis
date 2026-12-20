import { describe, expect, it } from 'vitest';
import type { ClaudePreToolUse } from '../../src/adapters/claude/sdk.js';
import { finansKaynakli } from '../../src/finansCalisani/kanca.js';

function kur(bagli: boolean): { kanca: ClaudePreToolUse; girdiler: unknown[] } {
  const girdiler: unknown[] = [];
  const ic: ClaudePreToolUse = (ham) => { girdiler.push(ham); return Promise.resolve({}); };
  return { kanca: finansKaynakli(ic, () => bagli), girdiler };
}
const sec = { signal: new AbortController().signal };

describe('finansKaynakli', () => {
  it('bağlı finans sunucusunun kayıtlı aracına SDK kaynağı ekler', async () => {
    const { kanca, girdiler } = kur(true);
    await kanca({ tool_name: 'mcp__ofis-finans__odendi', tool_input: {} }, 'a', sec);
    expect(girdiler[0]).toMatchObject({ mcp_server: { name: 'ofis-finans', source: 'sdk' } });
  });

  it('bağ yoksa, araç kayıtlı değilse ya da CLI kaynak gönderdiyse girdiyi değiştirmez', async () => {
    const yok = kur(false);
    const g = { tool_name: 'mcp__ofis-finans__odendi', tool_input: {} };
    await yok.kanca(g, 'a', sec);
    expect(yok.girdiler[0]).toBe(g);
    const bilinmez = kur(true);
    const h = { tool_name: 'mcp__ofis-finans__ozel_arac', tool_input: {} };
    await bilinmez.kanca(h, 'a', sec);
    expect(bilinmez.girdiler[0]).toBe(h);
    const kaynakli = kur(true);
    const c = { tool_name: 'mcp__ofis-finans__odendi', tool_input: {}, mcp_server: { name: 'ofis-finans', source: 'claudeai' } };
    await kaynakli.kanca(c, 'a', sec);
    expect(kaynakli.girdiler[0]).toBe(c);
  });
});
