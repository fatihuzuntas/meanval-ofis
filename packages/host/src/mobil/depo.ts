// Mobil köprü tabloları (göç 012-013, mobil-uygulama §15): tek yazar, çok satırlı değişiklik tx içinde.
// mobil_giden yalnız şifreli zarf; mobil_gelen.sonuc_json hassas veri taşımaz, zarf_json yalnız şifreli zarf
// (yeniden yürütülebilir işlem bitene kadar).
import { MAC_KIMLIGI, type TekrarDeposu } from '@ofis/mobil-protokol';
import { z } from 'zod';
import type { Db } from '../db.js';
import type { NobetKaydi } from './coolifyNobeti.js';

export type CihazDurumu = 'etkin' | 'iptal';
export interface CihazSatiri {
  id: string;
  edPub: string;
  xPub: string;
  durum: CihazDurumu;
  eslendi: number | null;
  iptal: number | null;
  push: { endpoint: string; p256dh: string; auth: string } | null;
}

export type GelenDurumu = 'isleniyor' | 'tamam' | 'ret' | 'belirsiz';
export interface GelenSatiri {
  islemId: string;
  cihazId: string;
  tur: string;
  durum: GelenDurumu;
  gorevId: string | null;
  sonucJson: string | null;
}

export interface GidenSatiri {
  id: string;
  sira: number;
  zarfJson: string;
}

export interface IsSatiri {
  gorevId: string;
  islemId: string;
  sonAsama: string;
  bittiBildirildi: boolean;
}

type HamCihaz = {
  id: string; ed_pub: string; x_pub: string; durum: CihazDurumu; eslendi_at: number | null; iptal_at: number | null;
  push_endpoint: string | null; push_p256dh: string | null; push_auth: string | null;
};

function cihazCevir(s: HamCihaz | undefined): CihazSatiri | null {
  if (s === undefined) return null;
  const push = s.push_endpoint !== null && s.push_p256dh !== null && s.push_auth !== null
    ? { endpoint: s.push_endpoint, p256dh: s.push_p256dh, auth: s.push_auth } : null;
  return { id: s.id, edPub: s.ed_pub, xPub: s.x_pub, durum: s.durum, eslendi: s.eslendi_at, iptal: s.iptal_at, push };
}

const CIHAZ = 'SELECT * FROM mobil_cihaz';
const GELEN = `SELECT islem_id AS islemId, cihaz_id AS cihazId, tur, durum, gorev_id AS gorevId,
  sonuc_json AS sonucJson FROM mobil_gelen`;
const IS = `SELECT gorev_id AS gorevId, islem_id AS islemId, son_asama AS sonAsama,
  bitti_bildirildi AS bitti FROM mobil_is`;

// Coolify nöbetinin duyurulmuş kesintileri: birim anahtarı -> son başarılı kesinti push'u.
const NobetSemasi = z.record(z.string(), z.int().nonnegative());

function isCevir(s: { gorevId: string; islemId: string; sonAsama: string; bitti: number } | undefined): IsSatiri | null {
  return s === undefined ? null : { gorevId: s.gorevId, islemId: s.islemId, sonAsama: s.sonAsama, bittiBildirildi: s.bitti === 1 };
}

export class MobilDepo {
  readonly #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }

  get db(): Db {
    return this.#db;
  }

  // ---- cihaz ----
  cihaz(id: string): CihazSatiri | null {
    return cihazCevir(this.#db.get<HamCihaz>(`${CIHAZ} WHERE id = ?`, id));
  }

  /** Tek etkin cihaz (tek telefon kuralı). */
  etkinCihaz(): CihazSatiri | null {
    return cihazCevir(this.#db.get<HamCihaz>(`${CIHAZ} WHERE durum = 'etkin' ORDER BY eslendi_at DESC LIMIT 1`));
  }

  /** Masaüstü kartı: etkin yoksa son iptal edilen. */
  sonCihaz(): CihazSatiri | null {
    return this.etkinCihaz() ?? cihazCevir(this.#db.get<HamCihaz>(`${CIHAZ} ORDER BY COALESCE(iptal_at, eslendi_at, 0) DESC LIMIT 1`));
  }

  iptalCihazlar(): string[] {
    return this.#db.all<{ id: string }>("SELECT id FROM mobil_cihaz WHERE durum = 'iptal'").map((s) => s.id);
  }

  /** Yeni cihaz etkin olur; önceki etkinler iptal edilir. İptal edilenlerin kimlikleri döner. */
  cihazEtkinlestir(c: { id: string; edPub: string; xPub: string }, simdi: number): string[] {
    return this.#db.tx(() => {
      const eskiler = this.#db.all<{ id: string }>("SELECT id FROM mobil_cihaz WHERE durum = 'etkin' AND id <> ?", c.id)
        .map((s) => s.id);
      this.#db.run("UPDATE mobil_cihaz SET durum = 'iptal', iptal_at = ? WHERE durum = 'etkin' AND id <> ?", simdi, c.id);
      this.#db.run(`INSERT INTO mobil_cihaz(id, ed_pub, x_pub, durum, eslendi_at) VALUES (?, ?, ?, 'etkin', ?)
        ON CONFLICT(id) DO UPDATE SET ed_pub = excluded.ed_pub, x_pub = excluded.x_pub, durum = 'etkin',
          eslendi_at = excluded.eslendi_at, iptal_at = NULL`, c.id, c.edPub, c.xPub, simdi);
      // Eski cihaza giden bekleyen zarflar artık kimseye ait değil.
      this.#db.run('DELETE FROM mobil_giden');
      return eskiler;
    });
  }

  /** Cihazı iptal eder (kimlik yoksa etkin olanı); iptal edilen kimlik ya da null. */
  cihazIptal(simdi: number, id?: string): string | null {
    return this.#db.tx(() => {
      const hedef = id === undefined ? this.etkinCihaz() : this.cihaz(id);
      if (hedef === null || hedef.durum === 'iptal') return null;
      this.#db.run("UPDATE mobil_cihaz SET durum = 'iptal', iptal_at = ? WHERE id = ?", simdi, hedef.id);
      this.#db.run('DELETE FROM mobil_giden');
      return hedef.id;
    });
  }

  pushYaz(id: string, p: { endpoint: string; p256dh: string; auth: string }): boolean {
    return this.#db.run(`UPDATE mobil_cihaz SET push_endpoint = ?, push_p256dh = ?, push_auth = ?
      WHERE id = ? AND durum = 'etkin'`, p.endpoint, p.p256dh, p.auth, id).changes === 1;
  }

  pushSil(id: string): void {
    this.#db.run('UPDATE mobil_cihaz SET push_endpoint = NULL, push_p256dh = NULL, push_auth = NULL WHERE id = ?', id);
  }

  /** Eski tekrar kayıtları ve 30 günden eski bitmiş işlem kayıtları. */
  budama(simdi: number): void {
    this.tekrar.temizle(simdi);
    this.#db.run("DELETE FROM mobil_gelen WHERE durum <> 'isleniyor' AND guncellendi_at < ?", simdi - 30 * 86_400_000);
    // Telefon terminal ekranını 2 sn'de bir ister; bu kayıtlar yalnız tekrar koruması için, 1 saat yeter.
    this.#db.run("DELETE FROM mobil_gelen WHERE tur = 'terminal.ekran.iste' AND durum <> 'isleniyor' AND guncellendi_at < ?", simdi - 3_600_000);
  }

  // ---- giden ----
  /** Gönderenin sonraki sıra numarası (kalıcı, tek artış). */
  siraAl(gonderen: string = MAC_KIMLIGI): number {
    return this.#db.tx(() => {
      this.#db.run(`INSERT INTO mobil_sira(gonderen, deger) VALUES (?, 1)
        ON CONFLICT(gonderen) DO UPDATE SET deger = deger + 1`, gonderen);
      return this.#db.get<{ deger: number }>('SELECT deger FROM mobil_sira WHERE gonderen = ?', gonderen)?.deger ?? 1;
    });
  }

  gidenEkle(s: GidenSatiri, simdi: number, eskiIdler: readonly string[] = []): void {
    this.#db.tx(() => {
      for (const id of eskiIdler) this.#db.run('DELETE FROM mobil_giden WHERE id = ?', id);
      this.#db.run('INSERT INTO mobil_giden(id, sira, zarf_json, canli, olusturuldu) VALUES (?, ?, ?, 0, ?)',
        s.id, s.sira, s.zarfJson, simdi);
    });
  }

  gidenSil(id: string): boolean {
    return this.#db.run('DELETE FROM mobil_giden WHERE id = ?', id).changes === 1;
  }

  gidenVarMi(id: string): boolean {
    return this.#db.get('SELECT 1 AS v FROM mobil_giden WHERE id = ?', id) !== undefined;
  }

  gidenListe(): GidenSatiri[] {
    return this.#db.all<GidenSatiri>('SELECT id, sira, zarf_json AS zarfJson FROM mobil_giden ORDER BY sira');
  }

  gidenSayisi(): number {
    return this.#db.get<{ n: number }>('SELECT COUNT(*) AS n FROM mobil_giden')?.n ?? 0;
  }

  // ---- tekrar koruması ----
  readonly tekrar: TekrarDeposu & { kaydet(id: string, gonderen: string, sira: number, saklaBitis: number): void } = {
    gorulduMu: (id) => this.#db.get('SELECT 1 AS v FROM mobil_gorulen WHERE zarf_id = ?', id) !== undefined,
    siraVarMi: (gonderen, sira) =>
      this.#db.get<{ zarf_id: string }>('SELECT zarf_id FROM mobil_gorulen WHERE gonderen = ? AND sira = ?', gonderen, sira)
        ?.zarf_id ?? null,
    kaydet: (id, gonderen, sira, saklaBitis) => {
      this.#db.run(`INSERT INTO mobil_gorulen(zarf_id, gonderen, sira, bitis) VALUES (?, ?, ?, ?)
        ON CONFLICT DO NOTHING`, id, gonderen, sira, saklaBitis);
    },
    temizle: (simdi) => {
      this.#db.run('DELETE FROM mobil_gorulen WHERE bitis < ?', simdi);
    },
  };

  // ---- gelen ----
  gelen(islemId: string): GelenSatiri | null {
    return this.#db.get<GelenSatiri>(`${GELEN} WHERE islem_id = ?`, islemId) ?? null;
  }

  /** Zarfı görüldü yazar ve işlemi `isleniyor` açar (tek tx; GM çağrısından ÖNCE). */
  gelenBaslat(g: { islemId: string; cihazId: string; tur: string; zarf: { id: string; sira: number; saklaBitis: number };
    zarfJson?: string | null }, simdi: number): boolean {
    return this.#db.tx(() => {
      this.tekrar.kaydet(g.zarf.id, g.cihazId, g.zarf.sira, g.zarf.saklaBitis);
      return this.#db.run(`INSERT INTO mobil_gelen(islem_id, cihaz_id, tur, durum, alindi_at, guncellendi_at, zarf_json)
        VALUES (?, ?, ?, 'isleniyor', ?, ?, ?) ON CONFLICT(islem_id) DO NOTHING`,
      g.islemId, g.cihazId, g.tur, simdi, simdi, g.zarfJson ?? null).changes === 1;
    });
  }

  /** İşlem yetki denetimini (PIN oturumu) geçti; yeniden yürütmede yeniden sorulmaz. */
  gelenYetkili(islemId: string): void {
    this.#db.run("UPDATE mobil_gelen SET yetkili = 1 WHERE islem_id = ? AND durum = 'isleniyor'", islemId);
  }

  /** Yalnız zarfı görüldü yazar (aynı islemId daha önce işlenmiş). */
  goruldu(zarf: { id: string; gonderen: string; sira: number; saklaBitis: number }): void {
    this.tekrar.kaydet(zarf.id, zarf.gonderen, zarf.sira, zarf.saklaBitis);
  }

  gelenBitir(islemId: string, durum: Exclude<GelenDurumu, 'isleniyor'>, sonucJson: string, gorevId: string | null,
    simdi: number): void {
    this.#db.run(`UPDATE mobil_gelen SET durum = ?, sonuc_json = ?, gorev_id = COALESCE(?, gorev_id), guncellendi_at = ?,
      zarf_json = NULL WHERE islem_id = ?`, durum, sonucJson, gorevId, simdi, islemId);
  }

  /** Doğrudan kesin sonuçlu kayıt (ör. iptal edilmiş, hiç başlamamış iş). */
  gelenSonucla(g: { islemId: string; cihazId: string; tur: string }, durum: 'tamam' | 'ret', sonucJson: string,
    simdi: number): boolean {
    return this.#db.run(`INSERT INTO mobil_gelen(islem_id, cihaz_id, tur, durum, sonuc_json, alindi_at, guncellendi_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(islem_id) DO NOTHING`,
    g.islemId, g.cihazId, g.tur, durum, sonucJson, simdi, simdi).changes === 1;
  }

  /**
   * Açılış: `isleniyor` kalan satırlar. İçeriği kalıcı ve türü yeniden yürütülebilir olanlar `kurtarilacak`
   * döner (durum değişmez); diğerleri `belirsiz` olur (yeniden yürütülmez).
   */
  yarimKalanlar(simdi: number, kurtarilabilir: (tur: string) => boolean): {
    belirsiz: GelenSatiri[]; kurtarilacak: { islemId: string; zarfJson: string; alindi: number; yetkili: boolean }[];
  } {
    return this.#db.tx(() => {
      const satirlar = this.#db.all<GelenSatiri & { zarfJson: string | null; alindi: number; yetkili: number }>(
        `SELECT islem_id AS islemId, cihaz_id AS cihazId, tur, durum, gorev_id AS gorevId, sonuc_json AS sonucJson,
          zarf_json AS zarfJson, alindi_at AS alindi, yetkili FROM mobil_gelen WHERE durum = 'isleniyor'`);
      const belirsiz: GelenSatiri[] = [];
      const kurtarilacak: { islemId: string; zarfJson: string; alindi: number; yetkili: boolean }[] = [];
      for (const s of satirlar) {
        if (s.zarfJson !== null && kurtarilabilir(s.tur)) {
          kurtarilacak.push({ islemId: s.islemId, zarfJson: s.zarfJson, alindi: s.alindi, yetkili: s.yetkili === 1 });
          continue;
        }
        this.#db.run(`UPDATE mobil_gelen SET durum = 'belirsiz', sonuc_json = ?, guncellendi_at = ?, zarf_json = NULL
          WHERE islem_id = ?`, JSON.stringify({ durum: 'belirsiz', kod: 'belirsiz' }), simdi, s.islemId);
        belirsiz.push({
          islemId: s.islemId, cihazId: s.cihazId, tur: s.tur, durum: 'belirsiz', gorevId: s.gorevId, sonucJson: s.sonucJson,
        });
      }
      return { belirsiz, kurtarilacak };
    });
  }

  // ---- mobil iş ----
  isEkle(gorevId: string, islemId: string, asama: string): void {
    this.#db.run(`INSERT INTO mobil_is(gorev_id, islem_id, son_asama) VALUES (?, ?, ?)
      ON CONFLICT(gorev_id) DO NOTHING`, gorevId, islemId, asama);
  }

  is(gorevId: string): IsSatiri | null {
    return isCevir(this.#db.get(`${IS} WHERE gorev_id = ?`, gorevId));
  }

  isAsamaYaz(gorevId: string, asama: string): void {
    this.#db.run('UPDATE mobil_is SET son_asama = ? WHERE gorev_id = ?', asama, gorevId);
  }

  /** Bitmiş işe yanıt verildi: iş yeniden açık sayılır, bitişi tekrar bildirilir. */
  isYenidenAc(gorevId: string, asama: string): void {
    this.#db.run('UPDATE mobil_is SET son_asama = ?, bitti_bildirildi = 0 WHERE gorev_id = ?', asama, gorevId);
  }

  isBittiIsaretle(gorevId: string): boolean {
    return this.#db.run('UPDATE mobil_is SET bitti_bildirildi = 1 WHERE gorev_id = ? AND bitti_bildirildi = 0', gorevId)
      .changes === 1;
  }

  /** Bitişi bildirilmemiş işler. */
  acikIsler(): IsSatiri[] {
    return this.#db.all<{ gorevId: string; islemId: string; sonAsama: string; bitti: number }>(
      `${IS} WHERE bitti_bildirildi = 0 ORDER BY rowid`).flatMap((s) => isCevir(s) ?? []);
  }

  /** Projenin son mobil işi (proje.liste `sonIs`). */
  sonIsler(): { gorevId: string; projeId: string | null; asama: string; zaman: number }[] {
    return this.#db.all(`SELECT m.gorev_id AS gorevId, (SELECT s.project_id FROM step s WHERE s.task_id = m.gorev_id
        ORDER BY s.idx LIMIT 1) AS projeId, m.son_asama AS asama, t.created_at AS zaman
      FROM mobil_is m JOIN task t ON t.id = m.gorev_id ORDER BY t.created_at DESC LIMIT 300`);
  }

  // ---- Coolify nöbeti ----
  /** Nöbet kaydı `env_snapshot`ta ('mobil-nobet', 'coolify'); eksik ya da bozuk kayıt boş açılır. */
  nobetKaydi(saat: () => number): NobetKaydi {
    return {
      oku: () => {
        const s = this.#db.get<{ data_json: string }>(
          "SELECT data_json FROM env_snapshot WHERE kind = 'mobil-nobet' AND target = 'coolify'");
        if (s === undefined) return {};
        try {
          const v = NobetSemasi.safeParse(JSON.parse(s.data_json));
          return v.success ? v.data : {};
        } catch {
          return {};
        }
      },
      yaz: (duyurulan) => {
        this.#db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('mobil-nobet', 'coolify', ?, ?)
          ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
        saat(), JSON.stringify(duyurulan));
      },
    };
  }

  // ---- erteleme sayacı ----
  erteleSayisi(fireId: string, cihazId: string): number {
    return this.#db.get<{ sayi: number }>('SELECT sayi FROM mobil_ertele WHERE fire_id = ? AND cihaz_id = ?', fireId, cihazId)
      ?.sayi ?? 0;
  }

  erteleArtir(fireId: string, cihazId: string): void {
    this.#db.run(`INSERT INTO mobil_ertele(fire_id, cihaz_id, sayi) VALUES (?, ?, 1)
      ON CONFLICT(fire_id) DO UPDATE SET sayi = CASE WHEN cihaz_id = excluded.cihaz_id THEN sayi + 1 ELSE 1 END,
        cihaz_id = excluded.cihaz_id`, fireId, cihazId);
  }
}
