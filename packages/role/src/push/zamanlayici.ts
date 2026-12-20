// Push zamanlayıcısı (mobil-uygulama §9): 15 sn tik; zamanı gelen öğeyi gönderir.
// 404/410 → uç geçersiz (Mac'e push.durum); 429/5xx → 1, 5, 15 dk sonra yeniden; ttl dolunca bırakılır.
import type { PushOgesi, RoleCercevesi } from '@ofis/mobil-protokol';
import type { CihazDeposu } from '../cihaz/depo.js';
import { RoleHatasi } from '../http/yanit.js';
import type { Logcu } from '../log.js';
import type { PushDeposu, PushSatiri } from './depo.js';
import type { PushGonderici } from './gonderici.js';

export const PUSH_TIK_MS = 15_000;
const YENIDEN_DENE_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;
const GOVDE_EN_COK = 4096;

export type MacIletici = (cerceve: RoleCercevesi) => void;

export class PushZamanlayici {
  readonly #depo: PushDeposu;
  readonly #cihazlar: CihazDeposu;
  readonly #gonderici: PushGonderici | null;
  readonly #macaIlet: MacIletici;
  readonly #log: Logcu;
  #calisiyor: Promise<void> | null = null;

  constructor(a: {
    depo: PushDeposu;
    cihazlar: CihazDeposu;
    gonderici: PushGonderici | null;
    macaIlet: MacIletici;
    log: Logcu;
  }) {
    this.#depo = a.depo;
    this.#cihazlar = a.cihazlar;
    this.#gonderici = a.gonderici;
    this.#macaIlet = a.macaIlet;
    this.#log = a.log;
  }

  get etkin(): boolean {
    return this.#gonderici !== null;
  }

  #cihazDenetle(cihazId: string): void {
    const c = this.#cihazlar.getir(cihazId);
    if (c === null) throw new RoleHatasi('cihaz_yok');
    if (c.durum === 'iptal') throw new RoleHatasi('cihaz_iptal');
  }

  #govdeDenetle(ogeler: readonly PushOgesi[]): void {
    for (const o of ogeler) {
      // b64url uzunluğundan çözülmüş bayt sayısı.
      if (Math.floor((o.govde.length * 3) / 4) > GOVDE_EN_COK) throw new RoleHatasi('gecersiz_istek', 'push gövdesi büyük');
    }
  }

  /** Mac `push.plan`: cihazın bekleyen planı atomik değişir. */
  planAl(cihazId: string, ogeler: readonly PushOgesi[], ufukBitis: number, simdi: number): void {
    this.#cihazDenetle(cihazId);
    this.#govdeDenetle(ogeler);
    this.#depo.planDegistir(cihazId, ogeler, simdi);
    this.#cihazlar.pushPlanBitisYaz(cihazId, ufukBitis);
    this.#log('push.plan', { kimlik: cihazId, boyut: ogeler.length });
  }

  /** Mac `push.simdi`: tek öğe, hemen denenir. */
  async simdiAl(cihazId: string, oge: PushOgesi, simdi: number): Promise<void> {
    this.#cihazDenetle(cihazId);
    this.#govdeDenetle([oge]);
    this.#depo.tekEkle(cihazId, oge);
    await this.tik(simdi);
  }

  /** Tik: aynı anda tek tur çalışır. */
  tik(simdi: number): Promise<void> {
    if (this.#calisiyor !== null) return this.#calisiyor;
    this.#calisiyor = this.#tur(simdi).finally(() => {
      this.#calisiyor = null;
    });
    return this.#calisiyor;
  }

  async #tur(simdi: number): Promise<void> {
    if (this.#gonderici === null) return; // push kapalı: plan saklanır ama gönderilmez
    for (const oge of this.#depo.zamaniGelenler(simdi)) await this.#tekGonder(this.#gonderici, oge, simdi);
  }

  async #tekGonder(gonderici: PushGonderici, oge: PushSatiri, simdi: number): Promise<void> {
    if (simdi > oge.zaman + oge.ttlSn * 1000) {
      this.#depo.birak(oge.pushId);
      return;
    }
    const cihaz = this.#cihazlar.getir(oge.cihazId);
    if (cihaz === null || cihaz.durum === 'iptal') {
      this.#depo.birak(oge.pushId);
      return;
    }
    // Abone yok ya da uç geçersiz: öğe bekler (ttl dolunca düşer).
    if (cihaz.pushEndpoint === null || cihaz.pushDurum === 'gecersiz_uc') return;
    const sonuc = await gonderici.gonder(cihaz.pushEndpoint, oge, simdi);
    this.#log('push.gonderim', { kimlik: oge.pushId, kod: sonuc });
    if (sonuc === 'gonderildi') {
      this.#depo.gonderildi(oge.pushId, simdi);
    } else if (sonuc === 'gecersiz_uc') {
      this.#cihazlar.pushUcGecersiz(cihaz.id, simdi);
      this.#macaIlet({ t: 'push.durum', cihazId: cihaz.id, durum: 'gecersiz_uc' });
    } else if (sonuc === 'yeniden_dene') {
      const bekleme = YENIDEN_DENE_MS[oge.deneme];
      if (bekleme === undefined) this.#depo.birak(oge.pushId);
      else this.#depo.yenidenDene(oge.pushId, simdi + bekleme, oge.deneme + 1);
    } else {
      this.#depo.birak(oge.pushId);
    }
  }
}
