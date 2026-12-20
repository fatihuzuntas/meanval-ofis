// `terminal_oturumu` satırlarının tek erişim noktası (göç 026). SQL yalnız burada.
// Prompt, başlık, terminal baytı veya SDK özeti hiçbir zaman DB'ye yazılmaz.
import type { Db, SqlGirdi } from '../db.js';

export type TerminalHedefTuru = 'proje' | 'kisisel';
export type TerminalHassasiyet = 'is' | 'ozel';
export type TerminalOturumDurumu = 'canli' | 'bitti' | 'kesildi';
/**
 * Host kapanışında (`hepsiniKapat`) kesilen ve telefona henüz bildirilmemiş satırın `cikis_kodu` işareti. Kesildi
 * satırın çıkış kodu başka yerde okunmaz; açılışta sayılıp NULL'a çekilir (acilistaKesilenleriIsaretle).
 */
export const HOST_KAPANISI_KODU = -1;

export interface TerminalOturumu {
  termId: string;
  sessionId: string;
  hedefTur: TerminalHedefTuru;
  hedefId: string;
  hesapId: string;
  hassasiyet: TerminalHassasiyet;
  durum: TerminalOturumDurumu;
  baslangic: number;
  sonEtkinlik: number;
  bitis: number | null;
  cikisKodu: number | null;
}

export interface YeniTerminalOturumu {
  termId: string;
  sessionId: string;
  hedefTur: TerminalHedefTuru;
  hedefId: string;
  hesapId: string;
  hassasiyet: TerminalHassasiyet;
  durum?: TerminalOturumDurumu | undefined;
  baslangic: number;
  sonEtkinlik?: number | undefined;
  bitis?: number | null | undefined;
  cikisKodu?: number | null | undefined;
}

export interface TerminalListeFiltresi {
  hedefTur?: TerminalHedefTuru | undefined;
  hedefId?: string | undefined;
  hesapId?: string | undefined;
  sinir?: number | undefined;
}

interface TerminalOturumuSatiri {
  term_id: string;
  session_id: string;
  hedef_tur: TerminalHedefTuru;
  hedef_id: string;
  hesap_id: string;
  hassasiyet: TerminalHassasiyet;
  durum: TerminalOturumDurumu;
  baslangic: number;
  son_etkinlik: number;
  bitis: number | null;
  cikis_kodu: number | null;
}

const SUTUNLAR =
  'term_id, session_id, hedef_tur, hedef_id, hesap_id, hassasiyet, durum, baslangic, son_etkinlik, bitis, cikis_kodu';

const satirdanKayda = (s: TerminalOturumuSatiri): TerminalOturumu => ({
  termId: s.term_id,
  sessionId: s.session_id,
  hedefTur: s.hedef_tur,
  hedefId: s.hedef_id,
  hesapId: s.hesap_id,
  hassasiyet: s.hassasiyet,
  durum: s.durum,
  baslangic: s.baslangic,
  sonEtkinlik: s.son_etkinlik,
  bitis: s.bitis,
  cikisKodu: s.cikis_kodu,
});

export class TerminalDepo {
  constructor(private readonly db: Db) {}

  ekle(g: YeniTerminalOturumu): TerminalOturumu {
    const durum: TerminalOturumDurumu = g.durum ?? 'canli';
    const sonEtkinlik = g.sonEtkinlik ?? g.baslangic;
    const bitis = g.bitis ?? null;
    const cikisKodu = g.cikisKodu ?? null;
    this.db.run(
      `INSERT INTO terminal_oturumu(${SUTUNLAR}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      g.termId, g.sessionId, g.hedefTur, g.hedefId, g.hesapId, g.hassasiyet,
      durum, g.baslangic, sonEtkinlik, bitis, cikisKodu,
    );
    return {
      termId: g.termId,
      sessionId: g.sessionId,
      hedefTur: g.hedefTur,
      hedefId: g.hedefId,
      hesapId: g.hesapId,
      hassasiyet: g.hassasiyet,
      durum,
      baslangic: g.baslangic,
      sonEtkinlik,
      bitis,
      cikisKodu,
    };
  }

  /**
   * Oturum durumunu günceller. `canli` geçişinde bitiş ve çıkış kodu sıfırlanır;
   * bitiş zamanı verilmezse sonlanma anı olarak şimdiki zaman yazılır.
   */
  durumGuncelle(
    termId: string,
    durum: TerminalOturumDurumu,
    cikisKodu?: number | null,
    bitis?: number | null,
  ): boolean {
    if (durum === 'canli') {
      return this.db.run(
        "UPDATE terminal_oturumu SET durum = 'canli', bitis = NULL, cikis_kodu = NULL WHERE term_id = ?",
        termId,
      ).changes === 1;
    }
    const bitisZamani = bitis === undefined ? Date.now() : bitis;
    const kod = cikisKodu === undefined ? null : cikisKodu;
    return this.db.run(
      'UPDATE terminal_oturumu SET durum = ?, bitis = ?, cikis_kodu = ? WHERE term_id = ?',
      durum, bitisZamani, kod, termId,
    ).changes === 1;
  }

  /**
   * Oturum içi /clear ya da /resume sonrası terminalin yeni session_id'si. Kimlik başka bir terminal satırına
   * aitse (durumu ne olursa olsun) hiçbir satır değişmez ve false döner: kanca olayı başka satırı silemez.
   */
  sessionGuncelle(termId: string, sessionId: string): boolean {
    return this.db.tx(() => {
      const diger = this.sessiondanGetir(sessionId);
      if (diger !== undefined && diger.termId !== termId) return false;
      return this.db.run('UPDATE terminal_oturumu SET session_id = ? WHERE term_id = ?', sessionId, termId).changes === 1;
    });
  }

  /** Son etkinlik zamanını ileri taşır (geriye çekmez). */
  etkinlik(termId: string, ts: number): boolean {
    return this.db.run(
      'UPDATE terminal_oturumu SET son_etkinlik = MAX(son_etkinlik, ?) WHERE term_id = ?',
      ts, termId,
    ).changes === 1;
  }

  getir(termId: string): TerminalOturumu | undefined {
    const satir = this.db.get<TerminalOturumuSatiri>(
      `SELECT ${SUTUNLAR} FROM terminal_oturumu WHERE term_id = ?`,
      termId,
    );
    return satir === undefined ? undefined : satirdanKayda(satir);
  }

  sessiondanGetir(sessionId: string): TerminalOturumu | undefined {
    const satir = this.db.get<TerminalOturumuSatiri>(
      `SELECT ${SUTUNLAR} FROM terminal_oturumu WHERE session_id = ?`,
      sessionId,
    );
    return satir === undefined ? undefined : satirdanKayda(satir);
  }

  liste(filtre: TerminalListeFiltresi = {}): TerminalOturumu[] {
    const kosullar: string[] = [];
    const degerler: SqlGirdi[] = [];
    if (filtre.hedefTur !== undefined) {
      kosullar.push('hedef_tur = ?');
      degerler.push(filtre.hedefTur);
    }
    if (filtre.hedefId !== undefined) {
      kosullar.push('hedef_id = ?');
      degerler.push(filtre.hedefId);
    }
    if (filtre.hesapId !== undefined) {
      kosullar.push('hesap_id = ?');
      degerler.push(filtre.hesapId);
    }
    const where = kosullar.length > 0 ? ` WHERE ${kosullar.join(' AND ')}` : '';
    const limit = filtre.sinir === undefined ? -1 : Math.max(0, Math.trunc(filtre.sinir));
    return this.db
      .all<TerminalOturumuSatiri>(
        `SELECT ${SUTUNLAR} FROM terminal_oturumu${where} ORDER BY son_etkinlik DESC, rowid DESC LIMIT ?`,
        ...degerler,
        limit,
      )
      .map(satirdanKayda);
  }

  /**
   * Host açılışında yarım kalmış (`canli`, çökme) oturumları `kesildi` yapar; düzgün host kapanışında kesilip
   * bildirilmemiş satırların işaretini (HOST_KAPANISI_KODU) temizler. İkisinin toplamı döner (kesilme push'u).
   */
  acilistaKesilenleriIsaretle(ts: number): number {
    const coken = this.db.run(
      "UPDATE terminal_oturumu SET durum = 'kesildi', bitis = ? WHERE durum = 'canli'",
      ts,
    ).changes;
    const kapanan = this.db.run(
      "UPDATE terminal_oturumu SET cikis_kodu = NULL WHERE durum = 'kesildi' AND cikis_kodu = ?",
      HOST_KAPANISI_KODU,
    ).changes;
    return coken + kapanan;
  }
}
