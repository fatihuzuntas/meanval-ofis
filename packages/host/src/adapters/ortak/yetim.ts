// Yetim süreç taraması (S1/S2): SIGKILL/çökme sonrası araç torunları ppid=1'e devredilir.
// Tarama `ppid=1` + verilen komut deseniyle yapılır; eşleşmeyen süreçlere dokunulmaz.
import { execFile } from 'node:child_process';
import { setTimeout as bekle } from 'node:timers/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PS = '/bin/ps';

export interface PsSatiri {
  pid: number;
  ppid: number;
  pgid: number;
  /** `lstart` (saniye hassasiyeti); ayrıştırılamazsa null. */
  baslangicMs: number | null;
  komut: string;
}

const PS_SATIRI = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/;

/** `ps -axww -o pid=,ppid=,pgid=,lstart=,command=` çıktısını ayrıştırır. */
export function psAyristir(cikti: string): PsSatiri[] {
  const sonuc: PsSatiri[] = [];
  for (const satir of cikti.split('\n')) {
    const e = PS_SATIRI.exec(satir);
    if (!e) continue;
    const [, pid, ppid, pgid, lstart, komut] = e;
    if (pid === undefined || ppid === undefined || pgid === undefined || lstart === undefined || komut === undefined) continue;
    const ms = Date.parse(lstart);
    sonuc.push({ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), baslangicMs: Number.isNaN(ms) ? null : ms, komut });
  }
  return sonuc;
}

export async function psOku(): Promise<string> {
  const { stdout } = await execFileAsync(PS, ['-axww', '-o', 'pid=,ppid=,pgid=,lstart=,command='], {
    env: { LC_ALL: 'C', PATH: '/bin:/usr/bin' },
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

/** pid'in süreç başlangıcı (pid yeniden kullanımına karşı kayıt için); yoksa null. */
export async function surecBaslangici(pid: number): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(PS, ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', PATH: '/bin:/usr/bin' } });
    const ms = Date.parse(stdout.trim());
    return Number.isNaN(ms) ? null : ms;
  } catch {
    return null;
  }
}

export interface YetimSecenekleri {
  /** Test için `ps` çıktısı kaynağı. */
  psCikti?: () => Promise<string>;
  /** Taramayı yapan sürecin kendisi hiçbir zaman aday olmaz. */
  haricPid?: number;
}

/** `ppid=1` olup komutu desene uyan süreçler. */
export async function yetimTara(desen: RegExp, secenek: YetimSecenekleri = {}): Promise<PsSatiri[]> {
  const tekil = new RegExp(desen.source, desen.flags.replaceAll(/[gy]/g, ''));
  const haric = secenek.haricPid ?? process.pid;
  const satirlar = psAyristir(await (secenek.psCikti ?? psOku)());
  return satirlar.filter(s => s.ppid === 1 && s.pid !== haric && tekil.test(s.komut));
}

function canliMi(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (hata) {
    return (hata as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function gonder(pid: number, sinyal: NodeJS.Signals): void {
  try {
    process.kill(pid, sinyal);
  } catch {
    // ESRCH/EPERM: süreç zaten gitmiş ya da bize ait değil.
  }
}

/**
 * Yetimleri SIGTERM → bekleme → SIGKILL ile durdurur. Öldürmeden önce pid hâlâ aynı yetim mi
 * (ppid=1, aynı komut) yeniden doğrulanır; pid yeniden kullanıldıysa dokunulmaz.
 * Gerçekten öldürülen pid'leri döndürür.
 */
export async function yetimleriSonlandir(
  yetimler: readonly PsSatiri[],
  secenek: { beklemeMs?: number; psCikti?: () => Promise<string> } = {},
): Promise<number[]> {
  const beklemeMs = secenek.beklemeMs ?? 5000;
  const simdiki = psAyristir(await (secenek.psCikti ?? psOku)());
  const hedefler = yetimler.filter(y => simdiki.some(s => s.pid === y.pid && s.ppid === 1 && s.komut === y.komut));
  for (const h of hedefler) gonder(h.pid, 'SIGTERM');
  const bitis = Date.now() + beklemeMs;
  while (hedefler.some(h => canliMi(h.pid)) && Date.now() < bitis) await bekle(25);
  for (const h of hedefler) if (canliMi(h.pid)) gonder(h.pid, 'SIGKILL');
  return hedefler.map(h => h.pid);
}
