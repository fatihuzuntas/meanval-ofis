// İmzalı telefon istekleri (mobil-uygulama §8): X-Cep-* başlıkları, ±120 sn, 5 dk tekrar penceresi.
import type { IncomingMessage } from 'node:http';
import { HTTP_TEKRAR_PENCERESI_MS, imzaBasliklariniOku, istekDogrula, protokolHatasiMi } from '@ofis/mobil-protokol';
import type { Cihaz, CihazDeposu } from '../cihaz/depo.js';
import type { RoleDb } from '../db.js';
import { RoleHatasi } from './yanit.js';

export type ImzaDenetimi = {
  req: IncomingMessage;
  govde: Uint8Array;
  simdi: number;
  /** Eşleme durumu yoklaması `bekliyor` cihazı da kabul eder. */
  bekliyorKabul?: boolean;
};

type OkunanImza = { cihazId: string; zaman: number; imza: string };

export class ImzaDogrulayici {
  readonly #db: RoleDb;
  readonly #cihazlar: CihazDeposu;

  constructor(db: RoleDb, cihazlar: CihazDeposu) {
    this.#db = db;
    this.#cihazlar = cihazlar;
  }

  /** Başlıkları okur ve cihazı denetler (gövdesiz, kriptosuz); hatada RoleHatasi. */
  #basliklar(req: IncomingMessage, bekliyorKabul: boolean): { okunan: OkunanImza; cihaz: Cihaz } {
    let okunan: OkunanImza;
    try {
      okunan = imzaBasliklariniOku((ad) => {
        const deger = req.headers[ad.toLowerCase()];
        return typeof deger === 'string' ? deger : null;
      });
    } catch {
      throw new RoleHatasi('imza_gecersiz', 'imza başlıkları');
    }
    const cihaz = this.#cihazlar.getir(okunan.cihazId);
    if (cihaz === null) throw new RoleHatasi('cihaz_yok');
    if (cihaz.durum === 'iptal') throw new RoleHatasi('cihaz_iptal');
    if (cihaz.durum === 'bekliyor' && !bekliyorKabul) throw new RoleHatasi('yetkisiz');
    return { okunan, cihaz };
  }

  /** Gövde okunmadan ön eleme: kayıtsız/iptal cihazın isteği gövdesi okunmadan reddedilir. */
  onDenetle(req: IncomingMessage, bekliyorKabul = false): void {
    this.#basliklar(req, bekliyorKabul);
  }

  /** İsteği doğrular ve cihazı döner; hatada RoleHatasi. */
  async dogrula(d: ImzaDenetimi): Promise<Cihaz> {
    const { okunan, cihaz } = this.#basliklar(d.req, d.bekliyorKabul === true);
    try {
      await istekDogrula({
        yontem: d.req.method ?? 'GET',
        yolVeSorgu: d.req.url ?? '/',
        zaman: okunan.zaman,
        govde: d.govde,
        imza: okunan.imza,
        edAcik: cihaz.edPub,
        simdi: d.simdi,
      });
    } catch (h) {
      if (protokolHatasiMi(h, 'zaman_disi')) throw new RoleHatasi('zaman_disi');
      throw new RoleHatasi('imza_gecersiz');
    }
    // Tekrar: aynı imza pencere içinde ikinci kez kabul edilmez.
    const yeni = this.#db.run(
      'INSERT OR IGNORE INTO http_imza (imza, bitis) VALUES (?, ?)',
      okunan.imza, d.simdi + HTTP_TEKRAR_PENCERESI_MS,
    );
    if (yeni.changes === 0) throw new RoleHatasi('tekrar');
    return cihaz;
  }

  bakim(simdi: number): void {
    this.#db.run('DELETE FROM http_imza WHERE bitis <= ?', simdi);
  }
}
