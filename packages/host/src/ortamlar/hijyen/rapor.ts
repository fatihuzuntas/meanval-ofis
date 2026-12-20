import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { HijyenRaporu, HijyenUyarisi, McpOzet, OfisYaml } from '@ofis/contracts';
import type { KomutCalistirici } from '../../surec/gozlem.js';
import { coolifyMcpAdlari, hataSatiri, mcpDosyasiOku, mcpTablosunuIsle, nesneMi, uyari } from './mcp.js';
import { ayarYedekleri, gitHijyenCalistirici, projeHijyeni } from './projeler.js';
import { codexMcpAyristir } from './toml.js';

export interface HijyenSecenekleri {
  home?: string;
  saat?: () => number;
  calistir?: KomutCalistirici;
  projeYolu?: (id: string, yol: string) => string;
}
export const BOS_HIJYEN: HijyenRaporu = {
  source: 'yerel_dosya', observedAt: null, confidence: 'unknown', stale: false, mcp: [], uyarilar: [],
};

interface McpDosyasi {
  saglayici: McpOzet['saglayici'];
  yol: string;
  etiket: string;
  projeId?: string;
  claudeKok?: boolean;
}

async function mcpDosyasiniIncele(d: McpDosyasi, kayitlar: McpOzet[], uyarilar: HijyenUyarisi[]): Promise<void> {
  const ek = d.projeId === undefined ? {} : { projeId: d.projeId };
  const sonuc = await mcpDosyasiOku(d.yol);
  if (sonuc.durum !== 'okundu') {
    if (sonuc.durum === 'okunamadi') uyarilar.push(uyari('okunamadi', d.etiket, ek));
    return;
  }
  const { metin } = sonuc;
  if (d.saglayici === 'codex') {
    const r = codexMcpAyristir(metin);
    if (r.hataSatiri !== null) uyarilar.push(uyari('ayristirma', d.etiket, { ...ek, satir: r.hataSatiri }));
    if (mcpTablosunuIsle('codex', r.tablo, kayitlar)) uyarilar.push(uyari('duz_metin_sir', d.etiket, ek));
    return;
  }
  let veri: unknown;
  try {
    veri = JSON.parse(metin) as unknown;
  } catch (hata) {
    uyarilar.push(uyari('ayristirma', d.etiket, { ...ek, satir: hataSatiri(hata, metin) }));
    return;
  }
  if (!nesneMi(veri)) {
    uyarilar.push(uyari('ayristirma', d.etiket, { ...ek, satir: 1 }));
    return;
  }
  if (d.claudeKok) {
    // Yalnız kök tablo; projects[*] ve .mcp.json hariç. Tekilleştirmeden önce sınıflanır.
    const coolify = [...new Set(coolifyMcpAdlari(veri['mcpServers']))];
    if (coolify.length > 0) uyarilar.push(uyari('global_coolify_mcp', `${d.etiket} (${coolify.join(', ')})`, ek));
  }
  let sirVar = mcpTablosunuIsle(d.saglayici, veri['mcpServers'], kayitlar);
  if (d.claudeKok && nesneMi(veri['projects'])) {
    for (const v of Object.values(veri['projects'])) {
      if (nesneMi(v)) sirVar = mcpTablosunuIsle('claude', v['mcpServers'], kayitlar) || sirVar;
    }
  }
  if (sirVar) uyarilar.push(uyari('duz_metin_sir', d.etiket, ek));
}

function kokBul(yol: string, home: string): string {
  return resolve(yol === '~' ? home : yol.startsWith('~/') ? join(home, yol.slice(2)) : yol);
}

/** Ev dizini altındaki yolu "~" ile kısaltır; ev hem verilen hem gerçek (sembolik bağsız) yoluyla eşlenir. */
function evKisalt(yol: string | null, evler: readonly string[]): string | null {
  if (yol === null) return null;
  for (const ev of evler) {
    if (yol === ev) return '~';
    if (yol.startsWith(`${ev}/`)) return `~${yol.slice(ev.length)}`;
  }
  return yol;
}

async function evYollari(home: string): Promise<string[]> {
  const verilen = resolve(home);
  const gercek = await realpath(verilen).catch(() => verilen);
  return [...new Set([verilen, gercek])].filter((ev) => ev !== '/');
}

export async function hijyenRaporuOlustur(veri: OfisYaml | null, sec: HijyenSecenekleri = {}): Promise<HijyenRaporu> {
  const home = sec.home ?? homedir();
  const calistir = sec.calistir ?? gitHijyenCalistirici();
  const dosyalar: McpDosyasi[] = [
    { saglayici: 'claude', yol: join(home, '.claude.json'), etiket: '~/.claude.json', claudeKok: true },
    { saglayici: 'claude', yol: join(home, '.claude/settings.json'), etiket: '~/.claude/settings.json' },
    { saglayici: 'codex', yol: join(home, '.codex/config.toml'), etiket: '~/.codex/config.toml' },
    { saglayici: 'agy', yol: join(home, '.gemini/config/mcp_config.json'), etiket: '~/.gemini/config/mcp_config.json' },
    { saglayici: 'agy', yol: join(home, '.gemini/antigravity/mcp_config.json'), etiket: '~/.gemini/antigravity/mcp_config.json' },
  ];
  const kayitlar: McpOzet[] = [];
  const uyarilar: HijyenUyarisi[] = [];
  for (const d of dosyalar) {
    await mcpDosyasiniIncele(d, kayitlar, uyarilar);
    uyarilar.push(...await ayarYedekleri(d.yol));
  }
  for (const [projeId, p] of Object.entries(veri?.projeler ?? {})) {
    if (!p.yol) continue;
    const kok = sec.projeYolu?.(projeId, p.yol) ?? kokBul(p.yol, home);
    const yol = join(kok, '.mcp.json');
    await mcpDosyasiniIncele({ saglayici: 'claude', yol, etiket: yol, projeId }, kayitlar, uyarilar);
    uyarilar.push(...await projeHijyeni(kok, projeId, calistir));
  }
  for (const h of veri?.hesaplar ?? []) {
    if (h.veriNotu !== 'egitim-kapali') uyarilar.push(uyari('egitim_belirsiz', null, { hesapId: h.id }));
  }
  // Yollar tek biçimde: ev altındakiler "~" ile (canlı tur 19: yedek tam yol, diğerleri "~" idi).
  const evler = await evYollari(home);
  const kisa = uyarilar.map((u) => ({ ...u, yol: evKisalt(u.yol, evler) }));
  return {
    source: 'yerel_dosya', observedAt: (sec.saat ?? Date.now)(), stale: false, confidence: 'verified',
    mcp: [...new Map(kayitlar.map(k => [JSON.stringify(k), k])).values()],
    uyarilar: [...new Map(kisa.map(u => [JSON.stringify(u), u])).values()],
  };
}
