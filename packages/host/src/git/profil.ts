// Host git'in iki profili (plan §7.4, S4 spike `gitProfil.mjs`'in TypeScript taşıması):
// tarama/anlık görüntü → depo kaynaklı hiçbir program çalışmaz; onaylı push → yönlendiren
// ya da program çalıştıran depo ayarı varsa ret, deponun kancaları kapalı.
import { stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { gitCalistir, gitZorunlu, type GitCiktisi } from './calistir.js';

const STATIK_TARAMA_ARGUMANLARI: readonly string[] = Object.freeze([
  '--no-pager',
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false',
  '-c', 'diff.external=',
  '-c', 'core.pager=cat',
  '-c', 'credential.helper=',
  '-c', 'core.sshCommand=false',
  '-c', 'core.gitProxy=',
  '-c', 'core.askPass=',
  '-c', 'core.alternateRefsCommand=',
  '-c', 'log.showSignature=false',
  '-c', 'gpg.program=/usr/bin/false',
  '-c', 'gpg.ssh.program=/usr/bin/false',
  '-c', 'protocol.allow=never',
]);

// Rastgele adlı sürücüleri kapatan genel bayrak yok; depo config'inden okunup tek tek sıfırlanır.
const DINAMIK_SURUCU_DESENI = /^(?:filter\..+\.(?:clean|smudge|process|required)|diff\..+\.(?:command|textconv)|merge\..+\.driver|credential\..+\.helper)$/;

export interface ConfigKaydi {
  anahtar: string;
  deger: string;
}

/**
 * Tarama profili ortamı: sistem/global config, istem ve dış diff/ssh/pager kapalı. Temel
 * ortamdaki tüm `GIT_*` atılır (koşu kancası `GIT_CONFIG_*` ya da `GIT_DIR` sızmasın).
 */
export function taramaOrtami(temel: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    ...gitsizOrtam(temel),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_PAGER: 'cat',
    PAGER: 'cat',
    GIT_SSH_COMMAND: 'false',
    GIT_ASKPASS: '/usr/bin/false',
    GIT_EDITOR: 'false',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_REPLACE_OBJECTS: '1',
  };
}

/**
 * Onaylı push ortamı: global config (ör. `credential.helper=osxkeychain`) ve SSH ajanı korunur;
 * temel ortamın `GIT_*` değişkenleri atılır, istem kapalı (asılı kalmaz).
 */
export function pushOrtami(temel: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  // Host'un kendi config seçimi (ör. test/sandbox global dosyası) korunur; repo kaynaklı değildir.
  const korunan: NodeJS.ProcessEnv = {};
  for (const ad of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) if (temel[ad] !== undefined) korunan[ad] = temel[ad];
  return { ...gitsizOrtam(temel), ...korunan, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_EDITOR: 'false', GIT_NO_REPLACE_OBJECTS: '1' };
}

function gitsizOrtam(temel: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const ortam: NodeJS.ProcessEnv = {};
  for (const [ad, deger] of Object.entries(temel)) {
    if (deger === undefined || /^GIT_/i.test(ad)) continue;
    ortam[ad] = deger;
  }
  return ortam;
}

/** `config --list --null` çıktısını çözer (değer yoksa boş dizge). */
export function configCoz(ham: string): ConfigKaydi[] {
  const kayitlar: ConfigKaydi[] = [];
  for (const parca of ham.split('\0')) {
    if (!parca) continue;
    const nl = parca.indexOf('\n');
    kayitlar.push(nl === -1 ? { anahtar: parca, deger: '' } : { anahtar: parca.slice(0, nl), deger: parca.slice(nl + 1) });
  }
  return kayitlar;
}

/**
 * Yalnız depo kapsamındaki (local + worktree + include.path) config çiftlerini depo programı
 * çalıştırmadan okur. Git deposu değilse `GitHatasi` fırlatır.
 */
export async function depoYapilandirmasiniOku(depo: string): Promise<ConfigKaydi[]> {
  const env = taramaOrtami();
  await gitZorunlu([...STATIK_TARAMA_ARGUMANLARI, '-C', depo, 'rev-parse', '--git-dir'], { env });
  const ham = await gitCalistir(
    ['--no-pager', '-c', 'core.pager=cat', '-C', depo, 'config', '--includes', '--list', '--null'],
    { env },
  );
  // Boş config'te `config --list` 0 döner; 1 = anahtar yok (bazı sürümler). Diğerleri hata.
  if (ham.kod !== 0 && ham.kod !== 1) throw new Error(`git config okunamadı (${ham.kod})`);
  return configCoz(ham.stdout);
}

/** Statik bayraklar + depodaki her özel sürücü için sıfırlama (`-c anahtar=`). */
export function dinamikSifirlama(kayitlar: readonly ConfigKaydi[]): string[] {
  const args: string[] = [];
  const sifirlanan = new Set<string>();
  for (const { anahtar } of kayitlar) {
    if (!DINAMIK_SURUCU_DESENI.test(anahtar) || sifirlanan.has(anahtar)) continue;
    sifirlanan.add(anahtar);
    args.push('-c', /^filter\..+\.required$/.test(anahtar) ? `${anahtar}=false` : `${anahtar}=`);
  }
  return args;
}

/**
 * Tarama profili bayrakları. Depo okunamazsa (git deposu değil) yalnız statik bayraklar;
 * o durumda zaten sürücü tanımı da okunamaz.
 */
export async function taramaArgumanlari(depo?: string): Promise<string[]> {
  const args = [...STATIK_TARAMA_ARGUMANLARI];
  if (depo === undefined) return args;
  try {
    return [...args, ...dinamikSifirlama(await depoYapilandirmasiniOku(depo))];
  } catch {
    return args;
  }
}

/** `diff`, `log`, `show` için zorunlu ek bayraklar (textconv/dış diff çalışmasın). */
export function taramaAltKomutArgumanlari(altKomut: string): string[] {
  return altKomut === 'diff' || altKomut === 'log' || altKomut === 'show' ? ['--no-ext-diff', '--no-textconv'] : [];
}

/** Depoda tarama profiliyle git çalıştırır (`-C depo` + alt komut bayrakları eklenir). */
export async function taramaGit(
  depo: string,
  altArgs: readonly string[],
  ekOrtam: Readonly<Record<string, string>> = {},
): Promise<GitCiktisi> {
  const [alt, ...kalan] = altArgs;
  if (alt === undefined) throw new Error('Alt komut gerekli');
  const args = [...(await taramaArgumanlari(depo)), '-C', depo, alt, ...taramaAltKomutArgumanlari(alt), ...kalan];
  return gitCalistir(args, { env: { ...taramaOrtami(), ...ekOrtam } });
}

/**
 * Onaylı push bayrakları: deponun (ve global) kancaları, fsmonitor, imzalı push ve `ext::`
 * taşıyıcısı kapalı. Atıf denetimini host push'tan önce kendisi yapar (22 Kas kararı).
 */
export function pushArgumanlari(): string[] {
  return [
    '--no-pager',
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.fsmonitor=false',
    '-c', 'core.pager=cat',
    '-c', 'push.gpgSign=false',
    '-c', 'protocol.ext.allow=never',
  ];
}

export interface PushOnKontrolSonucu {
  izin: boolean;
  nedenler: string[];
  uyarilar: string[];
}

export const PRE_PUSH_UYARISI = 'bu depoda pre-push kancası var, bu gönderimde çalışmaz';

/** Depo kapsamında tanımlıysa onaylı push'u reddeden anahtar (küçük harf). */
function yasakNedeni(anahtar: string): string | null {
  if (anahtar === 'core.sshcommand') return 'core.sshCommand tanımlı';
  if (anahtar === 'core.gitproxy') return 'core.gitProxy tanımlı';
  if (anahtar === 'core.askpass') return 'core.askPass tanımlı';
  if (/^remote\..+\.(?:receivepack|uploadpack|vcs)$/.test(anahtar)) return `${anahtar} tanımlı`;
  if (/^url\..+\.(?:insteadof|pushinsteadof)$/.test(anahtar)) return `${anahtar} yönlendirmesi tanımlı`;
  if (anahtar === 'credential.helper' || /^credential\..+\.helper$/.test(anahtar)) return `depo yerelinde ${anahtar} tanımlı`;
  if (anahtar === 'protocol.allow' || /^protocol\..+\.allow$/.test(anahtar)) return `${anahtar} tanımlı`;
  return null;
}

/** Depo `pre-push` kancası (yerel `core.hooksPath` ya da `.git/hooks`) çalıştırılabilir mi. */
export async function prePushKancasiVarMi(depo: string, kayitlar: readonly ConfigKaydi[]): Promise<boolean> {
  let kancaDizini: string | null = null;
  for (const { anahtar, deger } of kayitlar) {
    if (anahtar === 'core.hookspath' && deger.trim() !== '') kancaDizini = deger.trim();
  }
  let aday: string;
  if (kancaDizini !== null) {
    const genis = kancaDizini.startsWith('~/') ? join(process.env['HOME'] ?? '', kancaDizini.slice(2)) : kancaDizini;
    aday = isAbsolute(genis) ? join(genis, 'pre-push') : resolve(depo, genis, 'pre-push');
  } else {
    const c = await gitCalistir([...STATIK_TARAMA_ARGUMANLARI, '-C', depo, 'rev-parse', '--git-common-dir'], { env: taramaOrtami() });
    if (c.kod !== 0) return false;
    const ortak = c.stdout.trim();
    aday = join(isAbsolute(ortak) ? ortak : resolve(depo, ortak), 'hooks', 'pre-push');
  }
  try {
    const st = await stat(aday);
    return st.isFile() && (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

/**
 * Onaylı push öncesi depo yapılandırma denetimi. Yalnız depo kapsamı okunur; global
 * `osxkeychain` akışı bozulmaz. Depo okunamazsa kapalı başarısızlık.
 */
export async function pushOnKontrol(depo: string): Promise<PushOnKontrolSonucu> {
  const uyarilar: string[] = [];
  let kayitlar: ConfigKaydi[];
  try {
    kayitlar = await depoYapilandirmasiniOku(depo);
  } catch (hata) {
    const mesaj = hata instanceof Error ? hata.message : String(hata);
    return { izin: false, nedenler: [`git-config-okunamadi: ${mesaj.split('\n')[0] ?? ''}`], uyarilar };
  }
  const nedenler = new Set<string>();
  for (const { anahtar, deger } of kayitlar) {
    if (deger.trim() === '') continue;
    const neden = yasakNedeni(anahtar);
    if (neden !== null) nedenler.add(neden);
  }
  if (await prePushKancasiVarMi(depo, kayitlar)) uyarilar.push(PRE_PUSH_UYARISI);
  return { izin: nedenler.size === 0, nedenler: [...nedenler], uyarilar };
}
