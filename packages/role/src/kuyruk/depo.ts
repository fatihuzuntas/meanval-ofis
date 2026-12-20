// Şifreli zarf kuyruğu (mobil-uygulama §7): kalıcı yaz → alindi; teslim gelince sil; birleştirme;
// süresi dolan teslim edilmemiş zarflar silinip gönderene bildirilir. Teslim sırası `no` (geliş sırası).
import { TEKRAR_SAKLAMA_EK_MS, type Zarf } from '@ofis/mobil-protokol';
import type { RoleDb } from '../db.js';
import { RoleHatasi } from '../http/yanit.js';

/** Toplam kuyruk bayt sınırı. */
export const KUYRUK_TOPLAM_EN_COK = 50 * 1024 * 1024;
/** Bir sayfanın bayt sınırı (ilk zarf her zaman girer): fotoğraf parçalı kuyruk yavaş hatta sayfa sayfa erir. */
export const SAYFA_BAYT_EN_COK = 4 * 1024 * 1024;

export type EklemeSonucu = 'yeni' | 'ayni';

export class KuyrukDeposu {
  readonly #db: RoleDb;
  readonly #yonEnCok: number;

  constructor(db: RoleDb, yonEnCok: number) {
    this.#db = db;
    this.#yonEnCok = yonEnCok;
  }

  /** Daha önce alınmış id (teslim edilmiş olsa da) yeniden yazılmaz. */
  gorulduMu(id: string): boolean {
    return this.#db.get('SELECT 1 AS v FROM gorulen_zarf WHERE id = ?', id) !== undefined;
  }

  /** Zarfı kalıcı yazar; birleştirme anahtarlı eski bekleyeni siler. */
  ekle(zarf: Zarf, json: string, boyut: number): EklemeSonucu {
    return this.#db.tx(() => {
      if (this.gorulduMu(zarf.id)) return 'ayni';
      if (zarf.birlesim !== null) {
        this.#db.run('DELETE FROM zarf WHERE alici = ? AND birlesim = ?', zarf.alici, zarf.birlesim);
      }
      const sayi = this.#db.get<{ n: number }>('SELECT COUNT(*) AS n FROM zarf WHERE yon = ?', zarf.yon)?.n ?? 0;
      if (sayi >= this.#yonEnCok) throw new RoleHatasi('kuyruk_dolu');
      const toplam = this.#db.get<{ t: number | null }>('SELECT SUM(boyut) AS t FROM zarf')?.t ?? 0;
      if (toplam + boyut > KUYRUK_TOPLAM_EN_COK) throw new RoleHatasi('kuyruk_dolu');
      this.#db.run(
        `INSERT INTO zarf (id, yon, gonderen, alici, birlesim, bitis, boyut, json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        zarf.id, zarf.yon, zarf.gonderen, zarf.alici, zarf.birlesim, zarf.bitis, boyut, json,
      );
      this.goruldu(zarf.id, zarf.bitis);
      return 'yeni';
    });
  }

  /** Canlı (saklanmayan) zarflar da tekrar kaydına girer. */
  goruldu(id: string, bitis: number): void {
    this.#db.run(
      'INSERT OR IGNORE INTO gorulen_zarf (id, saklama_bitis) VALUES (?, ?)',
      id, bitis + TEKRAR_SAKLAMA_EK_MS,
    );
  }

  /**
   * Alıcının bekleyen zarfları geliş sırasıyla (süresi dolmamış). `sonrakiNo` verilirse yalnız o sıra
   * numarasından sonrakiler; `sonNo` bir sonraki sayfanın imlecidir, `kalan` imleçten sonra kalanlar.
   */
  bekleyenler(
    alici: string,
    en: number,
    simdi: number,
    sonrakiNo = 0,
  ): { zarflar: Zarf[]; kalan: number; sonNo: number } {
    const tum = this.#db.all<{ no: number; json: string; boyut: number }>(
      'SELECT no, json, boyut FROM zarf WHERE alici = ? AND bitis > ? AND no > ? ORDER BY no LIMIT ?',
      alici, simdi, sonrakiNo, en,
    );
    let bayt = 0;
    const satirlar = tum.filter((s, i) => (bayt += s.boyut) <= SAYFA_BAYT_EN_COK || i === 0);
    const sonNo = satirlar.at(-1)?.no ?? sonrakiNo;
    const kalan =
      this.#db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM zarf WHERE alici = ? AND bitis > ? AND no > ?',
        alici, simdi, sonNo,
      )?.n ?? 0;
    return { zarflar: satirlar.map((s) => JSON.parse(s.json) as Zarf), kalan, sonNo };
  }

  bekleyenSayisi(alici: string, simdi: number): number {
    return this.#db.get<{ n: number }>('SELECT COUNT(*) AS n FROM zarf WHERE alici = ? AND bitis > ?', alici, simdi)?.n ?? 0;
  }

  gonderenBekleyenSayisi(gonderen: string, simdi: number): number {
    return (
      this.#db.get<{ n: number }>('SELECT COUNT(*) AS n FROM zarf WHERE gonderen = ? AND bitis > ?', gonderen, simdi)?.n ?? 0
    );
  }

  /** Alıcı teslim aldı: satırlar silinir (yalnız o alıcının). */
  teslim(alici: string, idler: readonly string[]): number {
    return this.#db.tx(() => {
      let silinen = 0;
      for (const id of idler) silinen += this.#db.run('DELETE FROM zarf WHERE alici = ? AND id = ?', alici, id).changes;
      return silinen;
    });
  }

  /** İptal edilen cihazın iki yöndeki bekleyenleri ve bildirimleri silinir. */
  cihazSil(cihazId: string): void {
    this.#db.run('DELETE FROM zarf WHERE gonderen = ? OR alici = ?', cihazId, cihazId);
    this.#db.run('DELETE FROM suresi_dolan WHERE gonderen = ?', cihazId);
  }

  /** Süresi dolan teslim edilmemiş zarfları `suresi_dolan`a taşır; etkilenen gönderenleri döner. */
  suresiDolanlariAyikla(simdi: number): string[] {
    return this.#db.tx(() => {
      const dolanlar = this.#db.all<{ id: string; gonderen: string }>(
        'SELECT id, gonderen FROM zarf WHERE bitis <= ? ORDER BY no',
        simdi,
      );
      for (const d of dolanlar) {
        this.#db.run('INSERT OR IGNORE INTO suresi_dolan (id, gonderen, zaman) VALUES (?, ?, ?)', d.id, d.gonderen, simdi);
      }
      this.#db.run('DELETE FROM zarf WHERE bitis <= ?', simdi);
      this.#db.run('DELETE FROM gorulen_zarf WHERE saklama_bitis <= ?', simdi);
      // Gönderen bir haftada bağlanmazsa bildirim de düşer.
      this.#db.run('DELETE FROM suresi_dolan WHERE zaman < ?', simdi - 7 * 86_400_000);
      return [...new Set(dolanlar.map((d) => d.gonderen))];
    });
  }

  /** Gönderene bildirilecek süresi dolan idler (en çok 1000); okununca silinir. */
  suresiDolanlariAl(gonderen: string): string[] {
    return this.#db.tx(() => {
      const idler = this.#db
        .all<{ id: string }>('SELECT id FROM suresi_dolan WHERE gonderen = ? ORDER BY zaman, id LIMIT 1000', gonderen)
        .map((s) => s.id);
      for (const id of idler) this.#db.run('DELETE FROM suresi_dolan WHERE id = ?', id);
      return idler;
    });
  }
}
