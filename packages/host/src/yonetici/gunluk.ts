// İçeriksiz yönetici günlüğü: istekId, sha256(komut) ilk 12 hex, sonuç, süre.
// Komut metni (ilk sözcüğü dahil: `VAR=sır` ya da tek sözcüklü sır olabilir), argümanlar ve çıktı asla yazılmaz.
import { createHash } from 'node:crypto';

export const GUNLUK_EN_COK = 500;

export type YoneticiGunlukSonucu = 'tamam' | 'hata' | 'reddedildi' | 'suresi_doldu' | 'iptal' | 'red';

export interface YoneticiGunlukKaydi {
  readonly zaman: string;
  readonly istekId: string;
  readonly komutOzeti: string;
  readonly sonuc: YoneticiGunlukSonucu;
  readonly sureMs: number;
}

export interface YoneticiGunlukGirdisi {
  istekId: string;
  komut: string;
  sonuc: YoneticiGunlukSonucu;
  sureMs: number;
}

export interface YoneticiGunlukSecenekleri {
  saat?: () => number;
  log?: (satir: string) => void;
  enCok?: number;
}

/** Komut metninin SHA-256 özetinin ilk 12 hex karakteri. */
export function komutOzeti(komut: string): string {
  return createHash('sha256').update(komut, 'utf8').digest('hex').slice(0, 12);
}

export class YoneticiGunlugu {
  readonly #saat: () => number;
  readonly #log: ((satir: string) => void) | undefined;
  readonly #enCok: number;
  readonly #kayitlar: YoneticiGunlukKaydi[] = [];

  constructor(sec: YoneticiGunlukSecenekleri = {}) {
    this.#saat = sec.saat ?? Date.now;
    this.#log = sec.log;
    this.#enCok = Math.max(1, sec.enCok ?? GUNLUK_EN_COK);
  }

  yaz(g: YoneticiGunlukGirdisi): YoneticiGunlukKaydi {
    const kayit: YoneticiGunlukKaydi = {
      zaman: new Date(this.#saat()).toISOString(),
      istekId: g.istekId,
      komutOzeti: komutOzeti(g.komut),
      sonuc: g.sonuc,
      sureMs: Math.max(0, Math.trunc(g.sureMs)),
    };
    this.#kayitlar.push(kayit);
    if (this.#kayitlar.length > this.#enCok) {
      this.#kayitlar.splice(0, this.#kayitlar.length - this.#enCok);
    }
    this.#log?.(
      `yonetici istek=${kayit.istekId} ozet=${kayit.komutOzeti} sonuc=${kayit.sonuc} sureMs=${kayit.sureMs}`,
    );
    return kayit;
  }

  kayitlar(): readonly YoneticiGunlukKaydi[] {
    return [...this.#kayitlar];
  }
}
