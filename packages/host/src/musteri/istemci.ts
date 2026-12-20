// Showcase tam kesit istemcisi: GET /api/office/v1/ledger, yalnız `ofis.showcase.defter` (ledger:read) token'ı ve
// tünelsiz HTTPS. Hata kaydı yalnız kod, HTTP durumu ve bekleme taşır; gövde, token ve müşteri verisi dışarı çıkmaz.
import type { FinansHataKodu } from '@ofis/contracts';
import { AgHatasi, type FetchSarmal } from '../ag/fetchSarmal.js';
import { SHOWCASE_DEFTER_ANAHTARI, type ShowcaseAnahtarSaglayici } from '../showcase/anahtar.js';
import { KESIT_YOLU, ShowcaseKesitSemasi, type ShowcaseKesit } from '../showcase/kesitSemasi.js';

export const KESIT_GOVDE_AZAMI_BAYT = 4 * 1024 * 1024;
export const VARSAYILAN_KESIT_ZAMAN_ASIMI_MS = 30_000;
const TOKEN_DESENI = /^[A-Za-z0-9._~+/-]{1,512}={0,2}$/;

export interface KesitHatasi {
  zamanMs: number;
  kod: FinansHataKodu;
  httpDurum?: number;
  retryAfterSn?: number;
}

export type KesitSonucu =
  | { ok: true; kesit: ShowcaseKesit; hedef: string }
  | { ok: false; erisimYok: boolean; hata: KesitHatasi };

export interface KesitIstemciSecenekleri {
  ag: FetchSarmal;
  anahtarlar: ShowcaseAnahtarSaglayici;
  hedefId?: string;
  zamanAsimiMs?: number;
  saat?: () => number;
}

class GovdeBuyuk extends Error {}

async function sinirliOku(yanit: Response): Promise<string> {
  const okuyucu = yanit.body?.getReader();
  if (!okuyucu) return '';
  let boyut = 0;
  let metin = '';
  const cozum = new TextDecoder();
  try {
    for (;;) {
      const parca = await okuyucu.read();
      if (parca.done) return metin + cozum.decode();
      boyut += parca.value.byteLength;
      if (boyut > KESIT_GOVDE_AZAMI_BAYT) throw new GovdeBuyuk();
      metin += cozum.decode(parca.value, { stream: true });
    }
  } finally {
    void okuyucu.cancel().catch(() => undefined);
  }
}

function httpHataKodu(durum: number): FinansHataKodu {
  if (durum === 429) return 'hiz_siniri';
  if (durum === 401) return 'yetkisiz';
  if (durum === 403) return 'kapsam_reddedildi';
  if (durum === 503) return 'servis_kullanilamiyor';
  return 'http_hatasi';
}

function retryAfterCoz(yanit: Response): number | undefined {
  const sayi = Number(yanit.headers.get('retry-after')?.trim() ?? '');
  return Number.isFinite(sayi) && sayi > 0 ? Math.min(Math.ceil(sayi), 3600) : undefined;
}

export class KesitIstemcisi {
  readonly #sec: KesitIstemciSecenekleri;
  readonly #saat: () => number;

  constructor(sec: KesitIstemciSecenekleri) {
    this.#sec = sec;
    this.#saat = sec.saat ?? Date.now;
  }

  /** Onaylı HTTPS kök adresi; yoksa null (ağ çağrısı yapılmaz). */
  hedef(): string | null {
    try {
      const hedef = this.#sec.ag.hedefTemelUrl(this.#sec.hedefId ?? 'showcase');
      return new URL(hedef).origin === hedef && hedef.startsWith('https://') ? hedef : null;
    } catch {
      return null;
    }
  }

  /** Hedef ve defter token'ı var mı (yan etkisiz; ağ yok). */
  async erisimHazirMi(): Promise<boolean> {
    return this.hedef() !== null && (await this.#token()) !== null;
  }

  async kesitGetir(sinyal?: AbortSignal): Promise<KesitSonucu> {
    const zamanMs = this.#saat();
    const hata = (kod: FinansHataKodu, ek: Partial<KesitHatasi> = {}, erisimYok = false): KesitSonucu =>
      ({ ok: false, erisimYok, hata: { zamanMs, kod, ...ek } });
    const hedef = this.hedef();
    if (hedef === null) return hata('erisim_yok', {}, true);
    const token = await this.#token();
    if (token === null) return hata('erisim_yok', {}, true);

    let yanit: Response;
    try {
      yanit = await this.#sec.ag.cagir(hedef + KESIT_YOLU, {
        yontem: 'GET',
        basliklar: { accept: 'application/json' },
        sirBasliklari: { authorization: `Bearer ${token}` },
        sirHedefi: this.#sec.hedefId ?? 'showcase',
        zamanAsimiMs: this.#sec.zamanAsimiMs ?? VARSAYILAN_KESIT_ZAMAN_ASIMI_MS,
        ...(sinyal === undefined ? {} : { sinyal }),
      });
    } catch (e) {
      const erisimYok = e instanceof AgHatasi && (e.kod === 'IZINSIZ_HEDEF' || e.kod === 'LOOPBACK_SIR_YASAK');
      const zamanAsimi = e instanceof Error && /timeout|timed out|aborted/i.test(e.message);
      return hata(erisimYok ? 'erisim_yok' : zamanAsimi ? 'zaman_asimi' : 'ag_hatasi', {}, erisimYok);
    }

    if (!yanit.ok) {
      void yanit.body?.cancel().catch(() => undefined);
      const retryAfterSn = yanit.status === 429 ? retryAfterCoz(yanit) : undefined;
      return hata(httpHataKodu(yanit.status), {
        httpDurum: yanit.status, ...(retryAfterSn === undefined ? {} : { retryAfterSn }),
      }, [401, 403].includes(yanit.status));
    }
    let metin: string;
    try {
      metin = await sinirliOku(yanit);
    } catch {
      return hata('gecersiz_yanit', { httpDurum: yanit.status });
    }
    let veri: unknown;
    try {
      veri = JSON.parse(metin);
    } catch {
      return hata('gecersiz_yanit', { httpDurum: yanit.status });
    }
    const dogru = ShowcaseKesitSemasi.safeParse(veri);
    if (!dogru.success || yanit.status !== 200) return hata('gecersiz_yanit', { httpDurum: yanit.status });
    return { ok: true, kesit: dogru.data, hedef };
  }

  async #token(): Promise<string | null> {
    try {
      const t = (await this.#sec.anahtarlar.oku(SHOWCASE_DEFTER_ANAHTARI))?.trim() ?? '';
      return TOKEN_DESENI.test(t) ? t : null;
    } catch {
      return null;
    }
  }
}
