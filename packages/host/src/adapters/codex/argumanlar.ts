// Codex argv kurucu (plan §6.4, S2): erişim profiline göre `codex exec --json` ve `exec resume`.
// Prompt argv'ye girmez; son argüman `-` ile stdin'den okunur.
import { isAbsolute } from 'node:path';
import type { Erisim, KosuTanimi } from '@ofis/contracts';

export interface CodexArgSecenekleri {
  /** Hesabın kendi CODEX_HOME'u var (ek hesap): kimlik dosya deposu bayrağı eklenir (§9.1). */
  ekHesap?: boolean;
  /** `aracsiz` profilde yapılandırılmış çıktı şeması (mutlak yol). */
  ciktiSemasi?: string;
  /** M13 tek-MCP profili (`mcpProfili.ts`): yalnız `-c mcp_servers.blender.*` çiftleri. */
  mcpProfili?: readonly string[];
}

const MCP_PROFIL_DEGERI = /^mcp_servers\.blender\.(?:command|args)=/;

/** Profil argümanları yalnız Blender sunucusu çiftleri olabilir; aksi halde koşu başlamaz. */
function mcpProfilArgumanlari(t: KosuTanimi, sec: CodexArgSecenekleri): string[] {
  const a = sec.mcpProfili ?? [];
  if (a.length === 0) return [];
  if (t.erisim === 'aracsiz') throw new Error('Codex: araçsız profilde MCP yüklenmez');
  for (let i = 0; i < a.length; i += 2) {
    if (a[i] !== '-c' || !MCP_PROFIL_DEGERI.test(a[i + 1] ?? '')) throw new Error('Codex: geçersiz MCP profili');
  }
  return [...a];
}

/** Tam erişimde geçici köklere yazma kapalıdır. Ağ kararı kalkan profiline bağlıdır. */
const TAM_SANDBOX: readonly string[] = [
  '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true',
  '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
];
/** Araçsızlık: code mode host kapalıyken `exec` aracı ölüdür (S2 §7). */
const ARACSIZ: readonly string[] = ['--disable', 'code_mode_host'];

const MODEL_DESENI = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const OTURUM_DESENI = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function yolDogrula(yol: string, ad: string): string {
  if (!isAbsolute(yol) || /[\r\n\0]/.test(yol)) throw new Error(`Codex: ${ad} mutlak ve tek satır olmalı`);
  return yol;
}

function ortakArgumanlar(t: KosuTanimi, sec: CodexArgSecenekleri): string[] {
  if (!MODEL_DESENI.test(t.model)) throw new Error('Codex: geçersiz model adı');
  const a = ['--json', '--skip-git-repo-check'];
  // Kalkan açıkken kullanıcı MCP'si yüklenmez (§6.4); araçsız profilde her zaman.
  if (t.kalkan || t.erisim === 'aracsiz') a.push('--ignore-user-config');
  // Kullanıcı yapılandırması yine yüklenmez; yalnız profilin tek sunucusu eklenir.
  a.push(...mcpProfilArgumanlari(t, sec));
  if (sec.ekHesap) a.push('-c', 'cli_auth_credentials_store="file"');
  a.push('-m', t.model);
  if (t.effort !== undefined) {
    // Codex için üst sınır high.
    const effort = t.effort === 'xhigh' || t.effort === 'max' ? 'high' : t.effort;
    a.push('-c', `model_reasoning_effort="${effort}"`);
  }
  return a;
}

function semaArgumanlari(erisim: Erisim, sec: CodexArgSecenekleri): string[] {
  if (erisim !== 'aracsiz' || sec.ciktiSemasi === undefined) return [];
  return ['--output-schema', yolDogrula(sec.ciktiSemasi, 'çıktı şeması')];
}

/** cwd dışındaki, yinelenmeyen ek dizinler. */
function ekDizinler(t: KosuTanimi): string[] {
  const sonuc: string[] = [];
  for (const d of t.ekDizinler) {
    yolDogrula(d, 'ek dizin');
    if (d !== t.cwd && !sonuc.includes(d)) sonuc.push(d);
  }
  return sonuc;
}

/** İlk koşu: `codex exec --json … -C <cwd> [--add-dir …] -`. */
export function headlessArgumanlari(t: KosuTanimi, sec: CodexArgSecenekleri = {}): string[] {
  const cwd = yolDogrula(t.cwd, 'cwd');
  const a = ['exec', ...ortakArgumanlar(t, sec)];
  switch (t.erisim) {
    case 'tam':
      a.push('-s', 'workspace-write', ...TAM_SANDBOX, '-c', `sandbox_workspace_write.network_access=${!t.kalkan}`, '-C', cwd);
      for (const d of ekDizinler(t)) a.push('--add-dir', d);
      break;
    case 'salt-okunur':
      a.push('-s', 'read-only', '-C', cwd);
      break;
    case 'aracsiz':
      a.push('-s', 'read-only', ...ARACSIZ, ...semaArgumanlari(t.erisim, sec), '-C', cwd);
      break;
  }
  for (const yol of t.ekler ?? []) a.push('-i', yolDogrula(yol, 'görsel eki'));
  a.push('-');
  return a;
}

/**
 * Devam: `codex exec resume <threadId> … -`. Resume `-s/-C/--add-dir` almaz ve sandbox'ı miras
 * almaz (S2 §4): sandbox `-c sandbox_mode=…` ile her seferinde yeniden verilir, cwd spawn cwd'sidir.
 */
export function resumeArgumanlari(t: KosuTanimi, sec: CodexArgSecenekleri = {}): string[] {
  const oturum = t.resumeSessionId;
  if (oturum === undefined || !OTURUM_DESENI.test(oturum)) throw new Error('Codex: resume için geçerli thread_id yok');
  yolDogrula(t.cwd, 'cwd');
  const a = ['exec', 'resume', oturum, ...ortakArgumanlar(t, sec)];
  switch (t.erisim) {
    case 'tam': {
      a.push('-c', 'sandbox_mode="workspace-write"', ...TAM_SANDBOX, '-c', `sandbox_workspace_write.network_access=${!t.kalkan}`);
      const ek = ekDizinler(t);
      // BELİRSİZ (S2 §4): resume'da --add-dir yok; ek dizin writable_roots ile verilir.
      if (ek.length > 0) a.push('-c', `sandbox_workspace_write.writable_roots=${JSON.stringify(ek)}`);
      break;
    }
    case 'salt-okunur':
      a.push('-c', 'sandbox_mode="read-only"');
      break;
    case 'aracsiz':
      a.push('-c', 'sandbox_mode="read-only"', ...ARACSIZ, ...semaArgumanlari(t.erisim, sec));
      break;
  }
  // Yanıt görselleri de iliştirilir (`codex exec resume -i`); yalnız prompt'taki yol ajana görsel vermez.
  for (const yol of t.ekler ?? []) a.push('-i', yolDogrula(yol, 'görsel eki'));
  a.push('-');
  return a;
}
