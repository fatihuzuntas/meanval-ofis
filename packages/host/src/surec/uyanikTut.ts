// Aktif koşu ya da etkin ön planlı zsh kabuğu sürerken macOS'ta sistemi uyanık tutma (Faz 5.4): host bağımsız
// çalıştığı için Electron yerine `/usr/bin/caffeinate -i -w <host pid>` kullanılır (ekran uyuyabilir);
// `limit_bekliyor`, `kuyrukta` ve kendi caffeinate'ini açan Claude CLI terminalleri sayılmaz.
import { spawn } from 'node:child_process';
import type { OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';

const CAFFEINATE_YOLU = '/usr/bin/caffeinate';
const AKTIF_KOSU_SQL = "SELECT COUNT(*) AS n FROM run WHERE status IN ('basliyor','calisiyor','onay_bekliyor')";

export interface UyanikCocuk {
  kill(): void;
  on(olay: 'exit', fn: () => void): void;
}

export type UyanikBaslatici = (komut: string, argumanlar: string[]) => UyanikCocuk;

export interface UyanikTutKurulumu {
  db: Pick<Db, 'get'>;
  etkin: () => OfisYaml | null;
  pid: number;
  platform: NodeJS.Platform;
  baslat: UyanikBaslatici;
  log: (s: string) => void;
  /** Ön planında kabuk dışı süreç çalışan zsh kabukları (isteğe bağlı). */
  etkinKabuk?: () => number;
}

/** Varsayılan başlatıcı: kabuksuz `spawn`, `stdio: 'ignore'`, ortamda yalnız `PATH`. */
export function varsayilanUyanikBaslat(komut: string, argumanlar: string[]): UyanikCocuk {
  const cocuk = spawn(komut, argumanlar, {
    stdio: 'ignore',
    shell: false,
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin:/usr/sbin:/sbin' },
  });
  const dinleyiciler: Array<() => void> = [];
  let cikti = false;
  const bildir = (): void => {
    if (cikti) return;
    cikti = true;
    for (const fn of dinleyiciler.splice(0)) fn();
  };
  cocuk.on('exit', bildir);
  cocuk.on('error', bildir);
  return {
    kill: () => {
      try {
        cocuk.kill();
      } catch {
        // süreç zaten sonlanmış olabilir
      }
    },
    on: (_olay, fn) => {
      if (cikti) fn();
      else dinleyiciler.push(fn);
    },
  };
}

export class UyanikTut {
  readonly #k: UyanikTutKurulumu;
  #cocuk: UyanikCocuk | null = null;

  constructor(k: UyanikTutKurulumu) {
    this.#k = k;
  }

  /** Aktif koşu ve ayar durumuna göre `caffeinate` sürecini başlatır ya da sonlandırır. */
  denetle(): void {
    try {
      const etkinKosu = (this.#k.db.get<{ n: number }>(AKTIF_KOSU_SQL)?.n ?? 0) > 0;
      const etkinKabuk = (this.#k.etkinKabuk?.() ?? 0) > 0;
      const tutulmali =
        this.#k.platform === 'darwin' &&
        this.#k.etkin()?.ofis.uyanikTut !== false &&
        (etkinKosu || etkinKabuk);
      if (tutulmali) {
        if (this.#cocuk !== null) return;
        const cocuk = this.#k.baslat(CAFFEINATE_YOLU, ['-i', '-w', String(this.#k.pid)]);
        this.#cocuk = cocuk;
        cocuk.on('exit', () => {
          if (this.#cocuk === cocuk) this.#cocuk = null;
        });
        return;
      }
      this.kapat();
    } catch {
      this.#k.log('Uyanık tutma denetlenemedi');
    }
  }

  /** Çalışan `caffeinate` çocuğunu sonlandırır; yoksa sessizce döner. */
  kapat(): void {
    const cocuk = this.#cocuk;
    if (cocuk === null) return;
    this.#cocuk = null;
    try {
      cocuk.kill();
    } catch {
      this.#k.log('Uyanık tutma süreci durdurulamadı');
    }
  }
}
