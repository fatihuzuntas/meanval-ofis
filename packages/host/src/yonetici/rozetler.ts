// Yönetici komutları için risk rozetleri (plan §3): protokolün tek kaynak kuralları (`yoneticiRozetleri`, Cep de
// aynısını yerel hesaplar) ile mevcut kalkan kabuk/karar sınıflandırıcısının birleşimi.
import { basename, posix } from 'node:path';
import { YONETICI_ROZETLERI, yoneticiRozetleri, type YoneticiRozeti } from '@ofis/mobil-protokol';
import { kabukParcalari, komutParcalari, komutSozcukleri } from '../kalkan/kabuk.js';
import { aracYollari, eylemTuru } from '../kalkan/karar.js';

export type { YoneticiRozeti };

const SISTEM_DIZINLERI = ['/usr/bin/', '/bin/', '/usr/sbin/', '/sbin/', '/usr/libexec/'] as const;
const SARMALAYICI = /^(env|sudo|command|builtin|nohup|time|exec)$/;
const DEGISKEN = /^[A-Za-z_][A-Za-z_0-9]*=/;
const AG_KOMUTLARI = new Set(['curl', 'wget', 'scp', 'ssh', 'sftp', 'nc', 'ncat', 'netcat', 'socat', 'rsync', 'ftp', 'telnet', 'fetch']);
const INDIRICI = new Set(['curl', 'wget', 'fetch']);
const KABUK_YORUMLAYICI = /^(sh|bash|zsh|dash|ksh|fish|python[0-9.]*|perl|ruby|node|eval)$/;
const SILME_ARACLARI = new Set(['shred', 'srm', 'wipe']);
const DISK_SILME = /^(erase|zerodisk|deletevolume|deletecontainer)/i;
const GUVEN_CAPASI_YOLLARI = /(?:^|[\s"'=:/])(?:\/private)?\/etc\/sudoers(?:\.d)?(?:\/|$|[\s"'`;&|])|\/Library\/PrivilegedHelperTools(?:\/|$|[\s"'`;&|])|\/var\/db\/meanval-kok(?:\/|$|[\s"'`;&|])/i;
const LAUNCHD_YOLU = /(?:^|\/)Library\/Launch(?:Daemons|Agents)(?:\/|$)/;
const KEYCHAIN_YOLU = /(?:^|\/)Library\/Keychains(?:\/|$)|\.keychain(?:-db)?(?:$|[\s"'`;&|])/i;
const UZAK_BETIK_BORU = /\b(?:curl|wget|fetch)\b[^|]*\|\s*(?:(?:env|sudo|command)\s+)*(?:\/[\w/.-]*\/)?(?:sh|bash|zsh|dash|ksh|fish|python[0-9.]*|perl|ruby|node)\b/i;
const UZAK_BETIK_IKAME = /\b(?:sh|bash|zsh|dash|ksh|source|\.)\b[^;&|]*(?:<\(|`|\$\()\s*(?:curl|wget|fetch)\b/i;

function guvenliParcalar(komut: string): string[][] {
  try {
    return komutParcalari(komut);
  } catch {
    return kabukParcalari(komut);
  }
}

/** Sarmalayıcı (env/sudo/...) ve ortam atamaları atlandıktan sonraki ham ilk yürütülebilir token. */
function hamIlkIkili(parca: readonly string[]): string | undefined {
  let i = 0;
  while (i < parca.length) {
    const k = parca[i] ?? '';
    if (!SARMALAYICI.test(basename(k)) && !DEGISKEN.test(k) && !k.startsWith('-')) return k;
    if (k === '-u' || k === '--unset' || k === '--user') i++;
    i++;
  }
  return undefined;
}

function kullaniciYoluMu(yol: string): boolean {
  if (yol.startsWith('~') || yol.startsWith('$')) return true;
  if (!yol.includes('/')) return false;
  if (!yol.startsWith('/')) return true;
  if (/[$\x60]/.test(yol)) return true;
  const temiz = posix.normalize(yol);
  return !SISTEM_DIZINLERI.some((onek) => temiz.startsWith(onek));
}

function kabukBetikYoluKullaniciMi(sozler: readonly string[]): boolean {
  const [ad, ...args] = sozler;
  if (ad === undefined) return false;
  if (ad === 'source' || ad === '.') {
    const hedef = args[0];
    return hedef !== undefined && (kullaniciYoluMu(hedef) || !hedef.startsWith('/'));
  }
  if (!/^(sh|bash|zsh|dash|ksh)$/.test(ad)) return false;
  if (args.some((a) => /^-[a-z]*c[a-z]*$/i.test(a))) return false;
  const dosya = args.find((a) => !a.startsWith('-') && !/^[<>]/.test(a));
  return dosya !== undefined && (kullaniciYoluMu(dosya) || !dosya.startsWith('/'));
}

function kaliciSilmeMi(komut: string, parcalar: readonly string[][]): boolean {
  try {
    if (eylemTuru({ ad: 'Bash', girdi: { command: komut } })?.tur === 'silme.kalici') return true;
  } catch {
    // kalkan ayrıştırma sınırı aşılırsa parça tabanlı denetimle sürer
  }
  for (const parca of parcalar) {
    const [ad, ...args] = komutSozcukleri(parca);
    if (ad === undefined) continue;
    if (SILME_ARACLARI.has(ad) || /^(mkfs|newfs)/.test(ad)) return true;
    if (ad === 'rm' && args.some((a) => /^-[a-zA-Z]*[rR]/.test(a) || a === '--recursive')) return true;
    if (ad === 'diskutil' && args.some((a) => DISK_SILME.test(a))) return true;
    if (ad === 'dd' && args.some((a) => a.startsWith('of='))) return true;
    if (ad === 'find' && args.includes('-delete')) return true;
  }
  return false;
}

function uzakBetikMi(komut: string, parcalar: readonly string[][]): boolean {
  if (UZAK_BETIK_BORU.test(komut) || UZAK_BETIK_IKAME.test(komut)) return true;
  if (!/[|`]|<\(|\$\(/.test(komut)) return false;
  let indiriciGoruldu = false;
  for (const parca of parcalar) {
    const ad = komutSozcukleri(parca)[0];
    if (ad === undefined) continue;
    if (INDIRICI.has(ad)) indiriciGoruldu = true;
    else if (indiriciGoruldu && KABUK_YORUMLAYICI.test(ad)) return true;
  }
  return false;
}

function kullaniciYurutulebilirMi(parcalar: readonly string[][]): boolean {
  for (const parca of parcalar) {
    const ham = hamIlkIkili(parca);
    if (ham !== undefined && kullaniciYoluMu(ham)) return true;
    if (kabukBetikYoluKullaniciMi(komutSozcukleri(parca))) return true;
  }
  return false;
}

function guvenCapasiMi(komut: string, parcalar: readonly string[][]): boolean {
  if (GUVEN_CAPASI_YOLLARI.test(komut) || KEYCHAIN_YOLU.test(komut)) return true;
  for (const parca of parcalar) {
    const [ad, ...args] = komutSozcukleri(parca);
    if (ad === undefined) continue;
    if (ad === 'visudo' || ad === 'security') return true;
    if ((ad === 'defaults' && args[0] === 'write') || ad === 'plutil' || ad === 'PlistBuddy') {
      if (args.some((a) => LAUNCHD_YOLU.test(a))) return true;
    }
  }
  try {
    const hedefler = aracYollari({ ad: 'Bash', girdi: { command: komut } });
    if (hedefler.some((yol) => LAUNCHD_YOLU.test(yol))) return true;
  } catch {
    if (LAUNCHD_YOLU.test(komut)) return true;
  }
  return false;
}

function agMi(komut: string, parcalar: readonly string[][]): boolean {
  try {
    if (eylemTuru({ ad: 'Bash', girdi: { command: komut } })?.tur === 'uzak.kabuk') return true;
  } catch {
    // parça tabanlı denetimle sürer
  }
  for (const parca of parcalar) {
    const ad = komutSozcukleri(parca)[0];
    if (ad !== undefined && AG_KOMUTLARI.has(ad)) return true;
  }
  return false;
}

/** Komuttan yinelenmeyen risk rozetlerini protokol sırasıyla çıkarır (protokol kuralları ∪ kalkan sınıflandırıcısı). */
export function rozetCikar(komut: string): YoneticiRozeti[] {
  const parcalar = guvenliParcalar(komut);
  const bulunan = new Set<YoneticiRozeti>(yoneticiRozetleri(komut));
  if (kaliciSilmeMi(komut, parcalar)) bulunan.add('kalici_silme');
  if (uzakBetikMi(komut, parcalar)) bulunan.add('uzak_betik');
  if (kullaniciYurutulebilirMi(parcalar)) bulunan.add('kullanici_yurutulebilir');
  if (guvenCapasiMi(komut, parcalar)) bulunan.add('guven_capasi');
  if (agMi(komut, parcalar)) bulunan.add('ag');
  return YONETICI_ROZETLERI.filter((r) => bulunan.has(r));
}
