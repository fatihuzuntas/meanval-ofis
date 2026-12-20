// Gömülü terminalin Coolify MCP sarıcısı: host'un terminal başına yazdığı betik (kosular/<termId>, 0700). Claude
// CLI onu mcp.json'dan başlatır; betik token'ı Keychain'den okur ve yalnız @masonator/coolify-mcp çocuğunun env'ine
// verir. Giriş modülü, panel adresi ve Keychain adları betiğe gömülüdür: argv ve env'den okunmaz (başka bir
// .mcp.json sarıcıyı başka modülle ya da panelle başlatıp token alamaz). Token diske, argv'ye, loga, PTY env'ine girmez.
import { chmod } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { atomikYaz } from '../ipc/token.js';

export const COOLIFY_SARICI_ADI = 'coolify-sarici.mjs';
/** Panel başına dosya adı parçası: yalnız güvenli karakter (yol ayırıcı, nokta yok). */
const PANEL_DOSYA = /^[A-Za-z0-9_-]{1,64}$/;
/** Sarıcının okuyabileceği tek ad alanı (geliştirmede ofis.dev.*). */
export const COOLIFY_SIR_ADI = /^ofis\.(dev\.)?coolify\.[A-Za-z0-9._-]+$/;

export interface CoolifySariciHedefi {
  /** Paketli @masonator/coolify-mcp giriş modülü (mutlak). */
  giris: string;
  /** Panel adresi (http/https). */
  url: string;
  /** Keychain servis adları; sıra önemli (önce yazma). */
  sirlar: readonly string[];
  /** Verilirse dosya `coolify-sarici-<panelId>.mjs` (aynı dizinde birden çok panel); betiğe gömülmez. */
  panelId?: string;
}

/** Sarıcı dosya adı; panelId yoksa projenin paneli için tarihsel sabit ad. */
export function coolifySariciAdi(panelId?: string): string {
  if (panelId === undefined) return COOLIFY_SARICI_ADI;
  if (!PANEL_DOSYA.test(panelId)) throw new Error('Coolify panel kimliği geçersiz');
  return `coolify-sarici-${panelId}.mjs`;
}

function hedefDenetle(h: CoolifySariciHedefi): void {
  if (!isAbsolute(h.giris) || /[\0\r\n]/.test(h.giris)) throw new Error('Coolify MCP girişi mutlak olmalı');
  const u = URL.canParse(h.url) ? new URL(h.url) : null;
  if (u === null || (u.protocol !== 'https:' && u.protocol !== 'http:')) throw new Error('Coolify panel adresi geçersiz');
  if (h.sirlar.length === 0 || !h.sirlar.every(ad => COOLIFY_SIR_ADI.test(ad))) throw new Error('Coolify anahtar adı geçersiz');
}

export async function coolifySariciYaz(dizin: string, hedef: CoolifySariciHedefi, securityYolu = '/usr/bin/security'): Promise<string> {
  if (!isAbsolute(dizin) || !isAbsolute(securityYolu)) throw new Error('Coolify sarıcı yolları mutlak olmalı');
  hedefDenetle(hedef);
  const yol = join(dizin, coolifySariciAdi(hedef.panelId));
  await atomikYaz(yol, coolifySariciKaynagi(hedef, securityYolu));
  await chmod(yol, 0o700);
  return yol;
}

/** Betik yalnız Node çekirdek modülleriyle çalışır; değerler JSON olarak gömülür, `securityYolu` test dikişidir. */
export function coolifySariciKaynagi(hedef: CoolifySariciHedefi, securityYolu = '/usr/bin/security'): string {
  hedefDenetle(hedef);
  return String.raw`import { execFileSync, spawn } from 'node:child_process';

const SECURITY = ${JSON.stringify(securityYolu)};
const GIRIS = ${JSON.stringify(hedef.giris)};
const URL_ = ${JSON.stringify(hedef.url)};
const ADLAR = ${JSON.stringify(hedef.sirlar)};
const GECERLI = /^[!-~]{1,4096}$/;
const MIRAS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'TMPDIR'];

function oku(ad) {
  try {
    const deger = execFileSync(SECURITY, ['find-generic-password', '-s', ad, '-a', 'ofis', '-w'], {
      encoding: 'utf8', timeout: 5000, maxBuffer: 8192, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return GECERLI.test(deger) ? deger : undefined;
  } catch {
    return undefined;
  }
}

let token;
for (const ad of ADLAR) {
  token = oku(ad);
  if (token !== undefined) break;
}
if (token === undefined) {
  process.stderr.write('Coolify MCP başlatılamadı: anahtar yok\n');
  process.exit(1);
}
const env = {};
for (const ad of MIRAS) if (typeof process.env[ad] === 'string') env[ad] = process.env[ad];
env.COOLIFY_BASE_URL = URL_;
env.COOLIFY_ACCESS_TOKEN = token;
token = undefined;
const cocuk = spawn(process.execPath, [GIRIS], { env, stdio: 'inherit' });
for (const sinyal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sinyal, () => cocuk.kill(sinyal));
cocuk.on('error', () => process.exit(1));
cocuk.on('exit', (kod, sinyal) => process.exit(kod ?? (sinyal ? 1 : 0)));
`;
}
