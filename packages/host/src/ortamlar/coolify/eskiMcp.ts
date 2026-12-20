// Eski global Coolify MCP adları (karar 3): kullanıcı kapsamlı `.claude.json` kök `mcpServers` içinde komutu ya da
// argümanı `coolify-mcp` geçen kayıtlar. Dosya yalnız OKUNUR; env değerlerine bakılmaz, okuma hatası boş liste verir.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { COOLIFY_MCP_ADI } from './mcpSunucu.js';

// deniedMcpServers.serverName'e yalnız güvenli ad gider (geçersiz ad tüm --settings'i bozmasın).
const AD = /^[A-Za-z0-9_-]{1,64}$/;

const nesneMi = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Varsayılan hesapta `~/.claude.json`, ek hesapta `<CLAUDE_CONFIG_DIR>/.claude.json`. */
export function claudeJsonYolu(configDizini?: string, home: string = homedir()): string {
  return configDizini === undefined ? join(home, '.claude.json') : join(configDizini, '.claude.json');
}

export async function eskiCoolifyMcpAdlari(configDizini?: string, home: string = homedir()): Promise<string[]> {
  let ham: unknown;
  try {
    ham = JSON.parse(await readFile(claudeJsonYolu(configDizini, home), 'utf8'));
  } catch {
    return [];
  }
  const sunucular = nesneMi(ham) ? ham['mcpServers'] : undefined;
  if (!nesneMi(sunucular)) return [];
  return Object.entries(sunucular).flatMap(([ad, v]) => {
    if (!nesneMi(v) || ad === COOLIFY_MCP_ADI || !AD.test(ad)) return [];
    const parcalar = [v['command'], ...(Array.isArray(v['args']) ? v['args'] : [])];
    return parcalar.some(p => typeof p === 'string' && p.includes('coolify-mcp')) ? [ad] : [];
  });
}
