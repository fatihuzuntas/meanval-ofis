// Mac-önce soru yolu: Mac çevrimiçiyse soru önce WS ile Mac'e denenir (8 sn kabul, 60 sn ilk parça).
// İlk parçadan önce ret/süre/kopma → 'dus' (telefona tek bayt yazılmadı; API yolu güvenle çalışır).
// İlk parçadan sonra hata → SSE `soru_model_hatasi`. Soru ve yanıt metni hiçbir alanda saklanmaz/loglanmaz.
import type { ServerResponse } from 'node:http';
import {
  kimlikUret, MAC_KIMLIGI, SORU_MAC_KABUL_MS, SORU_MAC_YANIT_MS,
  type IstemciCercevesi, type RoleCercevesi, type SoruIstegi,
} from '@ofis/mobil-protokol';
import { guvenlikBasliklari } from '../http/yanit.js';
import type { Logcu } from '../log.js';
import { sseBaslat, type SseYazici } from './sse.js';

export type MacSoruSonucu = 'mac_bitti' | 'mac_hata' | 'kopuk' | 'dus';
type SoruCercevesi = Extract<IstemciCercevesi, { t: 'soru.kabul' | 'soru.ret' | 'soru.parca' | 'soru.bitti' }>;

export type MacSoruBagimliliklari = {
  ws: { gonder(kimlik: string, c: RoleCercevesi): boolean; cevrimiciMi(kimlik: string): boolean };
  /** API bütçe durumu (bitti olayındaki kalan/yenilenme); Mac yolu bütçeye işlemez. */
  butce: (simdi: number) => { kalan: number; yenilenme: number };
  saat: () => number;
  log: Logcu;
  kabulMs?: number;
  yanitMs?: number;
};

type Bekleyen = {
  soruId: string;
  evre: 'kabul' | 'yanit' | 'akiyor';
  res: ServerResponse;
  sse: SseYazici | null;
  zaman: NodeJS.Timeout | null;
  kapandi: () => void;
  coz: (s: MacSoruSonucu) => void;
};

export class MacSoruYolu {
  readonly #b: MacSoruBagimliliklari;
  #bekleyen: Bekleyen | null = null;

  constructor(b: MacSoruBagimliliklari) {
    this.#b = b;
  }

  /** Mac'e dener; 'dus' ise çağıran API yoluna geçer (res'e hiçbir şey yazılmamıştır). */
  dene(istek: SoruIstegi, res: ServerResponse): Promise<MacSoruSonucu> {
    if (this.#bekleyen !== null || !this.#b.ws.cevrimiciMi(MAC_KIMLIGI)) return Promise.resolve('dus');
    if (res.destroyed) return Promise.resolve('kopuk');
    const soruId = kimlikUret();
    if (!this.#b.ws.gonder(MAC_KIMLIGI, { t: 'soru.sor', soruId, mesajlar: istek.mesajlar })) return Promise.resolve('dus');
    return new Promise((coz) => {
      const b: Bekleyen = { soruId, evre: 'kabul', res, sse: null, zaman: null, kapandi: () => undefined, coz };
      // Telefon koptu: Mac durdurulur, API'ye düşülmez.
      b.kapandi = () => this.#bitir(b, 'kopuk', 'kopuk', true);
      res.on('close', b.kapandi);
      this.#bekleyen = b;
      this.#sure(b, this.#b.kabulMs ?? SORU_MAC_KABUL_MS);
    });
  }

  /** Mac'ten gelen soru.* çerçevesi; bekleyen soruya uymayan sessizce yok sayılır. */
  cerceve(c: SoruCercevesi): void {
    const b = this.#bekleyen;
    if (b === null || c.soruId !== b.soruId) return;
    switch (c.t) {
      case 'soru.kabul':
        if (b.evre !== 'kabul') return;
        b.evre = 'yanit';
        this.#sure(b, this.#b.yanitMs ?? SORU_MAC_YANIT_MS);
        return;
      case 'soru.ret':
        if (b.evre === 'akiyor') this.#akisHatasi(b, c.neden);
        else this.#bitir(b, 'dus', c.neden, false);
        return;
      case 'soru.parca':
        if (b.sse === null) {
          guvenlikBasliklari(b.res);
          b.sse = sseBaslat(b.res);
          b.evre = 'akiyor';
          b.sse.olay('kaynak', { kaynak: 'mac' });
        }
        b.sse.olay('parca', { metin: c.metin });
        this.#sure(b, this.#b.yanitMs ?? SORU_MAC_YANIT_MS);
        return;
      case 'soru.bitti': {
        if (b.sse === null) {
          this.#bitir(b, 'dus', 'bos', true);
          return;
        }
        const d = this.#b.butce(this.#b.saat());
        b.sse.olay('bitti', { girdi: c.girdi, cikti: c.cikti, kalan: d.kalan, yenilenme: d.yenilenme });
        this.#bitir(b, 'mac_bitti', 'bitti', false);
        return;
      }
    }
  }

  /** Mac WS bağlantısı koptu. */
  macKapandi(): void {
    const b = this.#bekleyen;
    if (b === null) return;
    if (b.evre === 'akiyor') this.#akisHatasi(b, 'mac_koptu');
    else this.#bitir(b, 'dus', 'mac_koptu', false);
  }

  #sure(b: Bekleyen, ms: number): void {
    if (b.zaman !== null) clearTimeout(b.zaman);
    b.zaman = setTimeout(() => {
      if (b.evre === 'akiyor') this.#akisHatasi(b, 'sure', true);
      else this.#bitir(b, 'dus', 'sure', true);
    }, ms);
  }

  #akisHatasi(b: Bekleyen, kod: string, iptal = true): void {
    b.sse?.olay('hata', { kod: 'soru_model_hatasi' });
    this.#bitir(b, 'mac_hata', kod, iptal);
  }

  #bitir(b: Bekleyen, sonuc: MacSoruSonucu, kod: string, iptal: boolean): void {
    if (this.#bekleyen !== b) return;
    this.#bekleyen = null;
    if (b.zaman !== null) clearTimeout(b.zaman);
    b.res.off('close', b.kapandi);
    if (iptal) this.#b.ws.gonder(MAC_KIMLIGI, { t: 'soru.iptal', soruId: b.soruId });
    b.sse?.bitir();
    this.#b.log('soru.mac', { yon: 'mac', kod });
    b.coz(sonuc);
  }

  /** Kapanış: bekleyen soru Mac'e iptal edilir. */
  kapat(): void {
    const b = this.#bekleyen;
    if (b === null) return;
    if (b.evre === 'akiyor') this.#akisHatasi(b, 'kapandi');
    else this.#bitir(b, 'dus', 'kapandi', true);
  }
}
