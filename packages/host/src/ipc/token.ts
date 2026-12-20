// host.token (yalnız `ui` rolü) ve koşu başına süreli `kanca` token'ları (plan §3.2 madde 3, §7.4).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { open, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

export const TOKEN_DOSYASI = 'host.token';
export const TOKEN_BAYT = 32;
const DOSYA_MODU = 0o600;

/** Dosyayı geçici adla 0600 açıp yazar, fsync eder ve yerine taşır. */
export async function atomikYaz(hedef: string, icerik: string): Promise<void> {
  const gecici = `${hedef}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  // 'wx': var olan dosyanın (ör. sembolik bağ) üzerine yazma.
  const tutamac = await open(gecici, 'wx', DOSYA_MODU);
  try {
    await tutamac.writeFile(icerik, 'utf8');
    await tutamac.chmod(DOSYA_MODU); // umask'tan bağımsız
    await tutamac.sync();
  } catch (hata) {
    await tutamac.close();
    await rm(gecici, { force: true });
    throw hata;
  }
  await tutamac.close();
  try {
    await rename(gecici, hedef);
  } catch (hata) {
    await rm(gecici, { force: true });
    throw hata;
  }
}

/** Yalnız bellekte yeni token üretir (diske yazmaz). */
export function tokenOlustur(): string {
  return randomBytes(TOKEN_BAYT).toString('hex');
}

/** Token'ı `<dizin>/host.token` dosyasına 0600 ve atomik yazar. */
export async function tokenYaz(dizin: string, token: string): Promise<void> {
  const yol = join(dizin, TOKEN_DOSYASI);
  await atomikYaz(yol, `${token}\n`);
  const bilgi = await stat(yol);
  if ((bilgi.mode & 0o777) !== DOSYA_MODU) throw new Error(`${yol} modu 0600 değil`);
}

/** Yeni token üretir, diske yazar ve döndürür (kısayol; host önce `tokenAyarla` çağırır). */
export async function tokenUret(dizin: string): Promise<string> {
  const token = tokenOlustur();
  await tokenYaz(dizin, token);
  return token;
}

/** İstemci tarafı (main, testler) için token okuma. */
export async function tokenOku(dizin: string): Promise<string> {
  return (await readFile(join(dizin, TOKEN_DOSYASI), 'utf8')).trim();
}

/**
 * Sabit zamanlı karşılaştırma. Uzunluk farkı sızmasın diye iki taraf da önce
 * SHA-256 ile sabit uzunluğa indirilir.
 */
export function tokenEsit(beklenen: string, gelen: unknown): boolean {
  if (typeof gelen !== 'string' || beklenen.length === 0) return false;
  const a = createHash('sha256').update(beklenen, 'utf8').digest();
  const b = createHash('sha256').update(gelen, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/** Kapanışta token dosyasını siler (yalnız içerik bizim token'ımızsa). */
export async function tokenSil(dizin: string, token: string): Promise<void> {
  const yol = join(dizin, TOKEN_DOSYASI);
  try {
    if (tokenEsit(token, (await readFile(yol, 'utf8')).trim())) await rm(yol, { force: true });
  } catch {
    // dosya yoksa sorun değil
  }
}

interface KancaKaydi {
  token: string;
  runId: string;
  bitis: number;
}

/**
 * Kanca token'ları yalnız bellekte durur; koşuya bağlıdır ve süresi dolar.
 * Bir koşu birden çok push yapabileceği için süre içinde yeniden kullanılabilir
 * (plan §7.4 "tek koşuluk"); koşu bitince `iptal` edilir.
 */
export class KancaTokenDeposu {
  readonly #kayitlar = new Map<string, KancaKaydi>();
  readonly #saat: () => number;

  constructor(saat: () => number = Date.now) {
    this.#saat = saat;
  }

  uret(runId: string, sureMs: number): string {
    if (runId.length === 0) throw new Error('runId boş olamaz');
    if (!Number.isFinite(sureMs) || sureMs <= 0) throw new Error('Kanca token süresi pozitif olmalı');
    const token = tokenOlustur();
    this.#kayitlar.set(token, { token, runId, bitis: this.#saat() + sureMs });
    return token;
  }

  /** Token geçerliyse koşu kimliğini döndürür. Tüm kayıtlar sabit zamanlı karşılaştırılır. */
  dogrula(gelen: unknown): string | null {
    const simdi = this.#saat();
    let bulunan: string | null = null;
    for (const kayit of [...this.#kayitlar.values()]) {
      if (kayit.bitis <= simdi) {
        this.#kayitlar.delete(kayit.token);
        continue;
      }
      // Erken çıkış yok: eşleşme konumu zamanlamadan okunmasın.
      if (tokenEsit(kayit.token, gelen) && bulunan === null) bulunan = kayit.runId;
    }
    return bulunan;
  }

  iptal(runId: string): void {
    for (const [token, kayit] of this.#kayitlar) if (kayit.runId === runId) this.#kayitlar.delete(token);
  }

  get sayi(): number {
    return this.#kayitlar.size;
  }
}
