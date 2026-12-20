// Codex `--json` satırı → normalize olay gövdeleri (plan §6.4 olay eşlemesi, S2 §2 kataloğu).
// Durumsuzdur: `turn.completed` → `usage` + `done{rapor:''}`; raporu (son ajan mesajı) akış doldurur.
import type { KosuOlayiGovdesi } from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';
import type { AyrismisOlay } from '../ortak/saglayiciTipi.js';

type Nesne = Record<string, unknown>;
type AracTuru = Extract<KosuOlayiGovdesi, { type: 'tool_use' }>['kind'];
type Faz = 'start' | 'end';

/** Ölümcül olmayan hata kodları; diğer kodlar koşuyu bitirir. */
export const OLUMCUL_OLMAYAN_KODLAR: ReadonlySet<string> = new Set(['oge_hatasi', 'yeniden_baglaniyor']);
const OZET_SINIRI = 200;
// `--disable code_mode_host` ile beklenen uyarı (S2 §7): yok sayılır.
const KOD_MODU_UYARISI = /Code Mode is unavailable/i;

function nesneMi(d: unknown): d is Nesne {
  return typeof d === 'object' && d !== null && !Array.isArray(d);
}
function metin(d: unknown): string | undefined {
  return typeof d === 'string' ? d : undefined;
}
function sayi(d: unknown): number {
  return typeof d === 'number' && Number.isFinite(d) && d > 0 ? Math.floor(d) : 0;
}
function kisalt(m: string): string {
  const tek = m.replaceAll(/\s+/g, ' ').trim();
  return tek.length > OZET_SINIRI ? `${tek.slice(0, OZET_SINIRI - 1)}…` : tek;
}

export interface HataSinifi {
  kod: string;
  kurtarilabilir: boolean;
}

/** Hata mesajını sınıflar (metin kazıma yalnız kod/kurtarılabilirlik için; mesaj aynen taşınır). */
export function hataSinifla(mesaj: string): HataSinifi {
  if (/^Reconnecting\b/i.test(mesaj)) return { kod: 'yeniden_baglaniyor', kurtarilabilir: true };
  if (/usage limit|rate limit|quota|too many requests|\b429\b/i.test(mesaj)) return { kod: 'limit', kurtarilabilir: true };
  if (/model\b.*\b(not supported|not found|does not exist|unknown)/i.test(mesaj)) return { kod: 'model_not_found', kurtarilabilir: false };
  if (/not logged in|authenticat|unauthori[sz]ed|\b401\b|codex login/i.test(mesaj)) return { kod: 'oturum_yok', kurtarilabilir: false };
  if (/context window|context length|context_length/i.test(mesaj)) return { kod: 'baglam_asimi', kurtarilabilir: false };
  if (/stream disconnected|network|timed? ?out|connection/i.test(mesaj)) return { kod: 'ag', kurtarilabilir: true };
  return { kod: 'saglayici_hatasi', kurtarilabilir: false };
}

function hataOlaylari(mesaj: string): AyrismisOlay[] {
  const s = hataSinifla(mesaj);
  const hata: AyrismisOlay = { govde: { type: 'error', mesaj, kurtarilabilir: s.kurtarilabilir, kod: s.kod } };
  // Yalnız `rejected` hesabı limitli yapar (§6.2); Codex pencere adını hatada vermez. Limit hatadan önce gelir:
  // sahne koşuyu hatada kapatır (canlı tur bulgu 5; agy ile aynı sıra).
  if (s.kod !== 'limit') return [hata];
  return [{ govde: { type: 'rate_limit', status: 'rejected', window: 'codex' } }, hata];
}

/** `/bin/zsh -lc '…'` sarmalını açar. */
function komutOzeti(komut: string): string {
  const e = /^\/bin\/(?:zsh|bash|sh) -lc (['"])([\s\S]*)\1$/.exec(komut);
  return kisalt(e?.[2] ?? komut);
}

function degisiklikOzeti(d: unknown): string {
  if (!Array.isArray(d)) return 'dosya değişikliği';
  const parcalar = d.filter(nesneMi).map(c => `${metin(c.kind) ?? '?'} ${metin(c.path) ?? '?'}`);
  return kisalt(parcalar.join(', ') || 'dosya değişikliği');
}

function webOzeti(o: Nesne): string {
  const eylem = nesneMi(o.action) ? o.action : {};
  return kisalt(metin(o.query) || metin(eylem.url) || 'web araması');
}

function aracOlayi(o: Nesne, faz: Faz, kind: AracTuru, ad: string, ozet: string, ok: boolean): AyrismisOlay {
  const araId = metin(o.id);
  const durum = metin(o.status);
  const sonu = faz === 'end'
    ? { ok, ...(durum === 'declined' ? { reddedildi: true } : {}) }
    : {};
  return { govde: { type: 'tool_use', phase: faz, kind, ad, ozet, ...sonu, ...(araId === undefined ? {} : { araId }) } };
}

function ogeAyristir(o: unknown, faz: Faz): AyrismisOlay[] {
  if (!nesneMi(o)) return [];
  const durum = metin(o.status);
  const tamam = durum === undefined || durum === 'completed';
  switch (o.type) {
    case 'agent_message': {
      const m = metin(o.text);
      return faz === 'end' && m !== undefined && m !== '' ? [{ govde: { type: 'text', text: m } }] : [];
    }
    case 'reasoning': {
      const m = metin(o.text);
      return faz === 'end' && m !== undefined && m !== '' ? [{ govde: { type: 'reasoning', text: m } }] : [];
    }
    case 'command_execution':
      return [aracOlayi(o, faz, 'command', 'exec_command', komutOzeti(metin(o.command) ?? ''),
        tamam && (o.exit_code === 0 || o.exit_code === undefined))];
    case 'file_change':
      return [aracOlayi(o, faz, 'file_change', 'apply_patch', degisiklikOzeti(o.changes), tamam)];
    case 'web_search':
      return [aracOlayi(o, faz, 'web_search', 'web_search', webOzeti(o), tamam)];
    case 'collab_tool_call': {
      const arac = metin(o.tool) ?? '?';
      return [aracOlayi(o, faz, 'subagent', `collab.${arac}`, kisalt(`alt ajan: ${arac}`), tamam)];
    }
    case 'mcp_tool_call': {
      const ad = `mcp__${metin(o.server) ?? '?'}__${metin(o.tool) ?? '?'}`;
      return [aracOlayi(o, faz, 'mcp', ad, kisalt(ad), tamam && o.error == null)];
    }
    case 'error': {
      const m = metin(o.message) ?? 'Codex öğe hatası';
      if (KOD_MODU_UYARISI.test(m)) return [];
      return [{ govde: { type: 'error', mesaj: m, kurtarilabilir: true, kod: 'oge_hatasi' } }];
    }
    default:
      return [];
  }
}

function kullanimOlaylari(u: unknown): AyrismisOlay[] {
  if (!nesneMi(u)) return [];
  const girdi = sayi(u.input_tokens);
  const onbellek = Math.min(sayi(u.cached_input_tokens), girdi);
  // `in` önbelleksiz girdi, `cache` önbellekten okunan; Claude ile aynı anlam.
  return [{ govde: { type: 'usage', in: girdi - onbellek, out: sayi(u.output_tokens), cache: onbellek } }];
}

/** Tek stdout satırı; JSON değilse veya tanınmazsa []. */
export function codexSatiriAyristir(satir: string): AyrismisOlay[] {
  let veri: unknown;
  try {
    veri = JSON.parse(satir);
  } catch {
    return [];
  }
  if (!nesneMi(veri) || kisiselAlanVarMi(veri)) return [];
  switch (veri.type) {
    case 'thread.started': {
      const id = metin(veri.thread_id);
      return [{ govde: { type: 'started' }, ...(id ? { sessionId: id } : {}) }];
    }
    case 'item.started':
      return ogeAyristir(veri.item, 'start');
    case 'item.completed':
      return ogeAyristir(veri.item, 'end');
    case 'turn.completed':
      return [...kullanimOlaylari(veri.usage), { govde: { type: 'done', rapor: '' } }];
    case 'turn.failed': {
      const hata = nesneMi(veri.error) ? metin(veri.error.message) : undefined;
      return hataOlaylari(hata ?? 'Codex turu başarısız');
    }
    case 'error':
      return hataOlaylari(metin(veri.message) ?? 'Codex hatası');
    default:
      return [];
  }
}

/**
 * Tamamlanan `file_change` öğesinin yolları (S2: `changes:[{path, kind}]`, içerik yok). Yerel commit
 * sahipliği için ham satırdan okunur; reddedilen/başarısız değişiklik sayılmaz.
 */
export function dosyaDegisiklikYollari(satir: string): string[] {
  let veri: unknown;
  try {
    veri = JSON.parse(satir);
  } catch {
    return [];
  }
  if (!nesneMi(veri) || veri.type !== 'item.completed' || !nesneMi(veri.item)) return [];
  const o = veri.item;
  if (o.type !== 'file_change' || o.status === 'failed' || o.status === 'declined' || !Array.isArray(o.changes)) return [];
  return o.changes.filter(nesneMi).flatMap((c) => {
    const yol = metin(c.path);
    return yol !== undefined && yol.length > 0 && !yol.includes('\0') ? [yol] : [];
  });
}
