// Bitmiş göreve yanıt: Kullanıcının mesajı devam koşusunun dizinine (`kosular/<runId>/yanit.txt`, 0600) yazılır;
// motor koşuyu başlatırken bu dosya varsa sabit "kaldığın yerden" yerine mesajı oturuma gönderir.
import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { izinliKomutMetni } from './komut.js';

export const YANIT_DOSYASI = 'yanit.txt';
const RAPOR_ISTEGI = 'Bitirince kısa bir rapor yaz: ne değişti, nasıl doğrulandı, açık kalanlar.';

/**
 * Oturuma giden metin: Claude'da izinli slash komutu ham (yerel komut olarak dağıtılsın), değilse yanıt + rapor
 * isteği. Sağlayıcı verilmezse (eski çağıran) komut da sarılır.
 */
export function yanitPromptu(mesaj: string, saglayici?: string): string {
  const komut = saglayici === 'claude' ? izinliKomutMetni(mesaj) : null;
  if (komut !== null) return komut;
  return `Kullanıcı yanıt verdi:\n\n${mesaj.trim()}\n\n${RAPOR_ISTEGI}`;
}

export function araMesajPromptu(mesaj: string): string {
  return `Kullanıcının ara mesajı (iş sürerken):\n\n${mesaj}`;
}

export function yonlendirmePromptu(mesaj: string): string {
  return `Kullanıcı işi durdurup yönlendirdi:\n\n${mesaj}\n\n${RAPOR_ISTEGI}`;
}

/** Dizin `profilYaz` ile hazırlanmış olmalı; dosya yeni açılır (varsa hata). */
export async function yanitYaz(kosularDizini: string, runId: string, mesaj: string): Promise<void> {
  const dosya = await open(
    join(kosularDizini, runId, YANIT_DOSYASI), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600,
  );
  try {
    await dosya.writeFile(mesaj.trim());
  } finally {
    await dosya.close();
  }
}

/**
 * Devam koşusunun yanıtı: verilen mesaj ya da (mesajsız devamda) hiç başlamamış önceki koşunun yanıtı. Yanıt
 * koşusu kuyruktayken kesilirse "kaldığı yerden" mesajı düşürmez. Yazıldıysa true.
 */
export async function devamYanitiYaz(
  kosularDizini: string, onceki: { id: string; started_at: number | null }, runId: string, mesaj?: string,
): Promise<boolean> {
  const m = mesaj ?? (onceki.started_at === null ? await yanitOku(kosularDizini, onceki.id) : null);
  if (m === null) return false;
  await yanitYaz(kosularDizini, runId, m);
  return true;
}

/** Koşunun yanıt mesajı; yoksa (sıradan devam) null. */
export async function yanitOku(kosularDizini: string, runId: string): Promise<string | null> {
  try {
    const m = (await readFile(join(kosularDizini, runId, YANIT_DOSYASI), 'utf8')).trim();
    return m === '' ? null : m;
  } catch {
    return null;
  }
}
