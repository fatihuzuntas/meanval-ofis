// Kişisel kasadaki `action_token` / `reminder_fire` tablolarında JetonDeposu (plan §27.1).
// Tüketim tek koşullu UPDATE'tir; `atomik` jeton tüketimini ve hatırlatma durum geçişini
// aynı SQLite işleminde kesinleştirir (çökme/hata: ikisi birden yazılmaz).
import type { Db } from '../db.js';
import type { EylemJetonKaydi, EylemTuru, JetonDeposu } from './jeton.js';

/** Kullanıcının hâlâ yanıt verebileceği hatırlatma durumları. */
const YANITLANABILIR = "('bildirildi','ertelendi')";

interface JetonSatiri {
  token: string;
  fire_id: string;
  revision: number;
  action: EylemTuru;
  expires_at: number;
  used_at: number | null;
}

function promiseMi(deger: unknown): deger is PromiseLike<unknown> {
  return typeof deger === 'object' && deger !== null && 'then' in deger && typeof deger.then === 'function';
}

export function kasaJetonDeposuOlustur(db: Db): JetonDeposu {
  function tuket(token: string, simdiMs: number, beklenenRevizyon: number): boolean {
    return db.run(
      `UPDATE action_token SET used_at = ?
       WHERE token = ? AND used_at IS NULL AND expires_at >= ?
         AND EXISTS (SELECT 1 FROM reminder_fire f
                     WHERE f.id = action_token.fire_id AND f.revision = ? AND
                       (f.status IN ${YANITLANABILIR} OR (f.status = 'kacirildi' AND action_token.action = 'aldim')))`,
      simdiMs, token, simdiMs, beklenenRevizyon,
    ).changes === 1;
  }

  return {
    kaydet(kayit: EylemJetonKaydi) {
      db.run(
        'INSERT INTO action_token (token, fire_id, revision, action, expires_at, used_at) VALUES (?, ?, ?, ?, ?, ?)',
        kayit.token, kayit.fireId, kayit.revision, kayit.action, kayit.expiresAt, kayit.usedAt,
      );
    },
    bul(token) {
      const s = db.get<JetonSatiri>(
        'SELECT token, fire_id, revision, action, expires_at, used_at FROM action_token WHERE token = ?', token,
      );
      return s === undefined
        ? undefined
        : { token: s.token, fireId: s.fire_id, revision: s.revision, action: s.action, expiresAt: s.expires_at, usedAt: s.used_at };
    },
    tuket,
    geriAc(token) {
      db.run('UPDATE action_token SET used_at = NULL WHERE token = ?', token);
    },
    guncelRevizyon(fireId) {
      return db.get<{ revision: number }>('SELECT revision FROM reminder_fire WHERE id = ?', fireId)?.revision;
    },
    yanitlanabilirMi(fireId, action) {
      return db.get(`SELECT 1 AS var FROM reminder_fire WHERE id = ? AND
        (status IN ${YANITLANABILIR} OR (status = 'kacirildi' AND ? = 'aldim'))`, fireId, action) !== undefined;
    },
    atomikTuket<T>(token: string, simdiMs: number, revizyon: number, uygula: () => T | Promise<T>) {
      return db.tx(() => {
        if (!tuket(token, simdiMs, revizyon)) return null;
        const deger = uygula();
        if (promiseMi(deger)) {
          void Promise.resolve(deger).catch(() => undefined);
          throw new Error('Kasa hatırlatma eylemi senkron olmalı');
        }
        return { deger };
      });
    },
  };
}
