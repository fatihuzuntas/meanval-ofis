// Kapanış bekçisi: sinyalle kapanışa üst süre ve takılmayan çıkış.
// process.exit, libuv iş parçacığı havuzunu join eder: havuzdaki bir dosya/DNS isteği çekirdekte
// takılıysa (ör. macOS izin onayı beklenirken open()) çıkış sonsuza dek bekler. Bu durumda süreç
// kendini SIGKILL ile sonlandırır; düzenli kapanış (db, token, soket, kilit) bundan önce yapılmıştır.
import { IPTAL_SONRASI_MS, KAPANIS_BEKLEME_MS } from './baslat/izlenen.js';

/** Finans + envanter kapanış beklemeleri (sırayla) ve pay; aşılırsa kapanış takılmış sayılır. */
export const KAPANIS_UST_SURE_MS = 2 * (KAPANIS_BEKLEME_MS + IPTAL_SONRASI_MS) + 6_000;
/** Çıkıştan önce havuzdaki isteklerin bitmesi için en çok bu kadar beklenir. */
export const HAVUZ_BEKLEME_MS = 1_000;

const HAVUZ_ISTEKLERI = new Set(['FSReqCallback', 'FSReqPromise', 'GetAddrInfoReqWrap', 'GetNameInfoReqWrap']);

/** Etkin kaynaklardan iş parçacığı havuzunda süren istekler. */
export function havuzIstekleri(kaynaklar: readonly string[]): string[] {
  return kaynaklar.filter((k) => HAVUZ_ISTEKLERI.has(k));
}

export interface CikisDikisleri {
  kaynaklar?: () => readonly string[];
  cik?: (kod: number) => void;
  oldur?: () => void;
  hata?: (metin: string) => void;
  beklemeMs?: number;
}

/** Havuz boşsa (ya da kısa sürede boşalırsa) normal çıkış; değilse süreci SIGKILL ile sonlandırır. */
export async function takilmadanCik(kod: number, d: CikisDikisleri = {}): Promise<void> {
  const kaynaklar = d.kaynaklar ?? (() => process.getActiveResourcesInfo());
  const son = Date.now() + (d.beklemeMs ?? HAVUZ_BEKLEME_MS);
  let bekleyen = havuzIstekleri(kaynaklar());
  while (bekleyen.length > 0 && Date.now() < son) {
    await new Promise((coz) => setTimeout(coz, 50));
    bekleyen = havuzIstekleri(kaynaklar());
  }
  if (bekleyen.length === 0) {
    (d.cik ?? ((k: number) => process.exit(k)))(kod);
    return;
  }
  (d.hata ?? console.error)(`Çıkış: iş parçacığı havuzunda takılı istek (${bekleyen.join(', ')}); süreç sinyalle sonlandırılıyor`);
  (d.oldur ?? (() => process.kill(process.pid, 'SIGKILL')))();
}
