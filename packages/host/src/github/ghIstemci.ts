// Salt-okuma gh CLI istemcisi (plan §22.2, S8 §1-§3).
// `gh auth token` ve `--show-token` asla çağrılmaz; yalnız GET ve GraphQL sorguları izinli.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { redact, type HizSiniri, type SenkronHataKodu } from '@ofis/contracts';
import { surecOrtami } from '../surec/ortam.js';

const execFileAsync = promisify(execFile);

export interface GhCalistirSonucu {
  ok: boolean;
  kod: number;
  stdout: string;
  stderr: string;
}

export type GhCalistirici = (
  argumanlar: readonly string[],
  /** `sinyal`: kapanış iptali; verilirse gh alt süreci sonlandırılır (beklenmeden düşmez). */
  secenekler?: { zamanAsimiMs?: number; sinyal?: AbortSignal },
) => Promise<GhCalistirSonucu>;

export interface GhBaslikBilgisi {
  durumSatiri: string;
  httpDurum: number | null;
  basliklar: Readonly<Record<string, string>>;
  govde: string;
  ssoGerekli: boolean;
  hizSiniri: HizSiniri;
}

export interface SayfaliJsonSonucu {
  sayfalar: unknown[][];
  ogeler: unknown[];
  kip: 'empty' | 'slurp' | 'single_array' | 'single_object' | 'concatenated_arrays';
}

export interface GhIstemciSecenekleri {
  calistirici?: GhCalistirici;
  ghYolu?: string;
  zamanAsimiMs?: number;
}

export const VARSAYILAN_GH_ZAMAN_ASIMI_MS = 30_000;
const EN_COK_TAMPON = 50 * 1024 * 1024;
const YAZMA_METOTLARI = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** `gh` argümanlarını salt-okuma ve sır güvenliği açısından denetler. */
export function ghArgumanlariniDenetle(argumanlar: readonly string[]): void {
  if (argumanlar.length === 0) throw new Error('Boş gh argüman listesi');
  const ilk = argumanlar[0];
  const ikinci = argumanlar[1];
  if (ilk === 'auth' && ikinci === 'token') {
    throw new Error('Yasak komut: gh auth token çağrılamaz');
  }
  if (argumanlar.includes('--show-token')) {
    throw new Error('Yasak bayrak: --show-token kullanılamaz');
  }
  if (ilk === 'api' && ikinci !== 'graphql') {
    for (let i = 1; i < argumanlar.length; i++) {
      const a = argumanlar[i] ?? '';
      if (a === '-X' || a === '--method') {
        const m = (argumanlar[i + 1] ?? '').toUpperCase();
        if (YAZMA_METOTLARI.has(m)) throw new Error(`Yasak HTTP metodu: ${m}`);
      }
      const esit = /^--method=(.+)$/i.exec(a);
      if (esit && YAZMA_METOTLARI.has((esit[1] ?? '').toUpperCase())) {
        throw new Error(`Yasak HTTP metodu: ${esit[1]}`);
      }
    }
  }
}

export function varsayilanGhCalistirici(ghYolu = 'gh'): GhCalistirici {
  return async (argumanlar, secenekler) => {
    ghArgumanlariniDenetle(argumanlar);
    try {
      const { stdout, stderr } = await execFileAsync(ghYolu, [...argumanlar], {
        encoding: 'utf8',
        maxBuffer: EN_COK_TAMPON,
        timeout: secenekler?.zamanAsimiMs ?? VARSAYILAN_GH_ZAMAN_ASIMI_MS,
        ...(secenekler?.sinyal === undefined ? {} : { signal: secenekler.sinyal }),
        env: surecOrtami(process.env),
        windowsHide: true,
      });
      return { ok: true, kod: 0, stdout, stderr };
    } catch (hata: unknown) {
      const e = hata as {
        code?: number | string;
        stdout?: string | Buffer;
        stderr?: string | Buffer;
        message?: string;
      };
      const stdout = typeof e.stdout === 'string' ? e.stdout : (e.stdout?.toString('utf8') ?? '');
      const stderr = typeof e.stderr === 'string' ? e.stderr : (e.stderr?.toString('utf8') ?? e.message ?? 'gh hatası');
      return {
        ok: false,
        kod: typeof e.code === 'number' ? e.code : 1,
        stdout,
        stderr: redact(stderr),
      };
    }
  };
}

/**
 * `gh api --paginate` çıktısını (`--slurp` dizi-içinde-dizi, tek dizi veya ham `[...][...]` akışı)
 * kayıpsız biçimde sayfalara ve düz öğe dizisine ayrıştırır.
 */
export function sayfaliGhJsonCoz(hamMetin: string): SayfaliJsonSonucu {
  const temiz = hamMetin.trim();
  if (temiz.length === 0) return { sayfalar: [], ogeler: [], kip: 'empty' };

  try {
    const cozulen: unknown = JSON.parse(temiz);
    if (Array.isArray(cozulen)) {
      if (cozulen.length > 0 && cozulen.every((o) => Array.isArray(o))) {
        const sayfalar = cozulen as unknown[][];
        return { sayfalar, ogeler: sayfalar.flat(), kip: 'slurp' };
      }
      return { sayfalar: [cozulen], ogeler: cozulen, kip: 'single_array' };
    }
    return { sayfalar: [[cozulen]], ogeler: [cozulen], kip: 'single_object' };
  } catch {
    // `--slurp` olmadan ardışık `[...][...]` akışı: parantez derinliği ile parçala.
  }

  const sayfalar: unknown[][] = [];
  let derinlik = 0;
  let dizgede = false;
  let kacis = false;
  let bas = -1;

  for (let i = 0; i < temiz.length; i++) {
    const ch = temiz.charAt(i);
    if (dizgede) {
      if (kacis) kacis = false;
      else if (ch === '\\') kacis = true;
      else if (ch === '"') dizgede = false;
      continue;
    }
    if (derinlik === 0 && ch !== '[' && ch !== '{' && !/\s/.test(ch)) {
      throw new Error('Bozuk JSON akışı: sayfa dışında veri');
    }
    if (ch === '"') {
      dizgede = true;
      continue;
    }
    if (ch === '[' || ch === '{') {
      if (derinlik === 0) bas = i;
      derinlik++;
    } else if (ch === ']' || ch === '}') {
      derinlik--;
      if (derinlik < 0) throw new Error('Bozuk JSON akışı: fazladan kapanış parantezi');
      if (derinlik === 0 && bas >= 0) {
        const parca: unknown = JSON.parse(temiz.slice(bas, i + 1));
        sayfalar.push(Array.isArray(parca) ? parca : [parca]);
        bas = -1;
      }
    }
  }
  if (derinlik !== 0) throw new Error('Eksik JSON akışı: kapanmamış parantez');
  return { sayfalar, ogeler: sayfalar.flat(), kip: 'concatenated_arrays' };
}

/** `gh api -i` çıktısındaki HTTP başlıklarını, SSO ve rate-limit alanlarını ayrıştırır. */
export function ghBaslikCoz(hamMetin: string): GhBaslikBilgisi {
  const ayirici = hamMetin.includes('\r\n\r\n') ? '\r\n\r\n' : '\n\n';
  const konum = hamMetin.indexOf(ayirici);
  const baslikKismi = konum >= 0 ? hamMetin.slice(0, konum) : hamMetin;
  const govde = konum >= 0 ? hamMetin.slice(konum + ayirici.length) : '';
  const satirlar = baslikKismi.split(/\r?\n/);
  const durumSatiri = satirlar[0] ?? '';
  const durumEslesme = /^HTTP\/[0-9.]+\s+(\d{3})/.exec(durumSatiri);
  const httpDurum = durumEslesme ? Number(durumEslesme[1]) : null;
  const basliklar: Record<string, string> = {};
  for (const satir of satirlar.slice(1)) {
    const ikiNokta = satir.indexOf(':');
    if (ikiNokta > 0) {
      basliklar[satir.slice(0, ikiNokta).trim().toLowerCase()] = satir.slice(ikiNokta + 1).trim();
    }
  }
  const kalanHam = basliklar['x-ratelimit-remaining'];
  const sifirHam = basliklar['x-ratelimit-reset'];
  const kalan = kalanHam !== undefined && /^\d+$/.test(kalanHam) ? Number(kalanHam) : null;
  const sifirlamaMs = sifirHam !== undefined && /^\d+$/.test(sifirHam) ? Number(sifirHam) * 1000 : null;
  const sso = basliklar['x-github-sso'] ?? '';
  return {
    durumSatiri,
    httpDurum,
    basliklar,
    govde,
    ssoGerekli: /required|partial-results/i.test(sso),
    hizSiniri: { kalan, sifirlamaMs },
  };
}

/** `gh` hata metni ve HTTP durum kodundan yapısal senkron hata kodu çıkarır. */
export function ghHataSinifla(stderr: string, httpDurum: number | null, ssoGerekli = false): SenkronHataKodu {
  const kucuk = stderr.toLowerCase();
  if (ssoGerekli || kucuk.includes('saml') || kucuk.includes('x-github-sso')) return 'sso';
  if (httpDurum === 429 || kucuk.includes('rate limit') || kucuk.includes('secondary rate') || kucuk.includes('429')) {
    return 'kota';
  }
  if (httpDurum === 401 || kucuk.includes('not logged') || kucuk.includes('authentication') || kucuk.includes('401')) {
    return 'kimlik';
  }
  if (httpDurum === 403 || kucuk.includes('403') || kucuk.includes('forbidden') || kucuk.includes('resource not accessible')) {
    return 'izin';
  }
  if (
    kucuk.includes('enotfound') ||
    kucuk.includes('etimedout') ||
    kucuk.includes('econn') ||
    kucuk.includes('network') ||
    kucuk.includes('dial tcp') ||
    kucuk.includes('tls') ||
    kucuk.includes('timed out')
  ) {
    return 'ag';
  }
  return 'bilinmeyen';
}

export class GhIstemcisi {
  readonly #calistir: GhCalistirici;
  readonly #zamanAsimiMs: number;

  constructor(sec: GhIstemciSecenekleri = {}) {
    this.#calistir = sec.calistirici ?? varsayilanGhCalistirici(sec.ghYolu);
    this.#zamanAsimiMs = sec.zamanAsimiMs ?? VARSAYILAN_GH_ZAMAN_ASIMI_MS;
  }

  /** Ham güvenli `gh` çağrısı (yalnız izinli salt-okuma komutları). */
  async calistir(argumanlar: readonly string[]): Promise<GhCalistirSonucu> {
    ghArgumanlariniDenetle(argumanlar);
    return this.#calistir(argumanlar, { zamanAsimiMs: this.#zamanAsimiMs });
  }

  /** `gh api <yol> --paginate --slurp` çağrısı yapar ve sayfalı JSON çözer. */
  async apiSayfali(yol: string): Promise<
    | { ok: true; sayfalar: unknown[][]; ogeler: unknown[]; kip: SayfaliJsonSonucu['kip'] }
    | { ok: false; kod: SenkronHataKodu; httpDurum: number | null; mesaj: string }
  > {
    const res = await this.calistir(['api', yol, '--paginate', '--slurp']);
    if (!res.ok) {
      const httpDurum = httpDurumBul(res.stderr);
      return { ok: false, kod: ghHataSinifla(res.stderr, httpDurum), httpDurum, mesaj: kisalt(res.stderr) };
    }
    try {
      const cozulen = sayfaliGhJsonCoz(res.stdout);
      return { ok: true, ...cozulen };
    } catch (hata: unknown) {
      const mesaj = hata instanceof Error ? hata.message : 'Geçersiz JSON yanıtı';
      return { ok: false, kod: 'gecersiz_yanit', httpDurum: null, mesaj };
    }
  }

  /** `gh api -i <yol>` ile HTTP durum + başlıkları (SSO, rate limit) okur. */
  async apiBaslikli(yol: string): Promise<
    | { ok: true; baslik: GhBaslikBilgisi; veri: unknown }
    | { ok: false; baslik: GhBaslikBilgisi | null; kod: SenkronHataKodu; httpDurum: number | null; mesaj: string }
  > {
    const res = await this.calistir(['api', '-i', yol]);
    const baslik = res.stdout.startsWith('HTTP/') ? ghBaslikCoz(res.stdout) : null;
    if (!res.ok) {
      const httpDurum = baslik?.httpDurum ?? httpDurumBul(res.stderr);
      const sso = baslik?.ssoGerekli ?? false;
      return {
        ok: false,
        baslik,
        kod: ghHataSinifla(res.stderr, httpDurum, sso),
        httpDurum,
        mesaj: kisalt(res.stderr),
      };
    }
    if (baslik === null) {
      try {
        return {
          ok: true,
          baslik: {
            durumSatiri: 'HTTP/2.0 200 OK',
            httpDurum: 200,
            basliklar: {},
            govde: res.stdout,
            ssoGerekli: false,
            hizSiniri: { kalan: null, sifirlamaMs: null },
          },
          veri: res.stdout.trim().length > 0 ? (JSON.parse(res.stdout) as unknown) : null,
        };
      } catch {
        return { ok: false, baslik: null, kod: 'gecersiz_yanit', httpDurum: null, mesaj: 'Geçersiz JSON yanıtı' };
      }
    }
    try {
      const veri: unknown = baslik.govde.trim().length > 0 ? JSON.parse(baslik.govde) : null;
      return { ok: true, baslik, veri };
    } catch {
      return { ok: false, baslik, kod: 'gecersiz_yanit', httpDurum: baslik.httpDurum, mesaj: 'Geçersiz JSON gövdesi' };
    }
  }

  /** `gh api graphql` sorgusu çalıştırır. */
  async graphql(
    sorgu: string,
    degiskenler: Readonly<Record<string, string>> = {},
  ): Promise<
    | { ok: true; data: unknown; errors?: unknown[] }
    | { ok: false; kod: SenkronHataKodu; httpDurum: number | null; mesaj: string }
  > {
    const arg: string[] = ['api', 'graphql', '-f', `query=${sorgu}`];
    for (const [k, v] of Object.entries(degiskenler)) {
      arg.push('-f', `${k}=${v}`);
    }
    const res = await this.calistir(arg);
    if (!res.ok) {
      const httpDurum = httpDurumBul(res.stderr);
      return { ok: false, kod: ghHataSinifla(res.stderr, httpDurum), httpDurum, mesaj: kisalt(res.stderr) };
    }
    try {
      const cozulen: unknown = JSON.parse(res.stdout);
      if (typeof cozulen !== 'object' || cozulen === null) {
        return { ok: false, kod: 'gecersiz_yanit', httpDurum: null, mesaj: 'GraphQL yanıtı nesne değil' };
      }
      const nesne = cozulen as { data?: unknown; errors?: unknown[] };
      if (Array.isArray(nesne.errors) && nesne.errors.length > 0 && nesne.data === undefined) {
        const ilkMesaj = String((nesne.errors[0] as { message?: unknown })?.message ?? 'GraphQL hatası');
        return { ok: false, kod: ghHataSinifla(ilkMesaj, null), httpDurum: null, mesaj: kisalt(ilkMesaj) };
      }
      return {
        ok: true,
        data: nesne.data ?? null,
        ...(Array.isArray(nesne.errors) ? { errors: nesne.errors } : {}),
      };
    } catch {
      return { ok: false, kod: 'gecersiz_yanit', httpDurum: null, mesaj: 'Geçersiz GraphQL JSON yanıtı' };
    }
  }

  /** `gh auth status` ile aktif oturum adını (token redakte ederek) okur. */
  async oturumBilgisi(): Promise<{ ok: boolean; hesap: string | null; mesaj: string }> {
    const res = await this.calistir(['auth', 'status']);
    const metin = redact(`${res.stdout}\n${res.stderr}`).trim();
    const eslesme = /account\s+([^\s(]+)/i.exec(metin);
    return { ok: res.ok, hesap: eslesme?.[1] ?? null, mesaj: kisalt(metin) };
  }
}

function httpDurumBul(metin: string): number | null {
  const m = /\bHTTP\s+(\d{3})\b/i.exec(metin) ?? /\b(401|403|404|409|422|429|500|502|503)\b/.exec(metin);
  return m ? Number(m[1]) : null;
}

function kisalt(metin: string): string {
  const temiz = redact(metin).replace(/\s+/g, ' ').trim();
  return temiz.length === 0 ? 'Bilinmeyen gh hatası' : temiz.slice(0, 480);
}
