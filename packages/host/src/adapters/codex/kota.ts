// Kota okuma (plan §6.4, §9.3; S2b-a): `codex app-server` stdio JSON-RPC.
// Akış: initialize → initialized → account/rateLimits/read. `turn/start` ve prompt YOK (0 token).
// Okuma CODEX_HOME'a bağlıdır: hesap başına ayrı süreç ve ayrı home.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { redact, type HesapDurumu } from '@ofis/contracts';
import { surecOrtami } from '../../surec/ortam.js';
import { SatirOkuyucu } from '../ortak/satirOkuyucu.js';

export const KOTA_ZAMAN_ASIMI_MS = 15_000;
const KAPANIS_MS = 2000;
const SATIR_SINIRI = 256 * 1024;

export interface KotaSecenekleri {
  bin: string;
  /** Hesabın CODEX_HOME'u; varsayılan hesapta verilmez. */
  codexHome?: string;
  kaynakOrtam?: NodeJS.ProcessEnv;
  ekOrtam?: NodeJS.ProcessEnv;
  zamanAsimiMs?: number;
}

const PencereSemasi = z.object({
  usedPercent: z.number(),
  windowDurationMins: z.number().nullish(),
  resetsAt: z.number().nullish(),
});
type Pencere = z.infer<typeof PencereSemasi>;

const KotaSonucuSemasi = z.object({
  ordinaryUsageAllowed: z.boolean().nullish(),
  rateLimits: z.object({
    primary: PencereSemasi.nullish(),
    secondary: PencereSemasi.nullish(),
    credits: z.object({ hasCredits: z.boolean(), unlimited: z.boolean(), balance: z.string().nullish() }).nullish(),
    rateLimitReachedType: z.string().nullish(),
    spendControlReached: z.boolean().nullish(),
  }),
  rateLimitResetCredits: z.object({ availableCount: z.number().int().nonnegative() }).nullish(),
});

const HataSemasi = z.object({ error: z.object({ code: z.number().optional(), message: z.string() }) });

function pencereEtiketi(dk: number | null | undefined): string {
  if (dk === null || dk === undefined || dk <= 0) return 'süre bilinmiyor';
  if (dk % 1440 === 0) return `${dk / 1440} gün`;
  if (dk % 60 === 0) return `${dk / 60} saat`;
  return `${dk} dk`;
}

function pencereNotu(ad: string, p: Pencere | null | undefined): string {
  if (p === null || p === undefined) return `${ad} bilinmiyor`;
  return `${ad} %${Math.round(p.usedPercent)} (${pencereEtiketi(p.windowDurationMins)})`;
}

/** Pencere adı süreden: 300 dk → `five_hour`, 10080 dk → `seven_day` (Claude adlarıyla aynı etiketlenir). */
function pencereAdi(dk: number | null | undefined, yedek: string): string {
  if (dk === 300) return 'five_hour';
  if (dk === 10_080) return 'seven_day';
  return dk === null || dk === undefined || dk <= 0 ? yedek : `pencere_${dk}dk`;
}

function pencereListesi(r: { primary?: Pencere | null | undefined; secondary?: Pencere | null | undefined }): NonNullable<HesapDurumu['pencereler']> {
  const sonuc: NonNullable<HesapDurumu['pencereler']> = [];
  for (const [yedek, p] of [['birincil', r.primary], ['ikincil', r.secondary]] as const) {
    if (p === null || p === undefined) continue;
    const ad = pencereAdi(p.windowDurationMins, yedek);
    if (sonuc.some(x => x.ad === ad)) continue;
    sonuc.push({
      ad, kullanim: Math.min(1, Math.max(0, p.usedPercent / 100)),
      sifirlanma: p.resetsAt === null || p.resetsAt === undefined ? null : p.resetsAt * 1000,
    });
  }
  return sonuc;
}

/** Ham JSON-RPC yanıtını (`{id, result}` ya da `{id, error}`) hesap durumuna çevirir. */
export function kotaYanitiniYorumla(hesapId: string, yanit: unknown, surum?: string): HesapDurumu {
  const taban = { hesapId, ...(surum === undefined ? {} : { surum }) };
  const hata = HataSemasi.safeParse(yanit);
  if (hata.success) {
    const mesaj = hata.data.error.message;
    if (/authenticat|log ?in|logged/i.test(mesaj)) return { ...taban, durum: 'oturumYok', not: 'Codex oturumu yok (codex login gerekli)' };
    return { ...taban, durum: 'bilinmiyor', not: `kota okunamadı: ${redact(mesaj).slice(0, 200)}` };
  }
  const sonuc = typeof yanit === 'object' && yanit !== null && 'result' in yanit ? KotaSonucuSemasi.safeParse(yanit.result) : undefined;
  if (!sonuc?.success) return { ...taban, durum: 'bilinmiyor', not: 'kota yanıtı tanınmadı' };
  const { rateLimits: r, ordinaryUsageAllowed, rateLimitResetCredits: sifirlama } = sonuc.data;
  const pencereler = [r.primary, r.secondary].filter((p): p is Pencere => p !== null && p !== undefined);
  const enDolu = pencereler.reduce<Pencere | undefined>((a, p) => (a === undefined || p.usedPercent > a.usedPercent ? p : a), undefined);
  const dolu = pencereler.some(p => p.usedPercent >= 100) || (r.rateLimitReachedType ?? null) !== null || ordinaryUsageAllowed === false;
  const krediVar = r.credits?.hasCredits === true || r.credits?.unlimited === true;
  const bakiye = r.credits?.balance ? Number(r.credits.balance) : Number.NaN;
  const liste = pencereListesi(r);
  const notlar = [pencereNotu('birincil', r.primary), pencereNotu('ikincil', r.secondary)];
  // "Limit dolu" ≠ "koşu yapılamaz" (§9.3): kredi varsa hesap hazır sayılır, durum notta görünür.
  if (dolu) notlar.push(krediVar ? 'pencere dolu; koşular kredi bakiyesinden sürebilir' : 'pencere dolu; kredi yok');
  return {
    ...taban,
    durum: dolu && !krediVar ? 'limitli' : 'hazir',
    ...(enDolu === undefined ? {} : { kotaYuzdesi: Math.max(0, enDolu.usedPercent) }),
    ...(enDolu?.resetsAt === null || enDolu?.resetsAt === undefined ? {} : { resetsAt: enDolu.resetsAt }),
    ...(liste.length === 0 ? {} : { pencereler: liste }),
    ...(r.credits == null && r.spendControlReached == null && sifirlama == null ? {} : {
      kredi: {
        etkin: r.credits == null ? null : krediVar, bakiye: Number.isFinite(bakiye) ? bakiye : null,
        kullanim: null, sinirsiz: r.credits?.unlimited ?? false,
        ...(r.spendControlReached == null ? {} : { harcamaSiniriDolu: r.spendControlReached }),
        ...(sifirlama == null ? {} : { ucretsizSifirlama: sifirlama.availableCount }),
      },
    }),
    not: notlar.join(' · '),
  };
}

/** `initialize` yanıtındaki userAgent'tan sürüm (ör. `ofis/0.171.0 (…)` → `0.171.0`). */
export function surumAyikla(yanit: unknown): string | undefined {
  if (typeof yanit !== 'object' || yanit === null || !('result' in yanit)) return undefined;
  const r = yanit.result;
  const ua = typeof r === 'object' && r !== null && 'userAgent' in r && typeof r.userAgent === 'string' ? r.userAgent : '';
  return /\/(\d+\.\d+\.\d+[\w.-]*)/.exec(ua)?.[1];
}

function grubaGonder(pid: number, sinyal: NodeJS.Signals): void {
  try {
    process.kill(-pid, sinyal);
  } catch {
    // ESRCH: grup zaten yok.
  }
}

/** app-server'ı ayrı süreç grubunda açar, kotayı okur, grubu kapatır. Hiç reddetmez. */
export function kotaOku(hesapId: string, sec: KotaSecenekleri): Promise<HesapDurumu> {
  const bilinmiyor = (not: string): HesapDurumu => ({ hesapId, durum: 'bilinmiyor', not });
  const ek: NodeJS.ProcessEnv = { ...sec.ekOrtam, ...(sec.codexHome === undefined ? {} : { CODEX_HOME: sec.codexHome }) };
  const env = surecOrtami(sec.kaynakOrtam ?? process.env, { ek });
  let cocuk;
  try {
    cocuk = spawn(sec.bin, ['app-server'], { cwd: tmpdir(), env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch {
    return Promise.resolve({ hesapId, durum: 'kurulumYok', not: 'codex başlatılamadı' });
  }
  const c = cocuk;
  return new Promise<HesapDurumu>(coz => {
    let sonuc: HesapDurumu | undefined;
    let cozuldu = false;
    let kapandi = false;
    const bekleyen = new Map<number, (m: unknown) => void>();
    const okuyucu = new SatirOkuyucu(SATIR_SINIRI);
    const tamamla = (d: HesapDurumu): void => {
      if (cozuldu) return;
      cozuldu = true;
      clearTimeout(zaman);
      coz(d);
    };
    const bitir = (d: HesapDurumu): void => {
      if (sonuc !== undefined) return;
      sonuc = d;
      clearTimeout(zaman);
      if (c.pid === undefined) return tamamla(d);
      grubaGonder(c.pid, 'SIGTERM');
      const pid = c.pid;
      setTimeout(() => {
        // Kapanmış grubun pid'i yeniden kullanılmış olabilir; yalnız hâlâ açıksa öldür.
        if (!kapandi) grubaGonder(pid, 'SIGKILL');
        tamamla(d);
      }, KAPANIS_MS).unref();
    };
    const zaman = setTimeout(() => bitir(bilinmiyor('kota okuma zaman aşımı')), sec.zamanAsimiMs ?? KOTA_ZAMAN_ASIMI_MS);
    const yaz = (m: object): void => {
      if (!c.stdin.writable) return;
      c.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    };
    const istek = (id: number, method: string, params?: object): Promise<unknown> => new Promise(r => {
      bekleyen.set(id, r);
      yaz({ id, method, ...(params === undefined ? {} : { params }) });
    });

    c.once('error', (e: NodeJS.ErrnoException) => {
      const yok = e.code === 'ENOENT' || e.code === 'EACCES';
      const d: HesapDurumu = yok ? { hesapId, durum: 'kurulumYok', not: 'codex ikilisi bulunamadı' } : bilinmiyor('codex başlatılamadı');
      if (c.pid === undefined) {
        sonuc ??= d;
        tamamla(sonuc);
      } else bitir(d);
    });
    c.once('close', () => {
      kapandi = true;
      tamamla(sonuc ?? bilinmiyor('app-server yanıt vermeden kapandı'));
    });
    c.stdin.on('error', () => undefined);
    c.stderr.on('data', () => undefined);
    c.stdout.on('data', (parca: Buffer) => {
      let satirlar: string[];
      try {
        satirlar = okuyucu.besle(parca);
      } catch {
        return bitir(bilinmiyor('app-server çıktısı sınırı aştı'));
      }
      for (const satir of satirlar) {
        let m: unknown;
        try {
          m = JSON.parse(satir);
        } catch {
          continue;
        }
        // Yalnız yanıtlar (id + result/error) eşlenir; bildirimler ve sunucu istekleri yok sayılır.
        if (typeof m !== 'object' || m === null || !('id' in m) || 'method' in m || typeof m.id !== 'number') continue;
        const al = bekleyen.get(m.id);
        bekleyen.delete(m.id);
        al?.(m);
      }
    });

    if (c.pid === undefined) return;
    void (async () => {
      const ilk = await istek(1, 'initialize', { clientInfo: { name: 'meanval-ofis', title: 'Meanval Ofis', version: '0.0.0' } });
      if (HataSemasi.safeParse(ilk).success) return bitir(bilinmiyor('app-server initialize reddetti'));
      const surum = surumAyikla(ilk);
      yaz({ method: 'initialized' });
      const yanit = await istek(2, 'account/rateLimits/read');
      bitir(kotaYanitiniYorumla(hesapId, yanit, surum));
    })();
  });
}
