import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { setTimeout as bekle } from 'node:timers/promises';
import { IPTAL_BEKLEME_MS, type SurecKaydi } from '../ortak/surecGrubu.js';
import { surecBaslangici, yetimTara, type YetimSecenekleri } from '../ortak/yetim.js';
import type { ClaudeSurecSecenekleri } from './sdk.js';

// SDK önce stdin'i kapatır; CLI bu aralıkta ayrı oturumdaki araçları durdurur.
const SDK_KAPANIS_MS = 2200;
const CLAUDE_KABUGU = /\s-c\s+source\s+[^\n]*\/shell-snapshots\/snapshot-[^\s]+\.sh\b.*claude-[^\s]*-cwd/;

export function claudeYetimleriniTara(sec?: YetimSecenekleri) {
  return yetimTara(CLAUDE_KABUGU, sec);
}

function grubaGonder(pid: number, sinyal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, sinyal);
    return true;
  } catch (hata) {
    if (sinyal === 0 && hata instanceof Error && 'code' in hata && hata.code === 'EPERM') return true;
    return false;
  }
}

async function grupBekle(pid: number, sureMs: number): Promise<boolean> {
  const bitis = Date.now() + sureMs;
  while (grubaGonder(pid, 0)) {
    if (Date.now() >= bitis) return false;
    await bekle(25);
  }
  return true;
}

export class ClaudeSureci {
  private cocuk?: ChildProcessWithoutNullStreams;
  private grupBosaldi = false;
  private kapanis?: Promise<void>;

  constructor(private readonly kaydet?: (kayit: SurecKaydi) => void) {}

  get pid(): number | undefined { return this.cocuk?.pid; }
  get cikisKodu(): number | null { return this.cocuk?.exitCode ?? null; }

  readonly baslat = (sec: ClaudeSurecSecenekleri): ChildProcessWithoutNullStreams => {
    if (this.cocuk || sec.signal.aborted) throw new Error('Claude süreci başlatılamadı.');
    const cocuk = spawn(sec.command, sec.args, {
      cwd: sec.cwd, env: sec.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.cocuk = cocuk;
    cocuk.stderr.resume();

    const { pid } = cocuk;
    if (pid !== undefined) {
      cocuk.once('exit', () => { this.grupBosaldi = !grubaGonder(pid, 0); });
    }
    const { kaydet } = this;
    if (pid !== undefined && kaydet !== undefined) {
      const ilk = Date.now();
      void surecBaslangici(pid).then(ms => kaydet({ pid, pgid: pid, baslangicMs: ms ?? ilk })).catch(() => {
        // Kayıt geri çağrısı taşıyıcıyı durdurmaz.
      });
    }
    return cocuk;
  };

  kapat(): Promise<void> {
    const pid = this.pid;
    if (pid === undefined || this.grupBosaldi) return Promise.resolve();
    this.kapanis ??= this.grubuKapat(pid);
    return this.kapanis;
  }

  private async grubuKapat(pid: number): Promise<void> {
    if (await grupBekle(pid, SDK_KAPANIS_MS) || this.grupBosaldi) return;
    if (!grubaGonder(pid, 'SIGTERM')) return;
    if (await grupBekle(pid, IPTAL_BEKLEME_MS - SDK_KAPANIS_MS)) return;
    grubaGonder(pid, 'SIGKILL');
    await grupBekle(pid, 2000);
  }
}

export function sinyalleBekle<T>(is: Promise<T>, sinyal: AbortSignal): Promise<T> {
  return new Promise((coz, reddet) => {
    const iptal = () => reddet(new Error('Claude işlemi durduruldu.'));
    if (sinyal.aborted) iptal();
    else sinyal.addEventListener('abort', iptal, { once: true });
    const temizle = () => sinyal.removeEventListener('abort', iptal);
    void is.then(deger => { temizle(); coz(deger); }, hata => { temizle(); reddet(hata); });
  });
}
