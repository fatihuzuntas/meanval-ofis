// Gömülü Claude terminali: komut kurucu, beyaz liste ortam ve node-pty sarmalayıcısı (S16 kesin karar 2).
// Kabuk yok; soru argv'de `--` ayırıcısından sonra kalır, soru yoksa `--` de yok (boş terminal, sıfır token). Bypass bayrakları kurucuda reddedilir; izin kipi
// yalnız TERMINAL_IZIN_KIPLERI (olağan iş bypassPermissions + ayar.json geniş allow, ilan kipi default; --dangerously-* yasak).
// Miras CLAUDE_*/CLAUDECODE ortamı geçmez (S16 §3: transkripti kapatıyor); OAuth token'ı okunmaz.
// Telemetri ve hata raporu kapalı; NONESSENTIAL_TRAFFIC bilerek yok (Remote Control, bkz. TERMINAL_KAPATMALARI).
import { delimiter, dirname, isAbsolute } from 'node:path';
import { ptyYukle, type NodePty } from './ptyYukle.js';

export interface PtyDinlemeBirak { dispose(): void }

/** Gerçek node-pty'ye bağımlı olmayan dar PTY akış arayüzü. */
export interface PtyAkis {
  onData(dinleyici: (veri: string | Uint8Array) => void): PtyDinlemeBirak | (() => void) | void;
  pause(): void;
  resume(): void;
}

export interface PtyCikisi { exitCode: number; signal?: number }

/** Servisin kullandığı PTY yüzü; testte sahtesi verilir. */
export interface PtySureci extends PtyAkis {
  readonly pid: number;
  /** Ön plan süreç adı (node-pty `pty.process`; isteğe bağlı). */
  readonly process?: string;
  write(veri: string): void;
  resize(cols: number, rows: number): void;
  kill(sinyal?: string): void;
  onExit(dinleyici: (cikis: PtyCikisi) => void): PtyDinlemeBirak | (() => void) | void;
}

export interface PtySecenekleri { cwd: string; env: Record<string, string>; cols: number; rows: number }
export type PtyBaslatici = (bin: string, args: readonly string[], sec: PtySecenekleri) => PtySureci;

/** Dinleyici bırakma: node-pty `IDisposable`, işlev ya da hiçbiri. */
export function dinlemeyiBirak(birak: PtyDinlemeBirak | (() => void) | void): void {
  if (birak === undefined) return;
  try { if (typeof birak === 'function') birak(); else birak.dispose(); } catch { /* yok say */ }
}

/** node-pty'yi ilk spawn'da yükleyen başlatıcı (boş ofiste modül hiç yüklenmez). */
export function nodePtyBaslatici(yukle: () => NodePty = () => ptyYukle()): PtyBaslatici {
  return (bin, args, sec) => {
    const p = yukle().spawn(bin, [...args], { name: 'xterm-256color', cwd: sec.cwd, env: sec.env, cols: sec.cols, rows: sec.rows });
    return {
      pid: p.pid,
      get process() { return p.process; },
      onData: (f) => p.onData(f), onExit: (f) => p.onExit(f),
      pause: () => p.pause(), resume: () => p.resume(),
      write: (v) => p.write(v), resize: (c, r) => p.resize(c, r), kill: (s) => p.kill(s),
    };
  };
}

export class YasakBayrakHatasi extends Error {
  constructor() {
    super('Terminal komutunda izin atlatma bayrağı kullanılamaz');
    this.name = 'YasakBayrakHatasi';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// eslint-disable-next-line no-control-regex
const KONTROL = /[\x00-\x1f\x7f]/g;

/** Terminalde kabul edilen izin kipleri; kalkan kancasının `ask`/`deny` kararı ikisinde de geçerlidir. */
// bypassPermissions yalnız gömülü terminalde (Kullanıcının açık izni, 28 Kas; CLAUDE.md sert kısıtlar istisnası).
export const TERMINAL_IZIN_KIPLERI = ['default', 'acceptEdits', 'bypassPermissions'] as const;
export type TerminalIzinKipi = typeof TERMINAL_IZIN_KIPLERI[number];
const KIPLER: ReadonlySet<string> = new Set(TERMINAL_IZIN_KIPLERI);

export interface TerminalKomutGirdisi {
  bin: string;
  sessionId: string;
  ayarYolu: string;
  chrome: boolean;
  baslangic: { tur: 'yeni'; soru?: string | undefined; baslik?: string | undefined } | { tur: 'surdur'; soru?: string | undefined };
  /** Verilmezse `default`. */
  izinKipi?: TerminalIzinKipi | undefined;
  /** kosular/<termId>/mcp.json (Coolify sarıcısı); mutlak. */
  mcpConfigYolu?: string | undefined;
  /** Remote Control (claude.ai/mobil); ad proje ya da hedef etiketidir, prompt asla. */
  uzaktan?: { ad: string } | undefined;
}

/**
 * `--` öncesindeki bayraklarda izin atlatma yoktur; izin kipi yalnız TERMINAL_IZIN_KIPLERI. Değerler (başlık, yol)
 * bayrak değildir: başlık tireyle başlayamaz (baslikTemizle), içinde bu sözcükler geçse de terminal açılır.
 */
export function bayraklariDenetle(args: readonly string[]): void {
  const ayirici = args.indexOf('--');
  const on = ayirici === -1 ? args : args.slice(0, ayirici);
  on.forEach((arg, i) => {
    const kucuk = arg.toLowerCase();
    if (kucuk.startsWith('-') && /dangerously|permission-prompt-tool/.test(kucuk)) throw new YasakBayrakHatasi();
    if (kucuk.startsWith('--permission-mode=') && !KIPLER.has(arg.slice('--permission-mode='.length))) throw new YasakBayrakHatasi();
    if (kucuk === '--permission-mode' && !KIPLER.has(on[i + 1] ?? '')) throw new YasakBayrakHatasi();
  });
}

/** Başlık argv'de bayrak sanılmasın: kontrol karakterleri ve baştaki tireler atılır. */
export function baslikTemizle(baslik: string | undefined): string | undefined {
  const temiz = baslik?.replace(KONTROL, ' ').trim().replace(/^-+\s*/, '').slice(0, 120);
  return temiz === undefined || temiz.length === 0 ? undefined : temiz;
}

/** Remote Control adı: kontrol karakterleri atılır, bayrak sanılmaz, ≤ 60 karakter; boşsa sabit ad. */
export function uzakAdTemizle(ad: string): string {
  const temiz = ad.replace(KONTROL, ' ').trim().replace(/^[-\s]+/, '').slice(0, 60).trim();
  return temiz.length === 0 ? 'Meanval Ofis' : temiz;
}

export function terminalKomutuKur(g: TerminalKomutGirdisi): { bin: string; args: string[] } {
  if (!isAbsolute(g.bin) || /[\0\r\n]/.test(g.bin)) throw new Error('Claude ikilisi mutlak yol olmalı');
  if (!UUID.test(g.sessionId)) throw new Error('Oturum kimliği UUID olmalı');
  if (!isAbsolute(g.ayarYolu)) throw new Error('Terminal ayar yolu mutlak olmalı');
  if (g.mcpConfigYolu !== undefined && (!isAbsolute(g.mcpConfigYolu) || /[\0\r\n]/.test(g.mcpConfigYolu))) {
    throw new Error('MCP yapılandırma yolu mutlak olmalı');
  }
  const args = g.baslangic.tur === 'surdur' ? ['--resume', g.sessionId] : ['--session-id', g.sessionId];
  args.push('--settings', g.ayarYolu, '--permission-mode', g.izinKipi ?? 'default', g.chrome ? '--chrome' : '--no-chrome');
  // --strict-mcp-config yok: hesabın ve projenin kendi MCP'leri de yüklenir.
  if (g.mcpConfigYolu !== undefined) args.push('--mcp-config', g.mcpConfigYolu);
  const uzakAd = g.uzaktan === undefined ? undefined : uzakAdTemizle(g.uzaktan.ad);
  if (uzakAd !== undefined) args.push('--remote-control', uzakAd);
  if (g.baslangic.tur === 'yeni') {
    // RC açıkken `-n` hiç verilmez: prompt türevi başlık claude.ai'ye gitmez, Geçmiş başlığı da proje adına
    // çökmez (customTitle boş kalır, CLI özeti kullanılır). RC adı yalnız `--remote-control` ile gider.
    const ad = uzakAd === undefined ? baslikTemizle(g.baslangic.baslik) : undefined;
    if (ad !== undefined) args.push('-n', ad);
  }
  // Yeni oturumda ilk soru, sürdürmede yeni mesaj (`--resume <id> … -- <metin>`); soru yoksa istemsiz açılır.
  if (g.baslangic.soru !== undefined && g.baslangic.soru.length > 0) args.push('--', g.baslangic.soru);
  bayraklariDenetle(args);
  return { bin: g.bin, args };
}

/** Miras alınan değişkenler (beyaz liste); `LC_*` ayrıca geçer. Yalnız bu anahtarların değeri okunur. */
const MIRAS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR'] as const;
const VARSAYILAN_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
/**
 * Telemetri ve hata raporu kapalı (SDK yoluyla aynı). NONESSENTIAL_TRAFFIC bilerek yok: etkileşimli CLI'de
 * Remote Control ve /usage gibi kullanıcının kullandığı özellikleri kapatır (SDK'da da RC koşusunda silinir).
 */
export const TERMINAL_KAPATMALARI = {
  DISABLE_TELEMETRY: '1',
  DISABLE_ERROR_REPORTING: '1',
} as const;

export interface TerminalOrtamGirdisi {
  /** Seçilen hesabın CLAUDE_CONFIG_DIR'i; varsayılan hesapta verilmez. */
  hesapDizini?: string | undefined;
  kanca: { OFIS_SOCK: string; OFIS_KANCA_TOKEN: string; OFIS_TERM_ID: string };
  /** Claude ikilisinin dizini PATH'in başına eklenir (`#!/usr/bin/env node` betiği için). */
  bin?: string;
  /** Çalışma kökü; PWD bilinçli olarak buna ayarlanır (node-pty mirası yerine). */
  cwd?: string;
}

function temizDeger(deger: string | undefined): deger is string {
  return deger !== undefined && !deger.includes('\0');
}

export function terminalOrtami(kaynak: NodeJS.ProcessEnv, g: TerminalOrtamGirdisi): Record<string, string> {
  const ortam: Record<string, string> = {};
  // Değer yalnız izinli anahtar için okunur; diğer anahtarların (ör. OAuth) değerine hiç dokunulmaz.
  const anahtarlar = [...MIRAS, ...Object.keys(kaynak).filter((ad) => ad.startsWith('LC_'))];
  for (const ad of anahtarlar) {
    const deger = kaynak[ad];
    if (temizDeger(deger)) ortam[ad] = deger;
  }
  const yollar = (ortam.PATH ?? VARSAYILAN_PATH).split(delimiter).filter((y) => y.length > 0);
  const binDizini = g.bin === undefined ? undefined : dirname(g.bin);
  ortam.PATH = [...new Set(binDizini === undefined ? yollar : [binDizini, ...yollar])].join(delimiter);
  ortam.TERM = 'xterm-256color';
  ortam.COLORTERM = 'truecolor';
  if (g.cwd !== undefined) {
    if (!isAbsolute(g.cwd)) throw new Error('Çalışma kökü mutlak olmalı');
    ortam.PWD = g.cwd;
  }
  if (g.hesapDizini !== undefined) {
    if (!isAbsolute(g.hesapDizini)) throw new Error('Hesap dizini mutlak olmalı');
    ortam.CLAUDE_CONFIG_DIR = g.hesapDizini;
  }
  Object.assign(ortam, TERMINAL_KAPATMALARI);
  ortam.OFIS_SOCK = g.kanca.OFIS_SOCK;
  ortam.OFIS_KANCA_TOKEN = g.kanca.OFIS_KANCA_TOKEN;
  ortam.OFIS_TERM_ID = g.kanca.OFIS_TERM_ID;
  return ortam;
}
