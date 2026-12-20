// `routine_fire` erişimi (001 şeması): PRIMARY KEY(routine_id, scheduled_for) çift tetiği engeller.
// `bekliyor` aynı anda hem "talep edildi (spawn öncesi)" hem "telafi kartı karar bekliyor" anlamındadır;
// çökmede takılı kalan satır spawn'ı tekrarlamaz, kart olarak görünür.
import type { Db } from '../db.js';

export type RutinFireSonucu = 'calisti' | 'atlandi' | 'bekliyor';

export interface FireSatiri {
  routine_id: string;
  scheduled_for: number;
  task_id: string | null;
  outcome: RutinFireSonucu;
}

export interface SonIsOzeti {
  zaman: number;
  durum: 'planlaniyor' | 'plan_bekliyor' | 'suruyor' | 'bitti' | 'hata' | 'iptal';
  ciktiSayisi: number;
}

export class RutinDepo {
  constructor(private readonly db: Db) {}

  /** Rutinin en son işlenen tetik anı (kaçan tetik taban çizgisi). */
  sonZaman(rutinId: string): number | null {
    return this.db.get<{ z: number | null }>('SELECT MAX(scheduled_for) AS z FROM routine_fire WHERE routine_id = ?', rutinId)?.z ?? null;
  }

  /** Etkin rutinin kalıcı ilk görülme anı (yoksa `simdi` yazılır); yeniden açılışta taban kaymaz. */
  ilkGorulme(rutinId: string, simdi: number): number {
    this.db.run(`INSERT OR IGNORE INTO env_snapshot(kind, target, observed_at, data_json)
      VALUES ('rutin_ilk', ?, ?, '{}')`, rutinId, simdi);
    return this.db.get<{ t: number }>("SELECT observed_at AS t FROM env_snapshot WHERE kind = 'rutin_ilk' AND target = ?", rutinId)?.t ?? simdi;
  }

  /**
   * Tetiği sahiplenir; yeni satırsa true. Aynı rutinin eski `bekliyor` kartları tek kayda
   * birleşir (eskileri `atlandi`). Tek transaction.
   */
  sahiplen(rutinId: string, zaman: number, sonuc: Extract<RutinFireSonucu, 'bekliyor' | 'atlandi'>): boolean {
    return this.db.tx(() => {
      const r = this.db.run(
        'INSERT OR IGNORE INTO routine_fire(routine_id, scheduled_for, task_id, outcome) VALUES (?, ?, NULL, ?)',
        rutinId, zaman, sonuc,
      );
      if (r.changes === 0) return false;
      this.db.run(
        "UPDATE routine_fire SET outcome = 'atlandi' WHERE routine_id = ? AND outcome = 'bekliyor' AND scheduled_for < ?",
        rutinId, zaman,
      );
      return true;
    });
  }

  satir(rutinId: string, zaman: number): FireSatiri | undefined {
    return this.db.get<FireSatiri & object>(
      'SELECT routine_id, scheduled_for, task_id, outcome FROM routine_fire WHERE routine_id = ? AND scheduled_for = ?',
      rutinId, zaman,
    ) as FireSatiri | undefined;
  }

  bekleyenZaman(rutinId: string): number | null {
    return this.db.get<{ z: number | null }>(
      "SELECT MAX(scheduled_for) AS z FROM routine_fire WHERE routine_id = ? AND outcome = 'bekliyor'", rutinId,
    )?.z ?? null;
  }

  calistiIsaretle(rutinId: string, zaman: number, gorevId: string): void {
    this.db.run("UPDATE routine_fire SET outcome = 'calisti', task_id = ? WHERE routine_id = ? AND scheduled_for = ?", gorevId, rutinId, zaman);
  }

  atlandiIsaretle(rutinId: string, zaman: number): void {
    this.db.run("UPDATE routine_fire SET outcome = 'atlandi' WHERE routine_id = ? AND scheduled_for = ?", rutinId, zaman);
  }

  /**
   * `since`'ten bu yana başlatılmış (calisti) tetik sayısı: günlük tavan girdisi. Başlatma anı görevin açılış
   * anıdır (eski slotun telafisi bugün sayılır); görev satırı yoksa planlı an.
   */
  calistiSayisi(rutinId: string, since: number): number {
    return this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM routine_fire f LEFT JOIN task t ON t.id = f.task_id
       WHERE f.routine_id = ? AND f.outcome = 'calisti' AND COALESCE(t.created_at, f.scheduled_for) > ?`, rutinId, since,
    )?.n ?? 0;
  }

  /**
   * Her rutinin görev başlatmış SON `calisti` kaydı (toplu sorgu): görevin güncel durumu ve koşularına bağlı
   * artifact sayısı. Sonraki atlandi/bekliyor kayıtları önceki işi gölgelemez.
   */
  sonIsler(): Map<string, SonIsOzeti> {
    const satirlar = this.db.all<{ routine_id: string; z: number; status: SonIsOzeti['durum']; n: number }>(
      `SELECT f.routine_id AS routine_id, COALESCE(t.created_at, f.scheduled_for) AS z, t.status AS status,
         (SELECT COUNT(*) FROM artifact a JOIN run r ON r.id = a.run_id JOIN step s ON s.id = r.step_id
           WHERE s.task_id = t.id) AS n
       FROM routine_fire f JOIN task t ON t.id = f.task_id
       WHERE f.outcome = 'calisti' AND f.scheduled_for = (
         SELECT MAX(g.scheduled_for) FROM routine_fire g JOIN task u ON u.id = g.task_id
         WHERE g.routine_id = f.routine_id AND g.outcome = 'calisti')`,
    );
    return new Map(satirlar.map((s) => [s.routine_id, { zaman: s.z, durum: s.status, ciktiSayisi: s.n }]));
  }
}
