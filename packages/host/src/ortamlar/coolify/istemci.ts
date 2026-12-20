import type { CoolifySorunNedeni } from '@ofis/contracts';
import type { FetchSarmal } from '../../ag/fetchSarmal.js';

const KIMLIK = '[A-Za-z0-9][A-Za-z0-9-]{0,63}';
const UYGULAMALAR = /^\/api\/v1\/applications$/;
const DEPLOY_LISTESI = new RegExp(`^/api/v1/deployments/applications/(${KIMLIK})$`);
const DEPLOY_DETAYI = new RegExp(`^/api/v1/deployments/(${KIMLIK})$`);
// Envanter (Coolify OpenAPI, 25 Kas 2026): sunucu listesi, sunucunun kaynakları ve alan adları, uygulama ayrıntısı.
// Tekil `/servers/{uuid}`, `validate` ve her `envs` yolu yasak kalır.
const SUNUCULAR = /^\/api\/v1\/servers$/;
const SUNUCU_ALT = new RegExp(`^/api/v1/servers/(${KIMLIK})/(?:resources|domains)$`);
const UYGULAMA_DETAYI = new RegExp(`^/api/v1/applications/(${KIMLIK})$`);
const ENVS = /(?:^|\/)envs(?:\/|$)/i;
const YAZMA = /(?:^|\/)(?:deploy|start|stop|restart|execute|cancel|rollback)(?:\/|$)/i;
const SURUM = /^v?4\.\d{1,3}\.\d{1,4}(?:-beta\.\d{1,5})?$/;
/**
 * Dağıtım listesi yalnız en yeni kayıtla istenir: Coolify listeyi yeniden eskiye ve derleme günlükleriyle döndürür.
 * Varsayılan 10 kayıt (kayıt başına ~400 KB günlük) 4 MB sınırını aşıp bütün paneli okunamaz bırakıyordu.
 */
export const DEPLOY_SORGUSU = '?skip=0&take=1';

export function coolifyYolIzinliMi(yontem: string, yol: string, surum: string | null): boolean {
  if (yontem !== 'GET' || /[^/A-Za-z0-9-]/.test(yol) || YAZMA.test(yol) || ENVS.test(yol)) return false;
  if (yol === '/api/v1/version') return true;
  // Belgelenen v4 API ailesi. Yeni ana sürüm için ayrı yol ve alan sözleşmesi gerekir.
  return surum !== null && SURUM.test(surum)
    && (UYGULAMALAR.test(yol) || DEPLOY_LISTESI.test(yol)
      || (DEPLOY_DETAYI.test(yol) && !yol.endsWith('/applications'))
      || SUNUCULAR.test(yol) || SUNUCU_ALT.test(yol) || UYGULAMA_DETAYI.test(yol));
}

export class CoolifyOkumaHatasi extends Error {
  constructor(readonly kod: 'yetki' | 'erisilemedi' | 'desteklenmiyor', readonly beklemeMs = 0,
    readonly neden: CoolifySorunNedeni = kod, readonly httpDurum: number | null = null) {
    super('Coolify okuması tamamlanamadı');
  }
}

function yanitNedeni(durum: number): CoolifySorunNedeni {
  if (durum === 401 || durum === 403) return 'yetki';
  if (durum === 429) return 'hiz_siniri';
  return durum >= 500 ? 'sunucu_hatasi' : 'erisilemedi';
}

const EN_COK_BAYT = 4 * 1024 * 1024;

async function metinOku(yanit: Response): Promise<string> {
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
      if (boyut > EN_COK_BAYT) throw new CoolifyOkumaHatasi('erisilemedi');
      metin += cozum.decode(parca.value, { stream: true });
    }
  } finally {
    void okuyucu.cancel().catch(() => undefined);
  }
}

function beklemeSuresi(yanit: Response, simdi: number): number {
  const deger = yanit.headers.get('retry-after');
  if (!deger) return 0;
  const ms = /^\d+$/.test(deger) ? Number(deger) * 1000 : Date.parse(deger) - simdi;
  return Number.isFinite(ms) ? Math.min(60 * 60_000, Math.max(0, ms)) : 0;
}

export class CoolifyIstemcisi {
  #surum: string | null = null;

  constructor(private readonly ag: Pick<FetchSarmal, 'cagir' | 'hedefTemelUrl'>,
    private readonly panelId: string, private readonly token: string, private readonly saat: () => number,
    private readonly gecerliMi: () => boolean = () => true) {}

  async surumOku(): Promise<string> {
    const ham = (await this.#metin('/api/v1/version')).trim();
    const surum = ham.replace(/^"([^"]+)"$/, '$1');
    if (!SURUM.test(surum)) throw new CoolifyOkumaHatasi('desteklenmiyor');
    this.#surum = surum;
    return surum;
  }

  async oku(yol: string, sorgu?: typeof DEPLOY_SORGUSU): Promise<unknown> {
    try {
      return JSON.parse(await this.#metin(yol, sorgu)) as unknown;
    } catch (hata) {
      if (hata instanceof CoolifyOkumaHatasi) throw hata;
      throw new CoolifyOkumaHatasi('erisilemedi');
    }
  }

  async #metin(yol: string, sorgu?: typeof DEPLOY_SORGUSU): Promise<string> {
    if (!coolifyYolIzinliMi('GET', yol, this.#surum)) throw new CoolifyOkumaHatasi('desteklenmiyor');
    if (sorgu !== undefined && (sorgu !== DEPLOY_SORGUSU || !DEPLOY_LISTESI.test(yol))) throw new CoolifyOkumaHatasi('desteklenmiyor');
    const hedef = `coolify:${this.panelId}`;
    const temel = new URL(this.ag.hedefTemelUrl(hedef));
    if (!['/', '/api/v1', '/api/v1/'].includes(temel.pathname) || temel.username || temel.password
      || temel.search || temel.hash) throw new CoolifyOkumaHatasi('desteklenmiyor');
    const sinyal = AbortSignal.timeout(8000);
    let yanit: Response;
    try {
      yanit = await this.ag.cagir(temel.origin + yol + (sorgu ?? ''), {
        yontem: 'GET', sirHedefi: hedef, sirBasliklari: { Authorization: `Bearer ${this.token}` },
        basliklar: { Accept: 'application/json, text/plain' }, sinyal, gonderimGecerliMi: this.gecerliMi,
      });
    } catch (hata) {
      const zaman = sinyal.aborted || (hata instanceof DOMException && hata.name === 'TimeoutError');
      throw new CoolifyOkumaHatasi('erisilemedi', 0, zaman ? 'zaman_asimi' : 'erisilemedi');
    }
    if (!yanit.ok) {
      void yanit.body?.cancel().catch(() => undefined);
      const neden = yanitNedeni(yanit.status);
      throw new CoolifyOkumaHatasi(neden === 'yetki' ? 'yetki' : 'erisilemedi', beklemeSuresi(yanit, this.saat()),
        neden, yanit.status >= 100 && yanit.status <= 599 ? yanit.status : null);
    }
    return metinOku(yanit);
  }
}
