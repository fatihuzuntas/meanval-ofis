import { type CoolifyPaneli, type HijyenRaporu, type OrtamYenileSonucu } from '@ofis/contracts';
import { BOS_HIJYEN, hijyenRaporuOlustur, type HijyenSecenekleri } from '../hijyen/rapor.js';
import { CoolifyPanelleri, type CoolifySecenekleri } from './paneller.js';

const HIJYEN_MS = 10 * 60_000;

export interface OrtamlarSecenekleri extends CoolifySecenekleri {
  hijyen?: HijyenSecenekleri;
}

export function ortamlarServisiKur(sec: OrtamlarSecenekleri): OrtamlarServisi {
  return new OrtamlarServisi(sec);
}

export class OrtamlarServisi {
  readonly #coolify: CoolifyPanelleri;
  readonly #saat: () => number;
  #hijyen = BOS_HIJYEN;
  #sonraki = 0;
  #bekleyen: Promise<void> | undefined;

  constructor(private readonly sec: OrtamlarSecenekleri) {
    this.#coolify = new CoolifyPanelleri(sec);
    this.#saat = sec.saat ?? Date.now;
  }

  coolifyDurumu(kurumId?: string): CoolifyPaneli[] {
    return this.#coolify.durum(kurumId);
  }

  #hijyenDurumu(kurumId?: string): HijyenRaporu {
    const veri = this.sec.etkin();
    const { observedAt } = this.#hijyen;
    return {
      ...this.#hijyen,
      stale: this.#hijyen.stale || (observedAt !== null && this.#saat() - observedAt > 2 * HIJYEN_MS),
      uyarilar: this.#hijyen.uyarilar.filter(u => !u.projeId || (veri?.projeler?.[u.projeId] !== undefined
        && (kurumId === undefined || veri.projeler[u.projeId]?.kurum === kurumId))),
    };
  }

  async #hijyenTik(elle: boolean): Promise<boolean> {
    if (this.#bekleyen) {
      await this.#bekleyen;
      return false;
    }
    if (!elle && this.#saat() < this.#sonraki) return false;
    const veri = this.sec.etkin();
    let guncel = true;
    // Tarama sürerken yapılandırma değiştiyse rapor atılmaz (açılışta boş kalırdı): eski işaretlenir, kısa sürede yenilenir.
    this.#bekleyen = hijyenRaporuOlustur(veri, { ...this.sec.hijyen, saat: this.#saat })
      .then(r => { guncel = this.sec.etkin() === veri; this.#hijyen = guncel ? r : { ...r, stale: true }; })
      .catch(() => { this.#hijyen = { ...this.#hijyen, stale: true }; })
      .finally(() => { this.#sonraki = guncel ? this.#saat() + HIJYEN_MS : 0; this.#bekleyen = undefined; });
    await this.#bekleyen;
    return true;
  }

  async tik(kurumId?: string, elle = false): Promise<boolean> {
    const [coolify, hijyen] = await Promise.all([this.#coolify.tik(kurumId, elle), this.#hijyenTik(elle)]);
    return coolify || hijyen;
  }

  async yenile(kurumId?: string): Promise<OrtamYenileSonucu> {
    await this.tik(kurumId, true);
    return { observedAt: this.#saat(), coolify: this.coolifyDurumu(kurumId), hijyen: this.#hijyenDurumu(kurumId) };
  }
}
