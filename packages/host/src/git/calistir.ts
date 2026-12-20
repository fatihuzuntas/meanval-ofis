// Host'un git alt süreci: kabuk yok, sınırlı çıktı ve süre (plan §7.4 host git profilleri).
import { execFile } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export interface GitCiktisi {
  kod: number;
  stdout: string;
  stderr: string;
}

export interface GitCalistirSecenekleri {
  env: NodeJS.ProcessEnv;
  zamanAsimiMs?: number;
  /** Tampon sınırı (bayt); aşılırsa hata. */
  maksBayt?: number;
  girdi?: string | Buffer | Readable;
}

export class GitHatasi extends Error {
  readonly kod: number;
  readonly stderr: string;
  constructor(mesaj: string, kod: number, stderr: string) {
    super(mesaj);
    this.name = 'GitHatasi';
    this.kod = kod;
    this.stderr = stderr;
  }
}

/** `git <args>` çalıştırır; çıkış kodu sıfır değilse de çözer (çağıran karar verir). */
export async function gitCalistir(args: readonly string[], sec: GitCalistirSecenekleri): Promise<GitCiktisi> {
  let gonderim: Promise<void> | undefined;
  const sonuc = new Promise<GitCiktisi>((coz, reddet) => {
    const alt = execFile(
      'git',
      [...args],
      {
        env: sec.env,
        encoding: 'utf8',
        timeout: sec.zamanAsimiMs ?? 60_000,
        maxBuffer: sec.maksBayt ?? 16 * 1024 * 1024,
        windowsHide: true,
      },
      (hata, stdout, stderr) => {
        if (hata === null) {
          coz({ kod: 0, stdout, stderr });
          return;
        }
        const kod = (hata as { code?: unknown }).code;
        if (typeof kod === 'number') {
          coz({ kod, stdout, stderr });
          return;
        }
        // Süre aşımı, tampon aşımı ya da git bulunamadı: çıkış kodu yok.
        reddet(new GitHatasi(hata.message.split('\n')[0] ?? 'git çalıştırılamadı', -1, stderr));
      },
    );
    if (sec.girdi !== undefined && alt.stdin !== null) {
      const kaynak = sec.girdi instanceof Readable ? sec.girdi : Readable.from([sec.girdi]);
      gonderim = pipeline(kaynak, alt.stdin).catch((hata: unknown) => {
        alt.kill();
        throw hata;
      });
    }
  });
  const [cikti] = await Promise.all([sonuc, gonderim]);
  return cikti;
}

/** Sıfırdan farklı çıkışta `GitHatasi` fırlatır; stdout döner. */
export async function gitZorunlu(args: readonly string[], sec: GitCalistirSecenekleri): Promise<string> {
  const c = await gitCalistir(args, sec);
  if (c.kod !== 0) {
    const ilk = c.stderr.trim().split('\n')[0] ?? '';
    throw new GitHatasi(`git başarısız (${c.kod}): ${ilk}`, c.kod, c.stderr);
  }
  return c.stdout;
}
