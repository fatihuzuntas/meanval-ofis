// Eski detached host'u düzenli kapatma (tur 4 bulgu 1): host.pid'e SIGTERM; host kendi kapanış
// yolunu (kabul durur → flush → db → token → soket/pid/kilit) yürütür. Çıkışı bekler, öldürmez.
import { readFile } from 'node:fs/promises';

export interface HostDurdurSecenekleri {
  pidYolu: string;
  /** Çıkışı bekleme üst süresi; etkin koşu varsa host kesinti kaydını bitirene dek sürer. */
  beklemeMs?: number;
  aralikMs?: number;
  /** Test dikişi: `process.kill`. */
  sinyal?: (pid: number, sinyal: NodeJS.Signals | 0) => void;
}

const PID_DESENI = /^([1-9][0-9]{0,9})\n?$/;

/** host.pid içeriğinden pid; biçim bozuksa, 1 ya da bu sürecin kendisiyse null. */
export function pidCoz(metin: string): number | null {
  const m = PID_DESENI.exec(metin);
  if (m === null) return null;
  const pid = Number(m[1]);
  return pid > 1 && pid !== process.pid ? pid : null;
}

function yokMu(hata: unknown): boolean {
  return typeof hata === 'object' && hata !== null && (hata as { code?: unknown }).code === 'ESRCH';
}

/**
 * host.pid'deki sürece SIGTERM gönderir ve çıkmasını bekler. Yalnız host'a bağlıyken çağrılır: canlı host
 * pid dosyasını bind sırasında yazar, çıkışta siler; bayat pid başka sürece gitmez. Süreç yoksa true.
 */
export async function hostuDurdur(sec: HostDurdurSecenekleri): Promise<boolean> {
  const sinyal = sec.sinyal ?? ((pid: number, s: NodeJS.Signals | 0) => void process.kill(pid, s));
  let pid: number | null;
  try {
    pid = pidCoz(await readFile(sec.pidYolu, 'utf8'));
  } catch {
    return false;
  }
  if (pid === null) return false;
  try {
    sinyal(pid, 'SIGTERM');
  } catch (hata) {
    return yokMu(hata);
  }
  const bitis = Date.now() + (sec.beklemeMs ?? 60_000);
  const aralik = sec.aralikMs ?? 200;
  for (;;) {
    try {
      sinyal(pid, 0);
    } catch (hata) {
      if (yokMu(hata)) return true;
    }
    if (Date.now() >= bitis) return false;
    await new Promise((coz) => setTimeout(coz, aralik));
  }
}
