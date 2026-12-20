import type { Db } from '../db.js';
import { PIN_OZETI_DESENI, pinBicimiGecerli, pinDogrula } from './pin.js';

export type GirisSonucu =
  | { tur: 'acildi'; bitis: number }
  | { tur: 'yanlis'; kalan: number }
  | { tur: 'kilitli'; kilitBitis: number }
  | { tur: 'pin_yok' };

export interface OturumDurumu {
  durum: 'acik' | 'kapali' | 'kilitli';
  bitis: number | null;
}

export const OTURUM_BOSTA_MS = 12 * 60 * 60_000;
export const OTURUM_EN_COK_MS = 24 * 60 * 60_000;
export const PIN_EN_COK_YANLIS = 5;
export const PIN_KILIT_MS = 15 * 60_000;

export interface TelegramOturumuSecenekleri {
  db: Pick<Db, 'get' | 'run'>;
  /** Keychain'deki scrypt özeti; yoksa null. */
  pinOzetiOku: () => string | null | Promise<string | null>;
  saat?: () => number;
  /** 5 yanlışta kilit kuruldu (Mac bildirimi, pinKilitBildirimi.ts). */
  kilitlendi?: (kilitBitis: number) => void;
}

interface AcikOturum {
  acilis: number;
  sonEtkinlik: number;
}

export class TelegramOturumu {
  readonly #s: TelegramOturumuSecenekleri;
  readonly #saat: () => number;
  #oturum: AcikOturum | null = null;
  #sira = Promise.resolve();
  #surum = 0;

  constructor(s: TelegramOturumuSecenekleri) {
    this.#s = s;
    this.#saat = s.saat ?? Date.now;
  }

  giris(pin: string): Promise<GirisSonucu> {
    const surum = this.#surum;
    const sonuc = this.#sira.then(() => this.#girisDene(pin, surum));
    this.#sira = sonuc.then(() => undefined, () => undefined);
    return sonuc;
  }

  cikis(): void {
    this.#oturum = null;
    this.#surum++;
  }

  acikMi(dokun = true): boolean {
    const simdi = this.#saat();
    const oturum = this.#etkinOturum(simdi);
    if (oturum === null) return false;
    if (dokun !== false) oturum.sonEtkinlik = simdi;
    return true;
  }

  durum(): OturumDurumu {
    const simdi = this.#saat();
    const { kilitBitis } = this.#sayacOku();
    if (kilitBitis > simdi) return { durum: 'kilitli', bitis: kilitBitis };
    const oturum = this.#etkinOturum(simdi);
    return oturum === null ? { durum: 'kapali', bitis: null } : {
      durum: 'acik',
      bitis: Math.min(oturum.acilis + OTURUM_EN_COK_MS, oturum.sonEtkinlik + OTURUM_BOSTA_MS),
    };
  }

  sifirla(): void {
    this.cikis();
    this.#sayacYaz(0, 0);
  }

  #etkinOturum(simdi: number): AcikOturum | null {
    const oturum = this.#oturum;
    if (oturum !== null && (simdi - oturum.acilis >= OTURUM_EN_COK_MS || simdi - oturum.sonEtkinlik >= OTURUM_BOSTA_MS)) {
      this.#oturum = null;
    }
    return this.#oturum;
  }

  async #girisDene(pin: string, surum: number): Promise<GirisSonucu> {
    const simdi = this.#saat();
    const { yanlis, kilitBitis } = this.#sayacOku();
    if (kilitBitis > simdi) return { tur: 'kilitli', kilitBitis };
    if (surum !== this.#surum) return { tur: 'pin_yok' };
    const deneme = kilitBitis === 0 ? yanlis : 0;
    // Kesilen bir giriş son denemeyi ayrılmış bırakabilir.
    if (deneme >= PIN_EN_COK_YANLIS) return this.#kilitle(simdi);

    let ozet: string | undefined;
    try {
      ozet = (await this.#s.pinOzetiOku())?.trim();
    } catch {
      return { tur: 'pin_yok' };
    }
    // Çıkış veya PIN değişikliği bekleyen girişleri geçersiz kılar.
    if (surum !== this.#surum || ozet === undefined || !PIN_OZETI_DESENI.test(ozet)) return { tur: 'pin_yok' };

    const yeniDeneme = deneme + 1;
    this.#sayacYaz(yeniDeneme, 0);
    if (pinBicimiGecerli(pin) && pinDogrula(pin, ozet)) {
      this.#sayacYaz(0, 0);
      this.#oturum = { acilis: simdi, sonEtkinlik: simdi };
      return { tur: 'acildi', bitis: simdi + OTURUM_EN_COK_MS };
    }
    if (yeniDeneme >= PIN_EN_COK_YANLIS) return this.#kilitle(simdi);
    return { tur: 'yanlis', kalan: PIN_EN_COK_YANLIS - yeniDeneme };
  }

  #kilitle(simdi: number): GirisSonucu {
    const kilitBitis = simdi + PIN_KILIT_MS;
    this.#oturum = null;
    this.#sayacYaz(0, kilitBitis);
    try {
      this.#s.kilitlendi?.(kilitBitis);
    } catch {
      // bildirim hatası kilidi bozmaz
    }
    return { tur: 'kilitli', kilitBitis };
  }

  #sayacOku(): { yanlis: number; kilitBitis: number } {
    const satir = this.#s.db.get<{ observed_at: number; yanlis: number | null }>(`
      SELECT observed_at, json_extract(data_json, '$.yanlis') AS yanlis
      FROM env_snapshot WHERE kind = 'telegram_pin' AND target = 'sayac'
    `);
    return { yanlis: satir?.yanlis ?? 0, kilitBitis: satir?.observed_at ?? 0 };
  }

  #sayacYaz(yanlis: number, kilitBitis: number): void {
    this.#s.db.run(`
      INSERT INTO env_snapshot (kind, target, observed_at, data_json) VALUES ('telegram_pin', 'sayac', ?, ?)
      ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json
    `, kilitBitis, JSON.stringify({ yanlis }));
  }
}
