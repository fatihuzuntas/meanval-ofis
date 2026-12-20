// Push planı (mobil-uygulama §9): Mac şifreli gövdeleri gönderme zamanıyla bırakır; röle yalnız
// zaman + opak kimlik + şifreli gövde görür. Plan cihaz başına atomik değişir; yakın pencere korunur.
import type { PushOgesi } from '@ofis/mobil-protokol';
import type { RoleDb } from '../db.js';
import { RoleHatasi } from '../http/yanit.js';

export type PushSatiri = {
  pushId: string;
  cihazId: string;
  zaman: number;
  govde: string;
  ttlSn: number;
  aciliyet: 'normal' | 'high';
  konu: string | null;
  erteleDk: number | null;
  erteleHak: number | null;
  durum: 'bekliyor' | 'ertelendi' | 'gonderildi';
  sonraki: number;
  deneme: number;
};

type HamSatir = {
  push_id: string;
  cihaz_id: string;
  zaman: number;
  govde: string;
  ttl_sn: number;
  aciliyet: 'normal' | 'high';
  konu: string | null;
  ertele_dk: number | null;
  ertele_hak: number | null;
  durum: PushSatiri['durum'];
  sonraki: number;
  deneme: number;
};

const satirdan = (s: HamSatir): PushSatiri => ({
  pushId: s.push_id,
  cihazId: s.cihaz_id,
  zaman: s.zaman,
  govde: s.govde,
  ttlSn: s.ttl_sn,
  aciliyet: s.aciliyet,
  konu: s.konu,
  erteleDk: s.ertele_dk,
  erteleHak: s.ertele_hak,
  durum: s.durum,
  sonraki: s.sonraki,
  deneme: s.deneme,
});

/** Gönderilmiş öğeler erteleme için bu kadar saklanır. */
const GONDERILMIS_SAKLAMA_MS = 86_400_000;

/**
 * Plan değişiminin dokunmadığı yakın pencere: Mac planı `zaman <= şimdi` öğeleri dışarıda bırakır; zamanı
 * gelmiş ama tikin (15 sn) henüz göndermediği öğe ve Mac–röle saat kayması bu pencerede korunur.
 */
export const PLAN_DOKUNULMAZ_MS = 30_000;

export class PushDeposu {
  readonly #db: RoleDb;

  constructor(db: RoleDb) {
    this.#db = db;
  }

  #ekle(cihazId: string, o: PushOgesi): void {
    this.#db.run(
      `INSERT INTO push_plan (push_id, cihaz_id, zaman, govde, ttl_sn, aciliyet, konu, ertele_dk, ertele_hak, durum, sonraki)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'bekliyor', ?)`,
      o.pushId, cihazId, o.zaman, o.govde, o.ttlSn, o.aciliyet, o.konu ?? null,
      o.ertele?.dk ?? null, o.ertele?.hak ?? null, o.zaman,
    );
  }

  /**
   * Cihazın bekleyen planını atomik değiştirir. Mac'in planı yalnız geleceği kapsar (zamanı geçmiş öğeyi
   * içermez): yeni planda olmayan bekleyen/ertelenmiş öğeler silinir (başka kanaldaki karar da geri çeker);
   * zamanı `PLAN_DOKUNULMAZ_MS` içinde olan ya da geçmiş, henüz gönderilmemiş öğeler korunur.
   * Mevcut kimlikler (gönderilmiş dahil) yeniden yazılmaz.
   */
  planDegistir(cihazId: string, ogeler: readonly PushOgesi[], simdi: number): void {
    const yeniler = new Set(ogeler.map((o) => o.pushId));
    this.#db.tx(() => {
      const adaylar = this.#db.all<{ push_id: string }>(
        "SELECT push_id FROM push_plan WHERE cihaz_id = ? AND durum IN ('bekliyor','ertelendi') AND zaman > ?",
        cihazId, simdi + PLAN_DOKUNULMAZ_MS,
      );
      for (const a of adaylar) {
        if (!yeniler.has(a.push_id)) this.#db.run('DELETE FROM push_plan WHERE push_id = ?', a.push_id);
      }
      for (const o of ogeler) {
        const mevcut = this.#db.get<{ cihaz_id: string }>('SELECT cihaz_id FROM push_plan WHERE push_id = ?', o.pushId);
        if (mevcut !== undefined) continue;
        this.#ekle(cihazId, o);
      }
    });
  }

  /** Tek öğe (push.simdi): aynı kimlikli bekleyen öğenin yerine geçer. */
  tekEkle(cihazId: string, o: PushOgesi): void {
    this.#db.tx(() => {
      const mevcut = this.#db.get<{ cihaz_id: string; durum: string }>(
        'SELECT cihaz_id, durum FROM push_plan WHERE push_id = ?',
        o.pushId,
      );
      if (mevcut !== undefined && (mevcut.cihaz_id !== cihazId || mevcut.durum !== 'bekliyor')) return;
      this.#db.run('DELETE FROM push_plan WHERE push_id = ?', o.pushId);
      this.#ekle(cihazId, o);
    });
  }

  zamaniGelenler(simdi: number, en = 100): PushSatiri[] {
    return this.#db
      .all<HamSatir>(
        "SELECT * FROM push_plan WHERE durum IN ('bekliyor','ertelendi') AND sonraki <= ? ORDER BY sonraki, push_id LIMIT ?",
        simdi, en,
      )
      .map(satirdan);
  }

  getir(pushId: string): PushSatiri | null {
    const s = this.#db.get<HamSatir>('SELECT * FROM push_plan WHERE push_id = ?', pushId);
    return s === undefined ? null : satirdan(s);
  }

  gonderildi(pushId: string, simdi: number): void {
    this.#db.run(
      "UPDATE push_plan SET durum = 'gonderildi', gonderildi_at = ?, deneme = 0 WHERE push_id = ?",
      simdi, pushId,
    );
  }

  yenidenDene(pushId: string, sonraki: number, deneme: number): void {
    this.#db.run('UPDATE push_plan SET sonraki = ?, deneme = ? WHERE push_id = ?', sonraki, deneme, pushId);
  }

  birak(pushId: string): void {
    this.#db.run('DELETE FROM push_plan WHERE push_id = ?', pushId);
  }

  /** Telefonun erteleme isteği: öğe o cihazın, gönderilmiş ve hakkı kalmış olmalı. */
  ertele(cihazId: string, pushId: string, simdi: number): { yeniZaman: number; kalanHak: number } {
    return this.#db.tx(() => {
      const s = this.getir(pushId);
      if (s === null || s.cihazId !== cihazId) throw new RoleHatasi('push_oge_yok');
      if (s.durum !== 'gonderildi') throw new RoleHatasi('gecersiz_istek', 'öğe henüz gönderilmedi');
      if (s.erteleDk === null || s.erteleHak === null || s.erteleHak <= 0) {
        throw new RoleHatasi('gecersiz_istek', 'erteleme hakkı yok');
      }
      const yeniZaman = simdi + s.erteleDk * 60_000;
      const kalanHak = s.erteleHak - 1;
      this.#db.run(
        "UPDATE push_plan SET durum = 'ertelendi', zaman = ?, sonraki = ?, ertele_hak = ?, deneme = 0 WHERE push_id = ?",
        yeniZaman, yeniZaman, kalanHak, pushId,
      );
      return { yeniZaman, kalanHak };
    });
  }

  cihazSil(cihazId: string): void {
    this.#db.run('DELETE FROM push_plan WHERE cihaz_id = ?', cihazId);
  }

  bekleyenSayisi(cihazId: string): number {
    return (
      this.#db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM push_plan WHERE cihaz_id = ? AND durum IN ('bekliyor','ertelendi')",
        cihazId,
      )?.n ?? 0
    );
  }

  /** Bakım: erteleme penceresi geçen gönderilmiş öğeleri siler. */
  bakim(simdi: number): void {
    this.#db.run(
      "DELETE FROM push_plan WHERE durum = 'gonderildi' AND gonderildi_at < ?",
      simdi - GONDERILMIS_SAKLAMA_MS,
    );
  }
}
