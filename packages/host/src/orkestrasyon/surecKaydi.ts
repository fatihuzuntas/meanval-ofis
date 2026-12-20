// Koşu süreç kaydı (plan §3.2 madde 6): `kosular/<runId>/pid.json` = pid + pgid + başlangıç zamanı +
// başlatan host pid'i. Host çökünce yalnız bu kayıtla doğrulanan (pid yeniden kullanılmamış) ve
// bu ofisin başlattığı AI süreç gruplarına SIGTERM → bekleme → SIGKILL gönderilir.
import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as bekle } from 'node:timers/promises';
import { z } from 'zod';
import { surecBaslangici } from '../adapters/ortak/yetim.js';

export const PID_DOSYASI = 'pid.json';

const PidKaydiSemasi = z.strictObject({
  pid: z.int().positive(),
  pgid: z.int().positive(),
  baslangicMs: z.number(),
  hostPid: z.int().positive(),
});
export type PidKaydi = z.infer<typeof PidKaydiSemasi>;

export async function pidKaydiYaz(kosularDizini: string, runId: string, k: PidKaydi): Promise<void> {
  const dosya = await open(
    join(kosularDizini, runId, PID_DOSYASI),
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600,
  );
  try {
    await dosya.writeFile(JSON.stringify(k));
  } finally {
    await dosya.close();
  }
}

export async function pidKaydiOku(kosularDizini: string, runId: string): Promise<PidKaydi | null> {
  try {
    const k = PidKaydiSemasi.safeParse(JSON.parse(await readFile(join(kosularDizini, runId, PID_DOSYASI), 'utf8')));
    return k.success ? k.data : null;
  } catch {
    return null;
  }
}

export function grupCanli(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function gruba(pgid: number, sinyal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, sinyal);
  } catch {
    // ESRCH: grup yok.
  }
}

export interface GrupSonlandirmaSecenekleri {
  beklemeMs?: number;
  /** Test: süreç başlangıcı okuyucu. */
  baslangicOku?: (pid: number) => Promise<number | null>;
}

/**
 * Kayıtlı grubu doğrulayıp sonlandırır. Doğrulama: kayıt bu host sürecine ait değil (önceki host),
 * pid hâlâ aynı başlangıç zamanıyla yaşıyor (yeniden kullanılmamış). Gerçekten sinyal gönderildiyse true.
 */
export async function kayitliGrubuSonlandir(k: PidKaydi, sec: GrupSonlandirmaSecenekleri = {}): Promise<boolean> {
  if (k.hostPid === process.pid || k.pgid === process.pid) return false;
  const baslangic = await (sec.baslangicOku ?? surecBaslangici)(k.pid);
  if (baslangic === null || Math.abs(baslangic - k.baslangicMs) >= 1000) return false;
  if (!grupCanli(k.pgid)) return false;
  gruba(k.pgid, 'SIGTERM');
  const son = Date.now() + (sec.beklemeMs ?? 5000);
  while (grupCanli(k.pgid) && Date.now() < son) await bekle(25);
  if (grupCanli(k.pgid)) gruba(k.pgid, 'SIGKILL');
  return true;
}
