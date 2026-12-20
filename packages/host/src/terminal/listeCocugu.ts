// Hesap yalıtımlı dış geçmiş (S16 §6): SDK `listSessions`/`getSessionInfo` kısa ömürlü bir çocuk süreçte,
// yalnız o hesabın `CLAUDE_CONFIG_DIR`'i ile çalışır. SDK ortamı her çağrıda okuduğu için aynı süreçte
// paralel iki hesap yarışırdı; ayrı süreç bunu önler. firstPrompt hiç okunmaz; başlık yalnız bellekte kalır.
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { redact } from '@ofis/contracts';
import { z } from 'zod';

export const LISTE_ZAMAN_ASIMI_MS = 10_000;
export const BASLIK_AZAMI = 200;
const AZAMI_CIKTI = 2 * 1024 * 1024;
const AZAMI_SINIR = 500;
const SDK = '@anthropic-ai/claude-agent-sdk';
/** Çocuğa geçen ortam (beyaz liste); `CLAUDE_*` mirası taşınmaz. */
const GECEN_ORTAM = ['HOME', 'PATH', 'LANG', 'TMPDIR', 'USER'] as const;

// Çocuk betik: argv = [sdkYolu, islem, dir, arg]; stdout'a tek JSON yazar, yalnız gereken alanlar.
const BETIK = `
import { pathToFileURL } from 'node:url';
const [sdkYolu, islem, dir, arg] = process.argv.slice(1);
const kirp = (s, n) => (typeof s === 'string' ? s.slice(0, n) : undefined);
const sec = (o) => ({
  sessionId: o.sessionId,
  baslik: kirp(o.customTitle ?? o.summary, 1000) ?? '',
  lastModified: o.lastModified,
  gitBranch: kirp(o.gitBranch, 200),
  cwd: kirp(o.cwd, 4096),
});
try {
  const sdk = await import(pathToFileURL(sdkYolu).href);
  let sonuc;
  if (islem === 'liste') {
    const liste = await sdk.listSessions({ dir, limit: Number(arg), includeProgrammatic: false, includeWorktrees: false });
    sonuc = liste.map(sec);
  } else {
    const o = await sdk.getSessionInfo(arg, { dir });
    sonuc = o == null ? null : sec(o);
  }
  process.stdout.write(JSON.stringify({ ok: true, sonuc }));
} catch {
  process.stdout.write(JSON.stringify({ ok: false }));
  process.exitCode = 1;
}
`;

const HamOturumSemasi = z.object({
  sessionId: z.string().min(1).max(200),
  baslik: z.string().max(1000),
  lastModified: z.number().nonnegative(),
  gitBranch: z.string().max(200).optional(),
  cwd: z.string().max(4096).optional(),
});
const ListeYanitiSemasi = z.object({ ok: z.literal(true), sonuc: z.array(HamOturumSemasi).max(AZAMI_SINIR) });
const BilgiYanitiSemasi = z.object({ ok: z.literal(true), sonuc: HamOturumSemasi.nullable() });

/** Çocuktan dönen, redakte edilmiş dış oturum. İçerik (prompt, mesaj) yok. */
export interface DisOturumKaydi {
  sessionId: string;
  baslik: string;
  lastModified: number;
  gitBranch?: string | undefined;
  cwd?: string | undefined;
}

/** Hesap dizini `undefined` ise varsayılan hesap (CLAUDE_CONFIG_DIR verilmez). */
export interface GecmisKaynagi {
  listele(dir: string, sinir: number, hesapDizini: string | undefined): Promise<DisOturumKaydi[]>;
  bilgi(dir: string, sessionId: string, hesapDizini: string | undefined): Promise<DisOturumKaydi | null>;
}

export interface ListeCocuguSecenekleri {
  /** SDK giriş dosyası; verilmezse host'un kendi çözümü (paketli: dist/paket/node_modules). */
  sdkYolu?: string;
  nodeYolu?: string;
  zamanAsimiMs?: number;
  /** Beyaz listenin süzüleceği kaynak ortam (test için); varsayılan process.env. */
  kaynakOrtam?: NodeJS.ProcessEnv;
}

export class GecmisOkunamadiHatasi extends Error {
  constructor(mesaj: string) {
    super(mesaj);
    this.name = 'GecmisOkunamadiHatasi';
  }
}

/** SDK giriş yolu host modülünden çözülür (boş ofiste çağrılmaz). */
export function sdkYoluCoz(modulUrl: string = import.meta.url): string {
  return createRequire(modulUrl).resolve(SDK);
}

/** Çocuk ortamı: yalnız beyaz liste + hesap dizini. Varsayılan hesapta CLAUDE_CONFIG_DIR yok. */
export function cocukOrtami(kaynak: NodeJS.ProcessEnv, hesapDizini: string | undefined): NodeJS.ProcessEnv {
  const ortam: NodeJS.ProcessEnv = {};
  for (const ad of GECEN_ORTAM) {
    const deger = kaynak[ad];
    if (deger !== undefined) ortam[ad] = deger;
  }
  if (hesapDizini !== undefined) ortam['CLAUDE_CONFIG_DIR'] = hesapDizini;
  return ortam;
}

function temizle(ham: z.infer<typeof HamOturumSemasi>): DisOturumKaydi {
  const kayit: DisOturumKaydi = {
    sessionId: ham.sessionId,
    baslik: redact(ham.baslik).slice(0, BASLIK_AZAMI),
    lastModified: Math.trunc(ham.lastModified),
  };
  if (ham.gitBranch !== undefined) kayit.gitBranch = redact(ham.gitBranch).slice(0, BASLIK_AZAMI);
  if (ham.cwd !== undefined) kayit.cwd = ham.cwd;
  return kayit;
}

/** Varsayılan kaynak: her çağrı ayrı çocuk süreç; sonuç önbelleklenmez. */
export function cocukKaynagi(sec: ListeCocuguSecenekleri = {}): GecmisKaynagi {
  let sdkYolu = sec.sdkYolu;
  const calistir = (args: string[], hesapDizini: string | undefined): Promise<unknown> => {
    sdkYolu ??= sdkYoluCoz();
    const yol = sdkYolu;
    return new Promise((coz, reddet) => {
      execFile(
        sec.nodeYolu ?? process.execPath,
        ['--input-type=module', '-e', BETIK, '--', yol, ...args],
        {
          env: cocukOrtami(sec.kaynakOrtam ?? process.env, hesapDizini),
          cwd: '/',
          encoding: 'utf8',
          timeout: sec.zamanAsimiMs ?? LISTE_ZAMAN_ASIMI_MS,
          killSignal: 'SIGKILL',
          maxBuffer: AZAMI_CIKTI,
          windowsHide: true,
        },
        (hata, cikti) => {
          // Ayrıntı (stderr, yol) taşınmaz; yalnız sabit mesaj.
          if (hata !== null) {
            reddet(new GecmisOkunamadiHatasi(hata.killed ? 'Geçmiş sorgusu zaman aşımına uğradı' : 'Geçmiş okunamadı'));
            return;
          }
          try {
            coz(JSON.parse(cikti));
          } catch {
            reddet(new GecmisOkunamadiHatasi('Geçmiş yanıtı çözülemedi'));
          }
        },
      );
    });
  };
  return {
    async listele(dir, sinir, hesapDizini) {
      const s = Number.isFinite(sinir) ? Math.min(AZAMI_SINIR, Math.max(1, Math.trunc(sinir))) : AZAMI_SINIR;
      const y = ListeYanitiSemasi.safeParse(await calistir(['liste', dir, String(s)], hesapDizini));
      if (!y.success) throw new GecmisOkunamadiHatasi('Geçmiş yanıtı geçersiz');
      return y.data.sonuc.map(temizle);
    },
    async bilgi(dir, sessionId, hesapDizini) {
      const y = BilgiYanitiSemasi.safeParse(await calistir(['bilgi', dir, sessionId], hesapDizini));
      if (!y.success) throw new GecmisOkunamadiHatasi('Geçmiş yanıtı geçersiz');
      return y.data.sonuc === null ? null : temizle(y.data.sonuc);
    },
  };
}
