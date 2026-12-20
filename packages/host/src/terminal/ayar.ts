import { realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { TerminalKancaOlayiSemasi, TerminalKapatParamsSemasi } from '@ofis/contracts';
import { atomikYaz } from '../ipc/token.js';
import { COOLIFY_MCP_ADI, ofisCoolifyMcpMi } from '../ortamlar/coolify/mcpSunucu.js';
import { ozelDizinHazirla, terminalEkDizini } from '../yollar.js';
import { terminalEkDizininiHazirla } from './ekDizini.js';
import { terminalKancaIstemcisiYaz } from './kancaIstemci.js';
import type { TerminalIzinKipi } from './pty.js';

export interface TerminalAyarSecenekleri {
  veriDizini: string;
  termId: string;
  nodeYolu?: string;
  /** `false` ise `--resume` ile eski RC oturumu kendiliğinden bağlanmasın diye `disableRemoteControl: true` yazılır. */
  uzaktan?: boolean;
  /** `bypassPermissions` (olağan iş) ya da `acceptEdits`: geniş allow + MCP adları; verilmezse ya da `default` (ilan kipi) bugünkü dar ayar. */
  izinKipi?: TerminalIzinKipi | undefined;
  /** Sorusuz MCP sunucuları (`mcp__<ad>`); ilan kipinde yok. */
  mcpAdlari?: readonly string[] | undefined;
  /** Yüklenmeyecek MCP sunucuları (eski global Coolify kayıtları). */
  engelliMcp?: readonly string[] | undefined;
  /** Ek dizini hazırlanamazsa tek satır (yol ve içerik yok). */
  log?: (satir: string) => void;
}

/** Olağan işte sorusuz araçlar; kalkan kancasının `ask`/`deny` kararı allow kuralından önce gelir (dar küme sorar). */
export const TERMINAL_GENIS_IZIN = [
  'Bash', 'Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task', 'TodoWrite',
] as const;
/** Ofis Coolify sunucularında `search_docs` coolify.io'ya istek atar (yalnız yerel kuralı; SDK profil.ts ile aynı). */
const mcpRet = (adlar: readonly string[]): string[] =>
  [...new Set([COOLIFY_MCP_ADI, ...adlar.filter(ofisCoolifyMcpMi)])].map(ad => `mcp__${ad}__search_docs`);
// deniedMcpServers.serverName ve izin kuralına yalnız güvenli ad gider (geçersiz ad tüm --settings'i bozmasın).
const MCP_AD = /^[A-Za-z0-9_-]{1,64}$/;

function mcpAdlariSuz(adlar: readonly string[] | undefined): string[] {
  return [...new Set((adlar ?? []).filter(ad => MCP_AD.test(ad)))];
}

type EkIzni = Awaited<ReturnType<typeof ekIzinleri>>;

function izinAyari(sec: TerminalAyarSecenekleri, ek: EkIzni): Record<string, unknown> {
  const engelli = mcpAdlariSuz(sec.engelliMcp);
  const denied = engelli.length === 0 ? {} : { deniedMcpServers: engelli.map(serverName => ({ serverName })) };
  if (sec.izinKipi === undefined || sec.izinKipi === 'default') return { permissions: { disableBypassPermissionsMode: 'disable', ...ek }, ...denied };
  const bypass = sec.izinKipi === 'bypassPermissions';
  const adlar = mcpAdlariSuz(sec.mcpAdlari).filter(ad => !engelli.includes(ad));
  const mcp = adlar.map(ad => `mcp__${ad}`);
  return {
    permissions: {
      defaultMode: sec.izinKipi, ...(bypass ? {} : { disableBypassPermissionsMode: 'disable' }),
      additionalDirectories: ek.additionalDirectories, allow: [...TERMINAL_GENIS_IZIN, ...ek.allow, ...mcp], deny: mcpRet(adlar),
    },
    enableAllProjectMcpServers: true,
    ...(bypass ? { skipDangerousModePermissionPrompt: true } : {}),
    ...denied,
  };
}

function kabukArgumani(yol: string): string {
  return "'" + yol.replaceAll("'", "'\"'\"'") + "'";
}

/**
 * PreToolUse fail-closed: kanca hiç başlatılamazsa (node yok, betik eksik/bozuk, çöküş) çıkış 2 Claude CLI'de
 * aracı engeller. İstemci 3 sn'de karar verir; 10 sn zaman aşımı, CLI kabuğu öldürürse `|| exit 2`
 * çalışamayacağı için marjdır. Görünürlük olayları sessiz kalır.
 */
function kancaKomutu(command: string, olay: string): string {
  return olay === 'PreToolUse' ? `${command} ${olay} || exit 2` : `${command} ${olay}`;
}

/** Glob ya da kaçış karakteri taşıyan yol izin kuralında daha geniş eşleşebilir; yalnız ek dizin olarak verilir. */
const KURAL_DISI = /[*?[\]{}\\!()]/;

/**
 * Terminalin kendi ek dizini (yapıştırılan görseller): CLI proje dışı okuma sorusu sormasın. Ayar dosyasında
 * `/yol` dosyaya görelidir; mutlak yol `//` ile yazılır. Sözcüksel ve gerçek yol ikisi de verilir.
 */
export async function ekIzinleri(ekDizini: string): Promise<{ additionalDirectories: string[]; allow: string[] }> {
  const yollar = [...new Set([ekDizini, await realpath(ekDizini)])];
  return { additionalDirectories: yollar, allow: yollar.filter(yol => !KURAL_DISI.test(yol)).map(yol => `Read(/${yol}/**)`) };
}

export async function terminalAyariYaz(sec: TerminalAyarSecenekleri): Promise<string> {
  const nodeYolu = sec.nodeYolu ?? process.execPath;
  const { termId } = TerminalKapatParamsSemasi.parse({ termId: sec.termId });
  if (!isAbsolute(sec.veriDizini) || !isAbsolute(nodeYolu)) throw new Error('Terminal ayar yolları mutlak olmalı');

  const kosular = join(sec.veriDizini, 'kosular');
  const dizin = join(kosular, termId);
  await ozelDizinHazirla(kosular);
  await ozelDizinHazirla(dizin);
  // Ekler veri dizini dışında: kalkan onlara özel istisna tanımaz, her komut kullanır. Kök hazırlanamazsa
  // (yazılamayan üst dizin) terminal eksiz açılır; yapıştırma `ek_gecersiz` ile düşer.
  let ek: EkIzni = { additionalDirectories: [], allow: [] };
  try {
    const ekDizini = terminalEkDizini(sec.veriDizini, termId);
    await terminalEkDizininiHazirla(ekDizini);
    ek = await ekIzinleri(ekDizini);
  } catch {
    sec.log?.('terminal: ek dizini hazırlanamadı, ekler kapalı');
  }
  const istemciYolu = await terminalKancaIstemcisiYaz(dizin);
  const command = `${kabukArgumani(nodeYolu)} ${kabukArgumani(istemciYolu)}`;
  const hooks = Object.fromEntries(TerminalKancaOlayiSemasi.shape.olay.options.map(olay => [
    // S16'da ölçülen biçim: boş matcher tüm araçları kapsar. Olay adı argümandır: stdin bozuk olsa da
    // istemci PreToolUse'da olduğunu bilir ve açık ret verir.
    olay, [{ matcher: '', hooks: [{ type: 'command', command: kancaKomutu(command, olay), timeout: olay === 'PreToolUse' ? 10 : 2 }] }],
  ]));
  const ayarYolu = join(dizin, 'ayar.json');
  const ayar = {
    ...izinAyari(sec, ek),
    // Daha düşük öncelikli ayar kancaları kapatamasın; SDK yolu gibi commit/PR atfı boş.
    disableAllHooks: false,
    ...(sec.uzaktan === false ? { disableRemoteControl: true } : {}),
    attribution: { commit: '', pr: '' },
    hooks,
  };
  await atomikYaz(ayarYolu, JSON.stringify(ayar, null, 2) + '\n');
  return ayarYolu;
}
