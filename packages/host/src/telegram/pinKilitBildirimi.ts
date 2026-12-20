// PIN kilidinin Mac bildirimi (TY-4): 5 yanlış PIN'de 15 dk kilit olunca masaüstüne nötr uyarı gider.
// Yük kapalı kümedir (`pin_kilidi`, ad ve eylem yok): kurum/kişi adı taşımaz. Kilit kalıcı sayaçtan
// okunur; aynı kilit için bir kez iletilir (kalıcı iz, yeniden başlatmada yinelenmez). Main bağlı
// değilse ya da kayıt modundaysa (Mac kanalı itmez, §28.4) kilit süresince her tikte yeniden denenir.
import type { MacBildirimYuku, MacTeslimDurumu } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { OturumDurumu } from './oturum.js';

export interface PinKilitBildirimiKurulumu {
  db: Pick<Db, 'get' | 'run'>;
  durum: () => OturumDurumu;
  mac: { gonder(yuk: MacBildirimYuku, gecerlilikBitisMs: number): MacTeslimDurumu };
  log: (s: string) => void;
}

export class PinKilitBildirimi {
  readonly #k: PinKilitBildirimiKurulumu;

  constructor(k: PinKilitBildirimiKurulumu) {
    this.#k = k;
  }

  /** Kilit anında ve her bildirim tikinde çağrılır; kilit yoksa null. */
  denetle(): MacTeslimDurumu | null {
    try {
      const d = this.#k.durum();
      if (d.durum !== 'kilitli' || d.bitis === null) return null;
      if (this.#iletilen() === d.bitis) return 'iletildi';
      const sonuc = this.#k.mac.gonder({ outboxId: `pin-kilidi:${d.bitis}`, tur: 'pin_kilidi', eylemler: [] }, d.bitis);
      if (sonuc === 'iletildi') this.#isaretle(d.bitis);
      return sonuc;
    } catch {
      this.#k.log('PIN kilidi Mac bildirimi denetlenemedi');
      return null;
    }
  }

  #iletilen(): number | null {
    return this.#k.db.get<{ observed_at: number }>(
      "SELECT observed_at FROM env_snapshot WHERE kind = 'telegram_pin' AND target = 'mac_bildirim'",
    )?.observed_at ?? null;
  }

  #isaretle(kilitBitis: number): void {
    this.#k.db.run(`INSERT INTO env_snapshot (kind, target, observed_at, data_json) VALUES ('telegram_pin', 'mac_bildirim', ?, '{}')
      ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at`, kilitBitis);
  }
}
