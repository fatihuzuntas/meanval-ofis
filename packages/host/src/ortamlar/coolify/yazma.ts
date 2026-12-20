// M13 host Coolify yazma (plan §7.2, §7.5, §24.3): deploy/restart yalnız masaüstü kalkan kartıyla.
// Kart host'ta açılır (`coolify.yazmaHazirla`), `ui` rolü karar verir (`coolify.yazmaKarar`);
// onaylanınca POST'u host yürütür. Yazma token'ı Keychain `ofis.coolify.<panel>.yazma` (okuma token'ı
// ve GET allowlist'i ayrı kalır). Ajan, Telegram ya da kanca kart AÇAMAZ; PIN oturumlu Telegram yalnız
// masaüstünde açık kartın kararını verebilir (tam yetki K3). Otomatik tekrar yok.
import { randomUUID } from 'node:crypto';
import {
  CoolifyYazmaKartiSemasi,
  type CoolifyPaneli, type CoolifyYazmaFiili, type CoolifyYazmaKarti, type OfisYaml,
} from '@ofis/contracts';
import { FetchSarmal } from '../../ag/fetchSarmal.js';
import type { Db } from '../../db.js';
import type { OlayYazici } from '../../olayYazici.js';

const KIMLIK = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const KART_TURU = 'coolify_yazma';
const KART_OMRU_MS = 10 * 60_000;
type Ag = Pick<FetchSarmal, 'cagir' | 'hedefTemelUrl'>;
type Panel = NonNullable<NonNullable<OfisYaml['ortamlar']>['coolify']>[number];

/** Yazma allowlist'i: yalnız POST ve iki sabit fiil. GET okuma allowlist'inden (istemci.ts) bağımsız. */
export function coolifyYazmaHedefi(fiil: CoolifyYazmaFiili, uuid: string): { yol: string; sorgu: string } | null {
  if (!KIMLIK.test(uuid)) return null;
  return fiil === 'deploy'
    ? { yol: '/api/v1/deploy', sorgu: `uuid=${uuid}&force=false` }
    : { yol: `/api/v1/applications/${uuid}/restart`, sorgu: '' };
}

export class CoolifyYazmaHatasi extends Error {
  constructor(readonly kod: 'panel_yok' | 'uygulama_yok' | 'kart_yok' | 'kart_kapali' | 'gecersiz', mesaj: string) {
    super(mesaj);
  }
}

export interface CoolifyYazmaSecenekleri {
  db: Db;
  etkin: () => OfisYaml | null;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  /** Son okunan panel görüntüsü: kart yalnız gözlenmiş uygulama için açılır. */
  paneller: (kurumId?: string) => CoolifyPaneli[];
  yazici?: Pick<OlayYazici, 'yaz'>;
  saat?: () => number;
  fetchSarmalKur?: (panel: { id: string; url: string }) => Ag;
}

function deployKimligi(govde: unknown): string | null {
  const kayit = (d: unknown): Record<string, unknown> | null =>
    typeof d === 'object' && d !== null && !Array.isArray(d) ? d as Record<string, unknown> : null;
  const k = kayit(govde);
  const liste = Array.isArray(k?.['deployments']) ? k['deployments'] : [k];
  const aday = kayit(liste[0])?.['deployment_uuid'];
  return typeof aday === 'string' && KIMLIK.test(aday) ? aday : null;
}

export class CoolifyYazmaServisi {
  readonly #saat: () => number;
  readonly #suren = new Set<string>();

  constructor(private readonly s: CoolifyYazmaSecenekleri) {
    this.#saat = s.saat ?? Date.now;
  }

  #panel(panelId: string): Panel | undefined {
    return this.s.etkin()?.ortamlar?.coolify?.find(p => p.id === panelId);
  }

  #oku(kartId: string): CoolifyYazmaKarti | null {
    const r = this.s.db.get<{ data_json: string }>('SELECT data_json FROM env_snapshot WHERE kind = ? AND target = ?', KART_TURU, kartId);
    if (r === undefined) return null;
    try {
      const v = CoolifyYazmaKartiSemasi.safeParse(JSON.parse(r.data_json));
      return v.success ? v.data : null;
    } catch {
      return null;
    }
  }

  #yaz(k: CoolifyYazmaKarti): CoolifyYazmaKarti {
    this.s.db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES (?, ?, ?, ?)
      ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
    KART_TURU, k.kartId, this.#saat(), JSON.stringify(k));
    try {
      this.s.yazici?.yaz({ type: 'coolify.yazma', ts: this.#saat(), kartId: k.kartId, panelId: k.panelId, fiil: k.fiil, durum: k.durum });
    } catch {
      // Olay yazılamazsa kart durumu yine kalıcıdır.
    }
    return k;
  }

  /** Kalıcı kart (Telegram köprüsü metni karttan kurar); yoksa null. */
  kart(kartId: string): CoolifyYazmaKarti | null {
    return this.#oku(kartId);
  }

  /** Açık ve süresi dolmamış kartlar (en eski önce, en çok 50). */
  acikKartlar(): CoolifyYazmaKarti[] {
    const sinir = this.#saat() - KART_OMRU_MS;
    return this.s.db.all<{ target: string }>(
      'SELECT target FROM env_snapshot WHERE kind = ? ORDER BY observed_at, target', KART_TURU,
    ).map(r => this.#oku(r.target)).filter((k): k is CoolifyYazmaKarti => k?.durum === 'acik' && k.olusturma > sinir).slice(0, 50);
  }

  /** Masaüstü kartı açar; hiçbir ağ yazması yapmaz. */
  hazirla(p: { panelId: string; uuid: string; fiil: CoolifyYazmaFiili }): CoolifyYazmaKarti {
    const panel = this.#panel(p.panelId);
    if (panel === undefined) throw new CoolifyYazmaHatasi('panel_yok', 'Onaylı Coolify paneli yok');
    if (coolifyYazmaHedefi(p.fiil, p.uuid) === null) throw new CoolifyYazmaHatasi('gecersiz', 'Geçersiz uygulama kimliği');
    const uygulama = this.s.paneller(panel.kurum).find(x => x.panelId === panel.id)?.uygulamalar.find(u => u.uuid === p.uuid);
    if (uygulama === undefined) throw new CoolifyYazmaHatasi('uygulama_yok', 'Uygulama panel görüntüsünde yok');
    return this.#yaz({
      kartId: randomUUID(), panelId: panel.id, kurumId: panel.kurum, uuid: p.uuid, uygulamaAd: uygulama.ad,
      fiil: p.fiil, durum: 'acik', olusturma: this.#saat(), karar: null, deploymentUuid: null, mesaj: null,
    });
  }

  /** Masaüstü ya da PIN oturumlu Telegram kararı: ret kapatır; onay POST'u bir kez yürütür. */
  async karar(kartId: string, onay: boolean): Promise<CoolifyYazmaKarti> {
    const kart = this.#oku(kartId);
    if (kart === null) throw new CoolifyYazmaHatasi('kart_yok', 'Kart bulunamadı');
    if (kart.durum !== 'acik' || this.#suren.has(kartId)) throw new CoolifyYazmaHatasi('kart_kapali', 'Kart daha önce yanıtlandı');
    const simdi = this.#saat();
    if (!onay) return this.#yaz({ ...kart, durum: 'reddedildi', karar: simdi });
    if (simdi - kart.olusturma > KART_OMRU_MS) return this.#yaz({ ...kart, durum: 'suresi_doldu', karar: simdi });
    this.#suren.add(kartId);
    // Önce "yürütülüyor" kalıcı yazılır: çökme sonrası aynı kart ikinci kez yürütülmez.
    this.#yaz({ ...kart, durum: 'yurutuluyor', karar: simdi });
    try {
      const sonuc = await this.#post(kart);
      return this.#yaz({ ...kart, karar: simdi, ...sonuc });
    } finally {
      this.#suren.delete(kartId);
    }
  }

  async #post(kart: CoolifyYazmaKarti): Promise<Pick<CoolifyYazmaKarti, 'durum' | 'deploymentUuid' | 'mesaj'>> {
    const hata = (mesaj: string) => ({ durum: 'hata' as const, deploymentUuid: null, mesaj });
    const panel = this.#panel(kart.panelId);
    const hedef = coolifyYazmaHedefi(kart.fiil, kart.uuid);
    if (panel === undefined || panel.kurum !== kart.kurumId || hedef === null) return hata('Panel yapılandırması değişti');
    const sirAdi = `ofis.coolify.${panel.id}.yazma`;
    let token: string | undefined;
    try {
      token = (await this.s.sirOku(sirAdi))?.trim();
    } catch {
      token = undefined;
    }
    if (!token || !/^[!-~]{1,4096}$/.test(token)) return hata('Yazma anahtarı Keychain\'de yok');
    const ag = this.s.fetchSarmalKur?.(panel) ?? new FetchSarmal({ coolifyPanelleri: [panel], varsayilanTelegram: false });
    const sirHedefi = `coolify:${panel.id}`;
    try {
      const temel = new URL(ag.hedefTemelUrl(sirHedefi));
      if (temel.protocol !== 'https:' || temel.username || temel.password || temel.search || temel.hash) return hata('Panel adresi geçersiz');
      const url = `${temel.origin}${hedef.yol}${hedef.sorgu === '' ? '' : `?${hedef.sorgu}`}`;
      const yanit = await ag.cagir(url, {
        yontem: 'POST', sirHedefi, sirBasliklari: { Authorization: `Bearer ${token}` },
        basliklar: { Accept: 'application/json' }, sinyal: AbortSignal.timeout(15_000),
        gonderimGecerliMi: () => this.#panel(panel.id)?.url === panel.url,
      });
      const metin = (await yanit.text()).slice(0, 64 * 1024);
      if (!yanit.ok) return hata(yanit.status === 401 || yanit.status === 403 ? 'Yazma yetkisi yok' : `Coolify ${yanit.status} döndü`);
      let govde: unknown = null;
      try {
        govde = JSON.parse(metin) as unknown;
      } catch {
        govde = null;
      }
      return { durum: 'yurutuldu', deploymentUuid: deployKimligi(govde), mesaj: kart.fiil === 'deploy' ? 'Deploy kuyruğa alındı' : 'Yeniden başlatma istendi' };
    } catch {
      // Ağ hatasında istek gitmiş olabilir: sonuç belirsiz, otomatik tekrar yok.
      return hata('Ağ hatası; sonuç belirsiz, panelden doğrula');
    }
  }
}
