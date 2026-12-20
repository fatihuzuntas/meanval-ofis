// HTTP yönlendirici (mobil-uygulama §8): yalnız GET/POST(/HEAD statik); gövde sınırı; Origin; hız sınırı
// (kimliksiz trafik IP başına, güvenilir vekil arkasında X-Forwarded-For; imzalı istekler cihaz başına).
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  EslemeDurumSorgusuSemasi,
  MAC_KIMLIGI,
  PushAboneIstegiSemasi,
  PushErteleIstegiSemasi,
  ROLE_YOLLARI,
  SoruIstegiSemasi,
  TeslimIstegiSemasi,
  ZARFLAR_EN_COK,
} from '@ofis/mobil-protokol';
import type { RoleAyari } from '../ayar.js';
import { pushUcDurumu, type Cihaz, type CihazDeposu } from '../cihaz/depo.js';
import type { EslemeServisi } from '../cihaz/esleme.js';
import type { KuyrukDeposu } from '../kuyruk/depo.js';
import type { TeslimServisi } from '../kuyruk/teslim.js';
import type { Logcu } from '../log.js';
import type { PushDeposu } from '../push/depo.js';
import { pushUcIzinliMi } from '../push/gonderici.js';
import type { MacSoruYolu } from '../soru/macYolu.js';
import type { SoruServisi } from '../soru/servis.js';
import type { WsYonetici } from '../ws/yonetici.js';
import { HizSiniri, istemciAdresi } from './hiz.js';
import type { ImzaDogrulayici } from './imza.js';
import { statikSun } from './statik.js';
import { hataYaz, jsonYaz, roleHatasiMi, RoleHatasi } from './yanit.js';

export type YonlendiriciBagimliliklari = {
  ayar: RoleAyari;
  saat: () => number;
  log: Logcu;
  cihazlar: CihazDeposu;
  esleme: EslemeServisi;
  kuyruk: KuyrukDeposu;
  teslim: TeslimServisi;
  push: PushDeposu;
  imza: ImzaDogrulayici;
  soru: SoruServisi;
  macSoru: MacSoruYolu;
  ws: WsYonetici;
};

function loopbackKoken(koken: string): boolean {
  try {
    const h = new URL(koken).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
  } catch {
    return false;
  }
}

/** Origin varsa ROLE_GENEL_URL kökeni (yoksa Host ile aynı köken) ya da geliştirmede loopback olmalı. */
export function kokenIzinliMi(origin: string | undefined, host: string | undefined, ayar: RoleAyari): boolean {
  if (origin === undefined) return true;
  if (ayar.gelistirme && loopbackKoken(origin)) return true;
  if (ayar.genelUrl !== null) return origin === ayar.genelUrl;
  try {
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function govdeOku(req: IncomingMessage, enCok: number): Promise<Uint8Array> {
  const uzunluk = Number(req.headers['content-length'] ?? '0');
  if (Number.isFinite(uzunluk) && uzunluk > enCok) throw new RoleHatasi('cok_buyuk');
  const parcalar: Buffer[] = [];
  let toplam = 0;
  for await (const parca of req) {
    const b = parca as Buffer;
    toplam += b.length;
    if (toplam > enCok) throw new RoleHatasi('cok_buyuk');
    parcalar.push(b);
  }
  return new Uint8Array(Buffer.concat(parcalar));
}

function jsonAyristir(req: IncomingMessage, govde: Uint8Array): unknown {
  const tur = req.headers['content-type'] ?? '';
  if (!tur.toLowerCase().startsWith('application/json')) throw new RoleHatasi('gecersiz_istek', 'Content-Type JSON olmalı');
  try {
    return JSON.parse(Buffer.from(govde).toString('utf8'));
  } catch {
    throw new RoleHatasi('gecersiz_istek', 'JSON değil');
  }
}

/** Kova boyutları (dakikada). İmzalı istekler cihaz başına sayılır; IP kovaları yalnız kimliksiz trafiğe. */
export const HIZ = { statik: 300, acik: 120, katil: 10, cihaz: 240 } as const;

function istekYolu(req: IncomingMessage): URL {
  try {
    return new URL(req.url ?? '/', 'http://yerel');
  } catch {
    throw new RoleHatasi('gecersiz_istek', 'yol', 400);
  }
}

export class Yonlendirici {
  readonly #b: YonlendiriciBagimliliklari;
  readonly #statikHiz = new HizSiniri(HIZ.statik);
  readonly #acikHiz = new HizSiniri(HIZ.acik);
  readonly #katilHiz = new HizSiniri(HIZ.katil);
  readonly #cihazHiz = new HizSiniri(HIZ.cihaz);

  constructor(b: YonlendiriciBagimliliklari) {
    this.#b = b;
  }

  bakim(simdi: number): void {
    for (const k of [this.#statikHiz, this.#acikHiz, this.#katilHiz, this.#cihazHiz]) k.temizle(simdi);
  }

  async isle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      await this.#isle(req, res);
    } catch (h) {
      if (roleHatasiMi(h)) {
        hataYaz(res, h.kod, h.message, h.durum);
      } else {
        this.#b.log('http.ic_hata');
        hataYaz(res, 'ic_hata');
      }
    }
    this.#b.log('http', { kod: res.statusCode });
  }

  #ipSinir(kova: HizSiniri, req: IncomingMessage, simdi: number): void {
    if (!kova.izinVer(istemciAdresi(req, this.#b.ayar.guvenilirVekil ?? 0), simdi)) throw new RoleHatasi('hiz_siniri');
  }

  async #isle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const simdi = this.#b.saat();
    const yontem = req.method ?? 'GET';
    const url = istekYolu(req);
    const yol = url.pathname;
    if (!yol.startsWith('/v1/')) {
      if (yontem !== 'GET' && yontem !== 'HEAD') throw new RoleHatasi('gecersiz_istek', 'yöntem', 405);
      this.#ipSinir(this.#statikHiz, req, simdi);
      await statikSun(req, res, this.#b.ayar.pwaDizini);
      return;
    }
    if (yontem !== 'GET' && yontem !== 'POST') throw new RoleHatasi('gecersiz_istek', 'yöntem', 405);
    if (yontem === 'POST' && !kokenIzinliMi(req.headers.origin, req.headers.host, this.#b.ayar)) {
      throw new RoleHatasi('yetkisiz', 'köken');
    }
    const anahtar = `${yontem} ${yol}`;
    switch (anahtar) {
      case `GET ${ROLE_YOLLARI.saglik}`:
        this.#ipSinir(this.#acikHiz, req, simdi);
        return jsonYaz(res, 200, { tamam: true, surum: 1 });
      case `GET ${ROLE_YOLLARI.vapid}`:
        this.#ipSinir(this.#acikHiz, req, simdi);
        if (this.#b.ayar.vapid === null) throw new RoleHatasi('push_kapali');
        return jsonYaz(res, 200, { acikAnahtar: this.#b.ayar.vapid.acik });
      case `POST ${ROLE_YOLLARI.eslemeKatil}`:
        this.#ipSinir(this.#katilHiz, req, simdi);
        return this.#katil(req, res, await govdeOku(req, this.#b.ayar.zarfEnBuyuk), simdi);
      default:
        break;
    }
    // Buradan sonrası imzalı istekler: kayıtsız cihaz gövde okunmadan elenir, sınır cihaz başına.
    const bekliyorKabul = anahtar === `GET ${ROLE_YOLLARI.eslemeDurum}`;
    this.#b.imza.onDenetle(req, bekliyorKabul);
    const govde = yontem === 'POST' ? await govdeOku(req, this.#b.ayar.zarfEnBuyuk) : new Uint8Array(0);
    const cihaz = await this.#b.imza.dogrula({ req, govde, simdi, bekliyorKabul });
    if (!this.#cihazHiz.izinVer(cihaz.id, simdi)) throw new RoleHatasi('hiz_siniri');
    if (bekliyorKabul) {
      const sorgu = EslemeDurumSorgusuSemasi.safeParse({ eslemeId: url.searchParams.get('eslemeId') });
      if (!sorgu.success) throw new RoleHatasi('gecersiz_istek');
      return jsonYaz(res, 200, { durum: this.#b.esleme.telefonDurumu(sorgu.data.eslemeId, cihaz.id, simdi) });
    }
    await this.#imzali(anahtar, req, res, govde, cihaz, simdi);
  }

  async #katil(req: IncomingMessage, res: ServerResponse, govde: Uint8Array, simdi: number): Promise<void> {
    if (this.#b.ayar.macAnahtari === null) throw new RoleHatasi('yetkisiz', 'Mac anahtarı yapılandırılmamış');
    const katilim = await this.#b.esleme.katil(jsonAyristir(req, govde), simdi);
    this.#b.ws.gonder('mac', { t: 'esleme.katilim', katilim });
    this.#b.log('esleme.katilim', { kimlik: katilim.cihazId });
    jsonYaz(res, 202, { durum: 'bekliyor' });
  }

  async #imzali(
    anahtar: string,
    req: IncomingMessage,
    res: ServerResponse,
    govde: Uint8Array,
    cihaz: Cihaz,
    simdi: number,
  ): Promise<void> {
    switch (anahtar) {
      case `POST ${ROLE_YOLLARI.zarf}`: {
        const id = await this.#b.teslim.kabul(jsonAyristir(req, govde), { rol: 'tel', kimlik: cihaz.id }, simdi);
        return jsonYaz(res, 202, { alindi: id });
      }
      case `GET ${ROLE_YOLLARI.zarflar}`: {
        const enHam = new URL(req.url ?? '/', 'http://yerel').searchParams.get('en');
        const en = enHam === null ? ZARFLAR_EN_COK : Number(enHam);
        if (!Number.isInteger(en) || en < 1 || en > ZARFLAR_EN_COK) throw new RoleHatasi('gecersiz_istek');
        const { zarflar, kalan } = this.#b.kuyruk.bekleyenler(cihaz.id, en, simdi);
        return jsonYaz(res, 200, { zarflar, kalan });
      }
      case `POST ${ROLE_YOLLARI.teslim}`: {
        const g = TeslimIstegiSemasi.safeParse(jsonAyristir(req, govde));
        if (!g.success) throw new RoleHatasi('gecersiz_istek');
        this.#b.kuyruk.teslim(cihaz.id, g.data.idler);
        return jsonYaz(res, 200, { tamam: true });
      }
      case `POST ${ROLE_YOLLARI.pushAbone}`: {
        const g = PushAboneIstegiSemasi.safeParse(jsonAyristir(req, govde));
        if (!g.success) throw new RoleHatasi('push_gecersiz_uc');
        const { pushIzinliKokler, gelistirme } = this.#b.ayar;
        if (!pushUcIzinliMi(g.data.endpoint, pushIzinliKokler, gelistirme)) throw new RoleHatasi('push_gecersiz_uc');
        this.#b.cihazlar.pushAboneYaz(cihaz.id, g.data.endpoint, simdi);
        this.#b.ws.gonder('mac', { t: 'push.durum', cihazId: cihaz.id, durum: 'gecerli' });
        return jsonYaz(res, 200, { tamam: true });
      }
      case `POST ${ROLE_YOLLARI.pushErtele}`: {
        const g = PushErteleIstegiSemasi.safeParse(jsonAyristir(req, govde));
        if (!g.success) throw new RoleHatasi('gecersiz_istek');
        return jsonYaz(res, 200, this.#b.push.ertele(cihaz.id, g.data.pushId, simdi));
      }
      case `GET ${ROLE_YOLLARI.durum}`: {
        const mac = this.#b.ws.macVarligi();
        return jsonYaz(res, 200, {
          macCevrimici: mac.cevrimici,
          macSonGorulme: mac.sonGorulme,
          bekleyenTm: this.#b.kuyruk.gonderenBekleyenSayisi(cihaz.id, simdi),
          bekleyenMt: this.#b.kuyruk.bekleyenSayisi(cihaz.id, simdi),
          pushPlaniBitis: cihaz.pushPlanBitis,
          pushDurumu: pushUcDurumu(cihaz),
        });
      }
      case `POST ${ROLE_YOLLARI.soru}`: {
        const g = SoruIstegiSemasi.safeParse(jsonAyristir(req, govde));
        if (!g.success) throw new RoleHatasi('gecersiz_istek');
        // Mac-önce: Mac çevrimiçi ve boşsa önce ona denenir; ilk parçadan önce düşerse API yolu.
        const m = await this.#b.macSoru.dene(g.data, res);
        const sonuc = m === 'dus' ? await this.#b.soru.yanitla(g.data, res, this.#b.saat) : m;
        this.#b.log('soru', { kimlik: cihaz.id, kod: sonuc, ...(m === 'dus' ? {} : { yon: 'mac' as const }) });
        return;
      }
      case `GET ${ROLE_YOLLARI.soruButce}`: {
        const durum = this.#b.soru.butceDurumu(simdi);
        return jsonYaz(res, 200, { ...durum, etkin: durum.etkin || this.#b.ws.cevrimiciMi(MAC_KIMLIGI) });
      }
      default:
        throw new RoleHatasi('gecersiz_istek', 'yol yok', 404);
    }
  }
}
