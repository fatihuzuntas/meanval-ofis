// Yönetici (root) komutu açılış kompozisyonu (yonetici-komutlari-plani.md iş 7): `yoneticiKur` + Cep köprüsü kaynağı,
// bind sonrası 0600 `yonetici.sock` dinleme ve üretimde `~/.local/bin/ofis-yonetici` sarıcısı.
// Boş ofis: soket dinlemek alt süreç açmaz; kök yardımcı `durum` (sudo) yalnız Cep bayrağı açıkken liste gönderiminde çağrılır.
import { randomBytes } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TerminalListeSonucu } from '@ofis/contracts';
import type { MobilYoneticiKaynagi } from '../mobil/yonetici.js';
import type { OfisYollari } from '../yollar.js';
import { yoneticiKur, type TokenDogrulayici, type YardimciExecFile, type YoneticiKatmani } from '../yonetici/index.js';

export const SARICI_IMZASI = '# meanval-ofis tarafından yazıldı';
export const SARICI_ADI = 'ofis-yonetici';
export const PAKETLI_ISTEMCI = 'ofis-yonetici.mjs';

export type SariciSonucu = 'yazildi' | 'ayni' | 'kullanici_dosyasi';

export interface SariciGirdisi {
  /** Kullanıcının ev dizini; sarıcı `<ev>/.local/bin/ofis-yonetici`. */
  ev: string;
  soketYolu: string;
  /** Mutlak Node yolu (host'u çalıştıran sistem Node'u). */
  node: string;
  /** Paketli `ofis-yonetici.mjs` yolu. */
  istemci: string;
}

/** POSIX sh tek tırnak alıntısı. */
function tirnakla(deger: string): string {
  return `'${deger.replaceAll("'", `'\\''`)}'`;
}

export function sariciIcerigi(g: Omit<SariciGirdisi, 'ev'>): string {
  return [
    '#!/bin/sh',
    `${SARICI_IMZASI}; her üretim host açılışında yenilenir, elle düzenlemeyin.`,
    `OFIS_YONETICI_SOCK=${tirnakla(g.soketYolu)}`,
    'export OFIS_YONETICI_SOCK',
    `exec ${tirnakla(g.node)} ${tirnakla(g.istemci)} "$@"`,
    '',
  ].join('\n');
}

/** İmza ilk üç satırda mı (kullanıcının kendi dosyası değil mi). */
function bizimMi(icerik: string): boolean {
  return icerik.split('\n', 3).some((satir) => satir.startsWith(SARICI_IMZASI));
}

/** Sarıcıyı atomik yazar (0755). Bağ, dizin ya da imzasız kullanıcı dosyası varsa dokunmaz. */
export async function sariciYaz(g: SariciGirdisi): Promise<SariciSonucu> {
  const dizin = join(g.ev, '.local', 'bin');
  const hedef = join(dizin, SARICI_ADI);
  const icerik = sariciIcerigi(g);
  const mevcut = await lstat(hedef).catch(() => undefined);
  if (mevcut !== undefined) {
    if (!mevcut.isFile()) return 'kullanici_dosyasi';
    const eski = await readFile(hedef, 'utf8');
    if (!bizimMi(eski)) return 'kullanici_dosyasi';
    if (eski === icerik && (mevcut.mode & 0o777) === 0o755) return 'ayni';
  }
  await mkdir(dizin, { recursive: true, mode: 0o755 });
  const gecici = join(dizin, `.${SARICI_ADI}.${randomBytes(6).toString('hex')}.tmp`);
  const dosya = await open(gecici, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o755);
  try {
    await dosya.writeFile(icerik, 'utf8');
    await dosya.chmod(0o755);
    await dosya.close();
    await rename(gecici, hedef);
  } catch (hata) {
    await dosya.close().catch(() => undefined);
    await unlink(gecici).catch(() => undefined);
    throw hata;
  }
  return 'yazildi';
}

export interface YoneticiAcilisKurulumu {
  yollar: Pick<OfisYollari, 'soketDizini' | 'gelistirme'>;
  kayitModu: { readonly acik: boolean };
  /** Kanca token atfı (`IpcSunucusu.kancaTokenDogrula`). */
  tokenDogrula: TokenDogrulayici['dogrula'];
  /** Doğrulanmış terminal isteğinde kartta proje adı için. */
  terminalListe: () => TerminalListeSonucu;
  log: (satir: string) => void;
  saat?: () => number;
  /** Test dikişleri: ev dizini, paket dizini (`host.mjs` yanı), Node yolu, kök yardımcı çağrısı. */
  dikis?: { ev?: string; paketDizini?: string; node?: string; execFile?: YardimciExecFile };
}

export interface YoneticiAcilisi {
  readonly katman: YoneticiKatmani | null;
  /** `mobilKopruKur` girdisine yayılır; katman yoksa boş. */
  readonly mobil: { yonetici?: MobilYoneticiKaynagi };
  /** Bind sonrası: soketi dinler, üretimde sarıcıyı yazar. Fırlatmaz. */
  baslat(): Promise<void>;
  kapat(): Promise<void>;
}

/** termId soket katmanında doğrulanmış terminal tokenından gelir (istemci beyanı değil). */
function projeAdiBul(liste: () => TerminalListeSonucu, termId: string): string | null {
  try {
    const o = liste().oturumlar.find((x) => x.termId === termId);
    return o?.hedef.tur === 'proje' ? o.hedef.ad : null;
  } catch {
    return null;
  }
}

export function yoneticiAcilisKur(k: YoneticiAcilisKurulumu): YoneticiAcilisi {
  let katman: YoneticiKatmani;
  try {
    katman = yoneticiKur({
      soketDizini: k.yollar.soketDizini,
      kayitModu: k.kayitModu,
      tokenDogrulayici: { dogrula: k.tokenDogrula },
      projeAdiCoz: ({ termId }) => projeAdiBul(k.terminalListe, termId),
      log: k.log,
      ...(k.saat === undefined ? {} : { saat: k.saat }),
      ...(k.dikis?.execFile === undefined ? {} : { execFile: k.dikis.execFile }),
    });
  } catch {
    // Soket yolu sınırı aşılırsa yönetici kapalı kalır; host açılışı sürer.
    k.log('yönetici: soket yolu kullanılamıyor, kapalı');
    return { katman: null, mobil: {}, baslat: () => Promise.resolve(), kapat: () => Promise.resolve() };
  }
  const mobil: MobilYoneticiKaynagi = { istekler: katman.istekler, yardimci: katman.yardimci };
  return {
    katman,
    mobil: { yonetici: mobil },
    async baslat() {
      try {
        await katman.soket.dinle();
        k.log('yönetici: soket dinleniyor');
      } catch {
        k.log('yönetici: soket açılamadı');
        return;
      }
      await sariciDenetle(k, katman.soket.yol);
    },
    kapat: () => katman.kapat(),
  };
}

/** Yalnız üretimde ve paketli istemci host paketinin yanındayken sarıcıyı yazar. */
async function sariciDenetle(k: YoneticiAcilisKurulumu, soketYolu: string): Promise<void> {
  if (k.yollar.gelistirme) return;
  const paketDizini = k.dikis?.paketDizini ?? dirname(fileURLToPath(import.meta.url));
  const istemci = join(paketDizini, PAKETLI_ISTEMCI);
  if (!existsSync(istemci)) return;
  try {
    const sonuc = await sariciYaz({ ev: k.dikis?.ev ?? homedir(), soketYolu, node: k.dikis?.node ?? process.execPath, istemci });
    if (sonuc === 'kullanici_dosyasi') k.log(`yönetici: ~/.local/bin/${SARICI_ADI} kullanıcıya ait, yazılmadı`);
    else if (sonuc === 'yazildi') k.log(`yönetici: ~/.local/bin/${SARICI_ADI} yazıldı`);
  } catch {
    k.log(`yönetici: ~/.local/bin/${SARICI_ADI} yazılamadı`);
  }
}
