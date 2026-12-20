// Finans koşusunun PreToolUse kancası sarmalayıcısı (claudeAdaptor bağlar). Yalnız sınıflandırma girdisini tamamlar.
import type { ClaudePreToolUse } from '../adapters/claude/sdk.js';
import { ARAC_ADLARI as FINANS_ARAC_ADLARI } from './semalar.js';

export const FINANS_MCP = 'ofis-finans';

/**
 * Finans koşusunda host'un bağladığı `ofis-finans` SDK araçlarının kanca girdisine kaynak eklenir (CLI kancada sunucu
 * kaynağını göndermeyebilir); kalkan muafiyeti yalnız bu kaynakla verilir. Bağ yoksa, araç kayıtlı değilse ya da CLI
 * kaynak gönderdiyse girdi değişmez.
 */
export function finansKaynakli(kanca: ClaudePreToolUse, bagli: () => boolean): ClaudePreToolUse {
  return (ham, aracId, sec) => {
    const g = typeof ham === 'object' && ham !== null && !Array.isArray(ham) ? Object.fromEntries(Object.entries(ham)) : null;
    const ad = typeof g?.tool_name === 'string' ? /^mcp__ofis-finans__(.+)$/.exec(g.tool_name)?.[1] : undefined;
    if (g === null || !bagli() || ad === undefined || !FINANS_ARAC_ADLARI.has(ad) || g.mcp_server !== undefined) return kanca(ham, aracId, sec);
    return kanca({ ...g, mcp_server: { name: FINANS_MCP, source: 'sdk' } }, aracId, sec);
  };
}

