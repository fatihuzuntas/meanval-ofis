// Test süreçleri için sahip nöbeti: vitest işçisi (sahip) ölünce test çocukları yetim kalmasın.
// Kasıtlı yetim (ppid=1) üreten testlerde ebeveyn değil, sahip pid'i izlenir.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';

/** `node -e` gövdesinin başına eklenecek nöbet: sahip pid'i yoksa (ESRCH) süreç çıkar. */
export function sahipNobetiKodu(sahipPid: number = process.pid): string {
  return `setInterval(()=>{try{process.kill(${sahipPid},0)}catch(e){if(e.code==='ESRCH')process.exit(129)}},200).unref();`;
}

export function canli(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Kesin ölü bir pid: kısa ömürlü bir süreç başlatıp bitmesini bekler. */
export async function oluPid(): Promise<number> {
  const c = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  await once(c, 'exit');
  return c.pid ?? 0;
}

/**
 * Ara süreç `bin argv...` komutunu ayrı süreç grubunda başlatır ve pid'ini basar.
 * Test ara süreci öldürerek "sahip ölümü"nü taklit eder.
 */
export async function aradanBaslat(bin: string, argv: string[], ortam: NodeJS.ProcessEnv, cwd?: string): Promise<{ ara: ChildProcess; pid: number }> {
  // Ara süreç de işçiyi izler: koşu kesilirse yetim kalmaz.
  const kod = sahipNobetiKodu() + "const [b,a,e,d]=process.argv.slice(1);const c=require('node:child_process').spawn(b,JSON.parse(a),"
    + "{detached:true,stdio:'ignore',env:JSON.parse(e),cwd:d||undefined});c.once('spawn',()=>console.log(c.pid));setInterval(()=>{},1000)";
  const ara = spawn(process.execPath, ['-e', kod, bin, JSON.stringify(argv), JSON.stringify(ortam), cwd ?? ''], { stdio: ['ignore', 'pipe', 'ignore'] });
  const [veri] = (await once(ara.stdout!, 'data')) as [Buffer];
  return { ara, pid: Number(veri.toString().trim()) };
}

/** Grup (ya da süreç) hâlâ açıksa SIGKILL; test temizliği için. */
export function grubuOldur(pid: number): void {
  // 0 ve 1 kendi grubumuz ya da tüm süreçler demektir; asla.
  if (!Number.isSafeInteger(pid) || pid <= 1) return;
  for (const hedef of [-pid, pid]) {
    try {
      process.kill(hedef, 'SIGKILL');
    } catch {
      // ESRCH: zaten yok.
    }
  }
}
