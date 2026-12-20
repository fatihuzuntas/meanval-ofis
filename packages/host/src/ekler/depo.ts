import type { Db } from '../db.js';

export interface EkSatiri {
  id: string;
  task_id: string | null;
  bytes: number;
  chunk_count: number;
  next_chunk: number;
  last_chunk_bytes: number;
  sha256: string | null;
  extension: string | null;
  updated_at: number;
}

export class EkDeposu {
  constructor(private readonly db: Db) {}

  ek(id: string): EkSatiri | undefined {
    return this.db.get<EkSatiri>(`
      SELECT id, task_id, bytes, chunk_count, next_chunk, last_chunk_bytes, sha256, extension, updated_at
      FROM task_attachment WHERE id = ?
    `, id);
  }

  parcayiKaydet(
    id: string, sira: number, toplam: number, boyut: number, parcaBoyutu: number,
    gorsel: { sha: string; uzanti: string } | null, simdi: number,
  ): void {
    this.db.run(`
      INSERT INTO task_attachment (id, bytes, chunk_count, next_chunk, last_chunk_bytes, sha256, extension, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET bytes = excluded.bytes, next_chunk = excluded.next_chunk,
        last_chunk_bytes = excluded.last_chunk_bytes, sha256 = excluded.sha256, extension = excluded.extension,
        updated_at = excluded.updated_at
    `, id, boyut, toplam, sira + 1, parcaBoyutu, gorsel?.sha ?? null, gorsel?.uzanti ?? null, simdi);
  }

  geleniSil(id: string): void {
    this.db.run('DELETE FROM task_attachment WHERE id = ? AND task_id IS NULL', id);
  }

  eskiGelenler(esik: number): string[] {
    return this.db.all<{ id: string }>(
      'SELECT id FROM task_attachment WHERE task_id IS NULL AND updated_at <= ?', esik,
    ).map(s => s.id);
  }

  bagla(id: string, gorevId: string, sira: number, dosya: string): void {
    this.db.run('UPDATE task_attachment SET task_id = ?, position = ?, filename = ? WHERE id = ?', gorevId, sira, dosya, id);
  }

  /** Koşu açılamadı: bağ çözülür, ek yeniden `gelen` olur. */
  bagiCoz(id: string, gorevId: string): void {
    this.db.run('UPDATE task_attachment SET task_id = NULL, position = NULL, filename = NULL WHERE id = ? AND task_id = ?', id, gorevId);
  }

  /** Ekli görev özeldir: yalnız `is` yükselir; yükseldiyse true. */
  ozelYap(gorevId: string): boolean {
    return this.db.run("UPDATE task SET sensitivity = 'ozel' WHERE id = ? AND sensitivity = 'is'", gorevId).changes > 0;
  }

  ozeliGeriAl(gorevId: string): void {
    this.db.run("UPDATE task SET sensitivity = 'is' WHERE id = ? AND sensitivity = 'ozel'", gorevId);
  }

  /** Görev bitti/iptal, etkin koşusu yok ve son etkinliği (oluşturma, koşu, ek) eşikten eski mi. */
  saklamaDoldu(gorevId: string, esik: number): boolean {
    const satir = this.db.get<{ son: number }>(`
      SELECT MAX(t.created_at,
        COALESCE((SELECT MAX(MAX(COALESCE(r.started_at, 0), COALESCE(r.ended_at, 0)))
          FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id), 0),
        COALESCE((SELECT MAX(a.updated_at) FROM task_attachment a WHERE a.task_id = t.id), 0)) AS son
      FROM task t
      WHERE t.id = ? AND t.status IN ('bitti', 'iptal') AND NOT EXISTS (
        SELECT 1 FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id
          AND r.status IN ('kuyrukta', 'basliyor', 'calisiyor', 'onay_bekliyor', 'limit_bekliyor'))
    `, gorevId);
    return satir !== undefined && satir.son <= esik;
  }

  dosyalar(gorevId: string): string[] {
    return this.db.all<{ filename: string }>(
      'SELECT filename FROM task_attachment WHERE task_id = ? ORDER BY position', gorevId,
    ).map(s => s.filename);
  }
}
