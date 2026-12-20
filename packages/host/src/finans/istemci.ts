// Showcase salt-okuma finans istemcisi: GET /api/office/v1/finance-summary (S7 §6, plan §20.5).
// Yalnız FetchSarmal + okuma token'ı (finance:read) + tünelsiz HTTPS; SSH tüneli ve onay kartı ASLA.
import {
  FINANS_ISTEK_ID_SINIRI,
  type FinansHataKaydi,
  type FinansHataKodu,
  type ShowcaseFinansOzeti,
} from '@ofis/contracts';
import { finansYanitiniDonustur, ShowcaseFinansYanitSemasi } from '../showcase/finansSemasi.js';
import { AgHatasi, agMetniGizle, type FetchSarmal } from '../ag/fetchSarmal.js';

export const SHOWCASE_HEDEF_ID = 'showcase';
export const FINANS_OZET_YOLU = '/api/office/v1/finance-summary';
export const VARSAYILAN_FINANS_ZAMAN_ASIMI_MS = 15_000;

export type OkumaTokenSaglayici = () => string | null | undefined | Promise<string | null | undefined>;

export interface FinansIstemciSecenekleri {
  fetchSarmal: FetchSarmal;
  /** Yalnız `finance:read` okuma token'ı; yazma token'ı veya admin çerezi kullanılmaz. */
  okumaTokeniAl: OkumaTokenSaglayici;
  hedefId?: string;
  zamanAsimiMs?: number;
  saat?: () => number;
}

export type FinansGetirSonucu =
  | { ok: true; ozet: ShowcaseFinansOzeti }
  | { ok: false; erisimYok: boolean; hata: FinansHataKaydi };

function retryAfterCoz(yanit: Response): number | undefined {
  const ham = yanit.headers.get('retry-after');
  if (ham === null) return undefined;
  const sayi = Number(ham.trim());
  if (Number.isSafeInteger(Math.ceil(sayi)) && sayi > 0) return Math.ceil(sayi);
  return undefined;
}

function hataGovdesiCoz(metin: string): { code?: string; requestId?: string; message?: string } {
  try {
    const veri: unknown = JSON.parse(metin);
    if (typeof veri !== 'object' || veri === null) return {};
    const n = veri as Record<string, unknown>;
    return {
      ...(typeof n.code === 'string' && n.code.length > 0 ? { code: n.code } : {}),
      ...(typeof n.request_id === 'string' && n.request_id.length > 0 ? { requestId: n.request_id } : {}),
      ...(typeof n.message === 'string' && n.message.length > 0 ? { message: n.message } : {}),
    };
  } catch {
    return {};
  }
}

function httpHataKodu(durum: number): FinansHataKodu {
  if (durum === 429) return 'hiz_siniri';
  if (durum === 401) return 'yetkisiz';
  if (durum === 403) return 'kapsam_reddedildi';
  if (durum === 503) return 'servis_kullanilamiyor';
  return 'http_hatasi';
}

function zamanAsimiHatasiMi(hata: unknown): boolean {
  if (hata instanceof DOMException && (hata.name === 'TimeoutError' || hata.name === 'AbortError')) return true;
  if (hata instanceof Error && /timeout|timed out|aborted/i.test(hata.message)) return true;
  return false;
}

export class FinansIstemcisi {
  readonly #fetchSarmal: FetchSarmal;
  readonly #okumaTokeniAl: OkumaTokenSaglayici;
  readonly #hedefId: string;
  readonly #zamanAsimiMs: number;
  readonly #saat: () => number;

  constructor(sec: FinansIstemciSecenekleri) {
    this.#fetchSarmal = sec.fetchSarmal;
    this.#okumaTokeniAl = sec.okumaTokeniAl;
    this.#hedefId = sec.hedefId ?? SHOWCASE_HEDEF_ID;
    this.#zamanAsimiMs = sec.zamanAsimiMs ?? VARSAYILAN_FINANS_ZAMAN_ASIMI_MS;
    this.#saat = sec.saat ?? Date.now;
  }

  /** Tünelsiz okuma yolunun yapılandırılıp yapılandırılmadığını yan etkisiz denetler. */
  async erisimHazirMi(): Promise<boolean> {
    if (!this.#hedefUrlAl()) return false;
    const token = (await this.#okumaTokeniAl())?.trim() ?? '';
    return token.length > 0;
  }

  /** GET /api/office/v1/finance-summary çağrısı; tüm hatalar redaksiyonlu FinansHataKaydi döner. */
  async ozetGetir(sinyal?: AbortSignal): Promise<FinansGetirSonucu> {
    const zamanMs = this.#saat();
    const temel = this.#hedefUrlAl();
    if (temel === null) {
      return {
        ok: false,
        erisimYok: true,
        hata: {
          zamanMs,
          kod: 'erisim_yok',
          mesaj: 'Tünelsiz HTTPS Showcase finans adresi yapılandırılmadı (elle yenile gerekli)',
        },
      };
    }

    const token = (await this.#okumaTokeniAl())?.trim() ?? '';
    if (token.length === 0) {
      return {
        ok: false,
        erisimYok: true,
        hata: {
          zamanMs,
          kod: 'erisim_yok',
          mesaj: 'Finans okuma token’ı bulunamadı (elle yenile gerekli)',
        },
      };
    }

    const url = `${temel}${FINANS_OZET_YOLU}`;
    let yanit: Response;
    try {
      yanit = await this.#fetchSarmal.cagir(url, {
        yontem: 'GET',
        basliklar: { accept: 'application/json' },
        sirBasliklari: { authorization: `Bearer ${token}` },
        sirHedefi: this.#hedefId,
        zamanAsimiMs: this.#zamanAsimiMs,
        ...(sinyal !== undefined ? { sinyal } : {}),
      });
    } catch (hata) {
      const zamanAsimi = zamanAsimiHatasiMi(hata);
      const hamMesaj = hata instanceof Error ? hata.message : String(hata);
      const temiz = agMetniGizle(hamMesaj, [token]);
      const erisimYok = hata instanceof AgHatasi && (hata.kod === 'IZINSIZ_HEDEF' || hata.kod === 'LOOPBACK_SIR_YASAK');
      return {
        ok: false,
        erisimYok,
        hata: {
          zamanMs,
          kod: erisimYok ? 'erisim_yok' : zamanAsimi ? 'zaman_asimi' : 'ag_hatasi',
          mesaj: temiz.slice(0, 500),
        },
      };
    }

    let hamMetin: string;
    try {
      hamMetin = await yanit.text();
    } catch {
      return {
        ok: false, erisimYok: false,
        hata: { zamanMs, kod: 'gecersiz_yanit', httpDurum: yanit.status, mesaj: 'Showcase finans yanıtı okunamadı' },
      };
    }
    if (!yanit.ok) {
      const ayrinti = hataGovdesiCoz(hamMetin);
      const retryAfterSn = yanit.status === 429 ? retryAfterCoz(yanit) : undefined;
      const kod = httpHataKodu(yanit.status);
      const ek = ayrinti.code ? ` (${ayrinti.code})` : '';
      const mesaj = agMetniGizle(
        `Showcase finans yanıtı başarısız: HTTP ${yanit.status}${ek}${ayrinti.message ? ` — ${ayrinti.message}` : ''}`,
        [token],
      );
      return {
        ok: false,
        erisimYok: false,
        hata: {
          zamanMs,
          kod,
          httpDurum: yanit.status,
          ...(retryAfterSn !== undefined ? { retryAfterSn } : {}),
          ...(ayrinti.requestId === undefined ? {} : {
            istekId: agMetniGizle(ayrinti.requestId, [token]).slice(0, FINANS_ISTEK_ID_SINIRI),
          }),
          mesaj: mesaj.slice(0, 500),
        },
      };
    }

    let cozulmus: unknown;
    try {
      cozulmus = JSON.parse(hamMetin);
    } catch {
      return {
        ok: false,
        erisimYok: false,
        hata: { zamanMs, kod: 'gecersiz_yanit', httpDurum: yanit.status, mesaj: 'Showcase finans yanıtı geçersiz JSON' },
      };
    }

    const dogru = ShowcaseFinansYanitSemasi.safeParse(cozulmus);
    const ozet = dogru.success ? finansYanitiniDonustur(dogru.data) : null;
    if (ozet === null) {
      return {
        ok: false,
        erisimYok: false,
        hata: {
          zamanMs,
          kod: 'gecersiz_yanit',
          httpDurum: yanit.status,
          mesaj: 'Showcase finans yanıtı sözleşme şemasına uymuyor',
        },
      };
    }
    return { ok: true, ozet };
  }

  #hedefUrlAl(): string | null {
    try {
      return this.#fetchSarmal.hedefTemelUrl(this.#hedefId);
    } catch {
      return null;
    }
  }
}
