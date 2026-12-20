import { AgHatasi } from '../ag/fetchSarmal.js';
import type { KayitModu, ModAnligi } from '../cikis/kayitModu.js';
import type { OlayYazici } from '../olayYazici.js';
import { TelegramApiHatasi, TelegramHizSiniriHatasi } from '../telegram/istemci.js';
import { TIK_MS } from '../zamanlayici/tik.js';
import type { OutboxDeposu, OutboxHatasi, OutboxKanali, OutboxLease } from './depo.js';
import type { OutboxPolitikasi } from './politika.js';

export type GonderimSonucu =
  | { durum: 'teslim'; kanalRef: string; sonrakiImlec?: string }
  | { durum: 'iptal' | 'ertele' };

export type VadeSatiri = { text: string } | { durum: 'iptal' | 'ertele' };

export interface OutboxHedefi {
  aliciHash: string;
  hizSiniriKimligi?: string;
  gonder(kayit: OutboxLease, mod: ModAnligi, sinyal: AbortSignal): Promise<GonderimSonucu>;
  vade?: {
    satir(kayit: OutboxLease, mod: ModAnligi): VadeSatiri;
    gonder(text: string, mod: ModAnligi, sinyal: AbortSignal): Promise<GonderimSonucu>;
  };
}

export type KanalHedefi = () => OutboxHedefi | null | Promise<OutboxHedefi | null>;

interface CalisanSecenekleri {
  depo: OutboxDeposu;
  politika: OutboxPolitikasi;
  kayitModu: KayitModu;
  kanallar: Readonly<Partial<Record<OutboxKanali, KanalHedefi>>>;
  yazici?: OlayYazici;
  saat?: () => number;
  rastgele?: () => number;
}

const EN_COK_TIK_TESLIMI = 50;
const TABAN_BACKOFF_MS = 5_000;

export class OutboxCalisani {
  readonly #saat: () => number;
  readonly #rastgele: () => number;
  #calisiyor = false;

  constructor(private readonly sec: CalisanSecenekleri) {
    this.#saat = sec.saat ?? Date.now;
    this.#rastgele = sec.rastgele ?? Math.random;
  }

  async tik(): Promise<void> {
    if (this.#calisiyor) return;
    this.#calisiyor = true;
    try {
      for (let i = 0; i < EN_COK_TIK_TESLIMI; i++) {
        const kayitlar = this.sec.depo.teslimGrubuKirala(this.#saat(), EN_COK_TIK_TESLIMI);
        if (kayitlar.length === 0) break;
        await this.#dene(kayitlar);
      }
    } finally {
      this.#calisiyor = false;
    }
  }

  async #dene(kiralar: OutboxLease[]): Promise<void> {
    const { depo, politika, kayitModu, kanallar, yazici } = this.sec;
    const kanal = kiralar[0]?.channel;
    if (kanal === undefined) return;
    const izinli = (kayit: OutboxLease, alici?: string) => {
      const izin = politika.izin(kayit.channel, kayit.topic);
      if (izin?.revizyon === kayit.policy_revision && kayit.sensitivity !== 'finans'
        && (alici === undefined || izin.aliciHash === alici)) return true;
      this.#iptal(kayit);
      return false;
    };
    let kayitlar = kiralar.filter(kayit => izinli(kayit));
    if (kayitlar.length === 0) return;

    const iptal = new AbortController();
    const once = kayitModu.anlik();
    const dinlemeBirak = kayitModu.degisince(() => iptal.abort());
    let sonuc: GonderimSonucu;
    let hizSiniriKimligi: string | undefined;
    try {
      const hedef = await kanallar[kanal]?.();
      const simdi = this.#saat();
      kayitlar = kayitlar.filter(kayit => izinli(kayit, hedef?.aliciHash) && depo.teslimeHazir(kayit, simdi));
      const ilk = kayitlar[0];
      if (ilk === undefined) return;
      if (iptal.signal.aborted || kayitModu.rev !== once.rev || (kanal === 'mac' && once.acik) || hedef == null) {
        for (const kayit of kayitlar) depo.ertele(kayit, simdi + TIK_MS);
        return;
      }
      if (kanal === 'telegram') {
        hizSiniriKimligi = hedef.hizSiniriKimligi ?? hedef.aliciHash;
        const bekleme = depo.hizSiniriAl(hizSiniriKimligi, this.#saat());
        if (bekleme !== null) {
          for (const kayit of kayitlar) depo.ertele(kayit, bekleme);
          return;
        }
      }
      if (kayitlar.length > 1 && hedef.vade !== undefined) {
        const vade = hedef.vade;
        const satirlar: string[] = [];
        kayitlar = kayitlar.filter(kayit => {
          const satir = vade.satir(kayit, once);
          if ('text' in satir) { satirlar.push(satir.text); return true; }
          if (satir.durum === 'iptal') this.#iptal(kayit);
          else depo.ertele(kayit, simdi + TIK_MS);
          return false;
        });
        if (satirlar.length === 0) return;
        sonuc = await vade.gonder(satirlar.join('\n'), once, iptal.signal);
      } else {
        for (const kayit of kayitlar.slice(1)) depo.ertele(kayit, simdi);
        kayitlar = [ilk];
        sonuc = await hedef.gonder(ilk, once, iptal.signal);
      }
    } catch (hata) {
      if (iptal.signal.aborted && !(hata instanceof TelegramHizSiniriHatasi)) {
        const sonraki = this.#saat() + TIK_MS;
        for (const kayit of kayitlar) depo.ertele(kayit, sonraki);
      } else {
        this.#hataKaydet(kayitlar, hata, hizSiniriKimligi);
      }
      return;
    } finally {
      dinlemeBirak();
    }

    const simdi = this.#saat();
    if (sonuc.durum === 'iptal') for (const kayit of kayitlar) this.#iptal(kayit);
    if (sonuc.durum === 'ertele') for (const kayit of kayitlar) depo.ertele(kayit, simdi + TIK_MS);
    if (sonuc.durum === 'teslim') {
      const ilk = kayitlar[0];
      const teslimEdilen = sonuc.sonrakiImlec === undefined ? depo.grubuTeslimEt(kayitlar, simdi, sonuc.kanalRef) : [];
      if (sonuc.sonrakiImlec !== undefined && ilk !== undefined) depo.teslim(ilk, simdi, sonuc.kanalRef, sonuc.sonrakiImlec);
      for (const outboxId of teslimEdilen) yazici?.yaz({ type: 'notification.sent', ts: simdi, outboxId });
    }
  }

  /** İptal Teslim sekmesinde görünür olsun (kusur 8): sözleşmede ayrı tür yok, `failed` + `durum: iptal`. */
  #iptal(kayit: OutboxLease): void {
    if (this.sec.depo.iptal(kayit)) this.sec.yazici?.yaz({
      type: 'notification.failed', ts: this.#saat(), outboxId: kayit.id, durum: 'iptal', tur: 'iptal',
    });
  }

  #hataKaydet(kayitlar: readonly OutboxLease[], hata: unknown, hizSiniriKimligi: string | undefined): void {
    const simdi = this.#saat();
    const retryAfter = hata instanceof TelegramHizSiniriHatasi ? Math.ceil(hata.retryAfterSn * 1000) : 0;
    const kod = hataKodu(hata);
    const { depo } = this.sec;
    if (hizSiniriKimligi !== undefined && retryAfter > 0) {
      depo.hizSiniriKaydet(hizSiniriKimligi, simdi + retryAfter, simdi);
    }
    const rastgele = this.#rastgele();
    for (const kayit of kayitlar) {
      const taban = TABAN_BACKOFF_MS * 2 ** kayit.attempts;
      const jitter = Math.floor(taban * 0.25 * rastgele);
      const durum = depo.hata(kayit, kod, simdi + Math.max(taban, retryAfter) + jitter);
      if (durum !== null) this.sec.yazici?.yaz({
        type: durum === 'teslim_edilemedi' ? 'notification.failed' : 'notification.retry',
        ts: simdi, outboxId: kayit.id, durum, tur: kod, sayi: kayit.attempts + 1,
      });
    }
  }
}

function hataKodu(hata: unknown): OutboxHatasi {
  if (hata instanceof TelegramHizSiniriHatasi) return 'telegram_429';
  if (hata instanceof DOMException && hata.name === 'TimeoutError') return 'zaman_asimi';
  if (hata instanceof AgHatasi) return 'ag_hatasi';
  if (hata instanceof TelegramApiHatasi) return 'telegram_api';
  return 'kanal_hatasi';
}
