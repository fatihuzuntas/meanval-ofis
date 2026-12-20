// Cihaz kayıtları (mobil-uygulama §11): bekliyor → etkin → iptal. Tek etkin telefon.
import { ayarOkuDb, ayarYazDb, type RoleDb } from '../db.js';

export type CihazDurumu = 'bekliyor' | 'etkin' | 'iptal';
export type PushUcDurumu = 'gecerli' | 'gecersiz_uc' | 'abone_yok';

export type Cihaz = {
  id: string;
  edPub: string;
  xPub: string;
  durum: CihazDurumu;
  eslemeId: string | null;
  olusturuldu: number;
  pushEndpoint: string | null;
  pushDurum: 'gecerli' | 'gecersiz_uc' | null;
  pushPlanBitis: number | null;
};

type CihazSatiri = {
  id: string;
  ed_pub: string;
  x_pub: string;
  durum: CihazDurumu;
  esleme_id: string | null;
  olusturuldu: number;
  push_endpoint: string | null;
  push_durum: 'gecerli' | 'gecersiz_uc' | null;
  push_plan_bitis: number | null;
};

const satirdan = (s: CihazSatiri): Cihaz => ({
  id: s.id,
  edPub: s.ed_pub,
  xPub: s.x_pub,
  durum: s.durum,
  eslemeId: s.esleme_id,
  olusturuldu: s.olusturuldu,
  pushEndpoint: s.push_endpoint,
  pushDurum: s.push_durum,
  pushPlanBitis: s.push_plan_bitis,
});

/** İptal edilen cihazın zarf ve push artıklarını temizleyen kanca (kuyruk + push depoları). */
export type IptalTemizleyici = (cihazId: string) => void;

export class CihazDeposu {
  readonly #db: RoleDb;
  readonly #temizleyiciler: IptalTemizleyici[] = [];

  constructor(db: RoleDb) {
    this.#db = db;
  }

  temizleyiciEkle(t: IptalTemizleyici): void {
    this.#temizleyiciler.push(t);
  }

  getir(id: string): Cihaz | null {
    const s = this.#db.get<CihazSatiri>('SELECT * FROM cihaz WHERE id = ?', id);
    return s === undefined ? null : satirdan(s);
  }

  etkinCihaz(): Cihaz | null {
    const s = this.#db.get<CihazSatiri>("SELECT * FROM cihaz WHERE durum = 'etkin' ORDER BY guncellendi DESC LIMIT 1");
    return s === undefined ? null : satirdan(s);
  }

  bekliyorKaydet(c: { id: string; edPub: string; xPub: string; eslemeId: string }, simdi: number): void {
    this.#db.run(
      `INSERT INTO cihaz (id, ed_pub, x_pub, durum, esleme_id, olusturuldu, guncellendi)
       VALUES (?, ?, ?, 'bekliyor', ?, ?, ?)`,
      c.id, c.edPub, c.xPub, c.eslemeId, simdi, simdi,
    );
  }

  /** Cihazı etkinleştirir; önceki etkin cihazları iptal eder ve iptal edilen kimlikleri döner. */
  etkinlestir(id: string, simdi: number): string[] {
    return this.#db.tx(() => {
      const eskiler = this.#db
        .all<{ id: string }>("SELECT id FROM cihaz WHERE durum = 'etkin' AND id <> ?", id)
        .map((s) => s.id);
      for (const eski of eskiler) this.#iptal(eski, simdi);
      this.#db.run("UPDATE cihaz SET durum = 'etkin', guncellendi = ? WHERE id = ?", simdi, id);
      return eskiler;
    });
  }

  /** Cihazı iptal eder (bekleyen zarf ve push öğeleri silinir). Değişiklik olduysa true. */
  iptalEt(id: string, simdi: number): boolean {
    return this.#db.tx(() => this.#iptal(id, simdi));
  }

  #iptal(id: string, simdi: number): boolean {
    const r = this.#db.run(
      "UPDATE cihaz SET durum = 'iptal', guncellendi = ?, push_endpoint = NULL, push_durum = NULL WHERE id = ? AND durum <> 'iptal'",
      simdi, id,
    );
    for (const t of this.#temizleyiciler) t(id);
    return r.changes > 0;
  }

  /** Tüm cihazları iptal eder; iptal edilenleri döner. */
  tumunuIptal(simdi: number): string[] {
    return this.#db.tx(() => {
      const idler = this.#db.all<{ id: string }>("SELECT id FROM cihaz WHERE durum <> 'iptal'").map((s) => s.id);
      for (const id of idler) this.#iptal(id, simdi);
      return idler;
    });
  }

  pushAboneYaz(id: string, endpoint: string, simdi: number): void {
    this.#db.run(
      "UPDATE cihaz SET push_endpoint = ?, push_durum = 'gecerli', guncellendi = ? WHERE id = ?",
      endpoint, simdi, id,
    );
  }

  pushUcGecersiz(id: string, simdi: number): void {
    this.#db.run("UPDATE cihaz SET push_durum = 'gecersiz_uc', guncellendi = ? WHERE id = ?", simdi, id);
  }

  pushPlanBitisYaz(id: string, bitis: number): void {
    this.#db.run('UPDATE cihaz SET push_plan_bitis = ? WHERE id = ?', bitis, id);
  }

  /** Onaylanmamış eski bekleyen cihaz kayıtlarını siler. */
  bayatBekleyenleriSil(sinir: number): number {
    return this.#db.run("DELETE FROM cihaz WHERE durum = 'bekliyor' AND olusturuldu < ?", sinir).changes;
  }

  /** ROLE_MAC_ANAHTARI değişmişse tüm cihazları iptal eder (mobil-uygulama §11). */
  macAnahtariDenetle(macAnahtari: string | null, simdi: number): string[] {
    if (macAnahtari === null) return [];
    const kayitli = ayarOkuDb(this.#db, 'mac_anahtari');
    let iptaller: string[] = [];
    if (kayitli !== null && kayitli !== macAnahtari) iptaller = this.tumunuIptal(simdi);
    if (kayitli !== macAnahtari) ayarYazDb(this.#db, 'mac_anahtari', macAnahtari);
    return iptaller;
  }
}

export function pushUcDurumu(c: Cihaz | null): PushUcDurumu {
  if (c === null || c.pushEndpoint === null) return 'abone_yok';
  return c.pushDurum === 'gecersiz_uc' ? 'gecersiz_uc' : 'gecerli';
}
