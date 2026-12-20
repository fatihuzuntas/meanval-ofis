// Koşu başına git kanca dizini (plan §7.4): `<veri>/git-kanca/<runId>/` altında her standart
// kanca adı için dağıtıcı + ofis adımı istemcisi. Koşu ortamına `GIT_CONFIG_COUNT` ile bağlanır;
// global git config'e ve `~/.git-hooks`'a hiçbir zaman yazılmaz.
import { chmod, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { OrtamSecenekleri } from '../surec/ortam.js';
import { ozelDizinHazirla } from '../yollar.js';
import { dagiticiKaynagi, ISTEMCI_DOSYASI, istemciKaynagi, KANCA_ADLARI } from './kancaBetikleri.js';

export const GIT_KANCA_DIZIN_ADI = 'git-kanca';
/** Host el sıkışması için bağlantı sınırı. */
export const VARSAYILAN_BEKLEME_MS = 15 * 60_000;

const RUN_ID_DESENI = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export interface KancaDiziniSecenekleri {
  /** Örn. `<AppSupport>/git-kanca` (mutlak). */
  kokDizin: string;
  runId: string;
  /** Ofis adımını koşturacak Node; varsayılan host'un kendi ikilisi. */
  nodeYolu?: string;
  beklemeMs?: number;
}

function kosuDizini(kokDizin: string, runId: string): string {
  if (!isAbsolute(kokDizin)) throw new Error('Kanca kök dizini mutlak olmalı');
  if (!RUN_ID_DESENI.test(runId) || runId === '.' || runId === '..') throw new Error('Geçersiz runId');
  return join(kokDizin, runId);
}

/** Dizini (0700) kurar, dağıtıcıyı tüm kanca adlarına (0700) yazar; dizin yolunu döndürür. */
export async function kancaDiziniHazirla(sec: KancaDiziniSecenekleri): Promise<string> {
  const dizin = kosuDizini(sec.kokDizin, sec.runId);
  await ozelDizinHazirla(sec.kokDizin);
  await rm(dizin, { recursive: true, force: true });
  await ozelDizinHazirla(dizin);
  const istemciYolu = join(dizin, ISTEMCI_DOSYASI);
  await yaz(istemciYolu, istemciKaynagi({ beklemeMs: sec.beklemeMs ?? VARSAYILAN_BEKLEME_MS }), 0o600);
  const dagitici = dagiticiKaynagi({ nodeYolu: sec.nodeYolu ?? process.execPath, istemciYolu });
  for (const ad of KANCA_ADLARI) await yaz(join(dizin, ad), dagitici, 0o700);
  return dizin;
}

async function yaz(yol: string, icerik: string, mod: number): Promise<void> {
  await writeFile(yol, icerik, { encoding: 'utf8', mode: mod, flag: 'wx' });
  await chmod(yol, mod);
}

export async function kancaDiziniTemizle(kokDizin: string, runId: string): Promise<void> {
  await rm(kosuDizini(kokDizin, runId), { recursive: true, force: true });
}

export interface KancaTokenKaynagi {
  kancaTokenUret(runId: string, sureMs: number): string;
  kancaTokenIptal(runId: string): void;
}

export interface KosuKancasiSecenekleri extends KancaDiziniSecenekleri {
  sunucu: KancaTokenKaynagi;
  /** Host soketi (`OFIS_SOCK`). */
  soketYolu: string;
  /** Sonlu süre eski çağıranlar için kabul edilir; yetki koşu kapanışında iptal edilir. */
  tokenSureMs: number;
}

export type KosuKancaOrtami = NonNullable<OrtamSecenekleri['kanca']>;

export interface KosuKancasi {
  kanca: KosuKancaOrtami;
  /**
   * Token'ı iptal eder (açık kanca bağlantıları kopar). Dizin bilerek SİLİNMEZ: koşudan artakalan
   * bir süreç push denerse dağıtıcı çalışır ve iptal edilmiş token'la kapalı başarısız olur;
   * dizin silinseydi git kancasız push ederdi. Eski dizinler `kancaDiziniTemizle` ile, yetim
   * süreç temizliğinden sonra silinir.
   */
  temizle(): void;
}

/**
 * Kalkanı açık bir koşu için kancayı kurar: dizin + koşu token'ı. Dönen `kanca`
 * `kosuOrtami` üzerinden adaptöre verilir (`kosuKancaOrtami` doğrular).
 */
export async function kosuKancasiKur(sec: KosuKancasiSecenekleri): Promise<KosuKancasi> {
  if (!isAbsolute(sec.soketYolu)) throw new Error('Soket yolu mutlak olmalı');
  const gitKancaDizini = await kancaDiziniHazirla(sec);
  // Onay beklerken duvar saati ilerler. Koşu bitişi ve host kapanışı token'ı iptal eder.
  const token = sec.sunucu.kancaTokenUret(sec.runId, Number.MAX_SAFE_INTEGER);
  return {
    kanca: { OFIS_RUN_ID: sec.runId, OFIS_SOCK: sec.soketYolu, OFIS_KANCA_TOKEN: token, gitKancaDizini },
    temizle: () => sec.sunucu.kancaTokenIptal(sec.runId),
  };
}
