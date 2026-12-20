// Yapılandırma okuyucular: yalnız OKUMA (S9 §5). Sır değerleri yalnız bellekte, çocuk sürece geçmek üzere tutulur.
// Okumalar eşzamansız: proje yolu macOS izin onayında takılırsa ana iş parçacığı (IPC, SIGTERM) kilitlenmez.
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { HamSunucu, MCPSaglayici } from './tipler.js';
import { degiskenKaldiMi } from './maske.js';

type Nesne = Record<string, unknown>;

const nesneMi = (v: unknown): v is Nesne => typeof v === 'object' && v !== null && !Array.isArray(v);
const dizgeler = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const dizgeSozluk = (v: unknown): Record<string, string> =>
  nesneMi(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};

async function jsonOku(yol: string): Promise<Nesne | null> {
  try {
    const j: unknown = JSON.parse(await readFile(yol, 'utf8'));
    return nesneMi(j) ? j : null;
  } catch {
    return null;
  }
}

const yolEtiketi = (yol: string, home: string): string => (home === '' ? yol : yol.replaceAll(home, '~'));

export function hamSunucuKur(saglayici: MCPSaglayici, kaynak: string, ad: string, v: Nesne): HamSunucu {
  const url = [v['url'], v['serverUrl'], v['httpUrl']].find((x): x is string => typeof x === 'string') ?? null;
  const tip = v['type'];
  const uzak = url !== null || tip === 'http' || tip === 'sse';
  const komut = typeof v['command'] === 'string' ? v['command'] : null;
  return {
    saglayici,
    kaynak,
    ad,
    tasiyici: uzak ? (tip === 'sse' ? 'sse' : 'http') : 'stdio',
    komutYolu: uzak ? null : komut,
    args: uzak ? [] : dizgeler(v['args']),
    url,
    envDegerleri: dizgeSozluk(v['env']),
    baslikAnahtarlari: Object.keys(dizgeSozluk(v['headers'] ?? v['http_headers'])),
    cwd: typeof v['cwd'] === 'string' ? v['cwd'] : null,
    devreDisi: v['enabled'] === false || v['disabled'] === true,
  };
}

/** Komutun basename'i (çıktıda yalnız bu görünür). */
export const komutAdi = (h: HamSunucu): string | null => (h.komutYolu === null ? null : basename(h.komutYolu));

export function genisletilmemisMi(h: HamSunucu): boolean {
  return degiskenKaldiMi(...h.args, ...Object.values(h.envDegerleri), h.url ?? '');
}

/** Codex TOML: yalnız [mcp_servers.<ad>] ve [mcp_servers.<ad>.env] tabloları için asgari ayrıştırıcı. */
export async function codexOku(yol: string): Promise<HamSunucu[]> {
  const sunucu: Record<string, Nesne> = {};
  let cur: string | null = null;
  let curEnv = false;
  let metin: string;
  try {
    metin = await readFile(yol, 'utf8');
  } catch {
    return []; // eksik dosya olağandır
  }
  for (const ham of metin.split('\n')) {
    const satir = ham.trim();
    const baslik = /^\[mcp_servers\.("?)([^\].]+)\1(\.env)?\]$/.exec(satir);
    if (baslik) {
      cur = baslik[2] ?? null;
      curEnv = baslik[3] !== undefined;
      if (cur !== null) sunucu[cur] ??= { env: {} };
      continue;
    }
    if (satir.startsWith('[')) {
      cur = null;
      continue;
    }
    if (cur === null || satir === '' || satir.startsWith('#')) continue;
    const kv = /^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(satir);
    if (!kv) continue;
    const [, k = '', vh = ''] = kv;
    let deger: unknown;
    try {
      deger = JSON.parse(vh);
    } catch {
      deger = vh.startsWith("'") ? vh.slice(1, -1) : vh;
    }
    const hedef = sunucu[cur];
    if (hedef === undefined) continue;
    if (curEnv) {
      const env = hedef['env'];
      if (nesneMi(env)) env[k] = deger;
    } else hedef[k] = deger;
  }
  return Object.entries(sunucu).map(([ad, v]) => hamSunucuKur('codex', '~/.codex/config.toml', ad, v));
}

/** agy MCP yapılandırmaları (etiket, home'a göre yol). `antigravity-cli/mcp/` araç önbelleğidir, yapılandırma değil. */
const AGY_MCP_DOSYALARI: readonly (readonly [string, string])[] = [
  ['~/.gemini/config/mcp_config.json', '.gemini/config/mcp_config.json'],
  ['~/.gemini/antigravity-cli/mcp_config.json', '.gemini/antigravity-cli/mcp_config.json'],
  ['~/.gemini/antigravity/mcp_config.json (IDE)', '.gemini/antigravity/mcp_config.json'],
];

export interface TopluOkumaGirdisi {
  kaynaklar: readonly MCPSaglayici[];
  projeDizinleri: readonly string[];
  home: string;
}

export async function yapilandirmalariTopla({ kaynaklar, projeDizinleri, home }: TopluOkumaGirdisi): Promise<HamSunucu[]> {
  const k: HamSunucu[] = [];
  const ekle = (s: MCPSaglayici, kaynak: string, tablo: unknown, projeKaynak?: string): void => {
    if (!nesneMi(tablo)) return;
    for (const [ad, v] of Object.entries(tablo)) {
      if (nesneMi(v)) k.push({ ...hamSunucuKur(s, kaynak, ad, v), ...(projeKaynak === undefined ? {} : { projeKaynak }) });
    }
  };
  if (kaynaklar.includes('claude')) {
    const cj = await jsonOku(join(home, '.claude.json')) ?? {};
    ekle('claude', '~/.claude.json (kullanıcı)', cj['mcpServers']);
    if (nesneMi(cj['projects'])) {
      for (const [p, pv] of Object.entries(cj['projects'])) {
        if (nesneMi(pv)) ekle('claude', `~/.claude.json (proje ${yolEtiketi(p, home)})`, pv['mcpServers'], p);
      }
    }
    ekle('claude', '~/.claude/settings.json', (await jsonOku(join(home, '.claude/settings.json')))?.['mcpServers']);
    for (const d of projeDizinleri) {
      ekle('claude', `.mcp.json (${yolEtiketi(d, home)})`, (await jsonOku(join(d, '.mcp.json')))?.['mcpServers'], d);
    }
  }
  if (kaynaklar.includes('codex')) k.push(...await codexOku(join(home, '.codex/config.toml')));
  if (kaynaklar.includes('agy')) {
    // agy CLI ve Antigravity IDE ayrı dosya tutar; aynı ad ikinci kez yoklanmaz (CLI önce).
    for (const [kaynak, yol] of AGY_MCP_DOSYALARI) {
      const tablo = (await jsonOku(join(home, yol)))?.['mcpServers'];
      if (!nesneMi(tablo)) continue;
      const gorulen = new Set(k.filter((h) => h.saglayici === 'agy').map((h) => h.ad));
      ekle('agy', kaynak, Object.fromEntries(Object.entries(tablo).filter(([ad]) => !gorulen.has(ad))));
    }
  }
  return k;
}
