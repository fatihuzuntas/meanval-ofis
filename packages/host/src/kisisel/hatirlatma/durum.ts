import { randomUUID } from 'node:crypto';
import type { HatirlatmaDurumu, HatirlatmaEylemi, HatirlatmaYanitlaSonucu } from '@ofis/contracts';
import type { Db } from '../../db.js';
import { ALDIM_TTL_MS } from '../../telegram/jeton.js';

export class HatirlatmaHatasi extends Error {
  constructor(readonly kod: 'ilac_kapali' | 'kanal_dogrulanmadi' | 'plan_yok' | 'hatirlatma_yok' | 'kayit_modu') {
    super({
      ilac_kapali: 'İlaç hatırlatması kapalı',
      kanal_dogrulanmadi: 'Seçili kanallardan en az birini deneme bildirimiyle doğrulayın',
      plan_yok: 'Hatırlatma planı bulunamadı',
      kayit_modu: 'Kayıt modunda hatırlatma düzenlenemez',
      hatirlatma_yok: 'Hatırlatma bulunamadı',
    }[kod]);
  }
}

type EylemKanali = 'mac' | 'telegram' | 'panel';
export const DAKIKA_MS = 60_000;
export interface HatirlatmaSureleri {
  gecerlilikDk: number;
  ertelemeDk: number;
  enFazlaErteleme: number;
}

export interface HatirlatmaOrnegi {
  id: string;
  planId: string;
  zaman: number;
  durum: HatirlatmaDurumu;
  revizyon: number;
  ertelemeSayisi: number;
  sonrakiBildirim: number | null;
  islemAni: number | null;
  islemKanali: EylemKanali | null;
  uyanistaIslendi: number;
}

const ETKIN_DURUMLAR = "('planlandi', 'bildirildi', 'ertelendi')";
const ORNEK = `SELECT id, plan_id AS planId, scheduled_for AS zaman, status AS durum, revision AS revizyon,
  snooze_count AS ertelemeSayisi, next_notify_at AS sonrakiBildirim, acted_at AS islemAni,
  acted_via AS islemKanali, acted_on_wake AS uyanistaIslendi FROM reminder_fire`;

export const bildirimAni = (o: HatirlatmaOrnegi): number => o.sonrakiBildirim ?? o.zaman;
export const aldimBitisi = (o: HatirlatmaOrnegi): number => o.zaman + ALDIM_TTL_MS;
export const gecerlilikBitisi = (o: HatirlatmaOrnegi, s: HatirlatmaSureleri): number =>
  Math.min(bildirimAni(o) + s.gecerlilikDk * DAKIKA_MS, aldimBitisi(o));

export function bekliyorMu(o: HatirlatmaOrnegi): boolean {
  return o.durum === 'planlandi' || o.durum === 'bildirildi' || o.durum === 'ertelendi';
}

export function eylemler(o: HatirlatmaOrnegi, s: HatirlatmaSureleri, simdi: number): HatirlatmaEylemi[] {
  if (simdi < o.zaman || simdi >= aldimBitisi(o)) return [];
  if (o.durum === 'kacirildi') return ['aldim'];
  if (!bekliyorMu(o)) return [];
  if (simdi < bildirimAni(o)) return ['aldim', 'atla'];
  return simdi < gecerlilikBitisi(o, s) ? ['aldim', 'ertele', 'atla'] : ['aldim'];
}

export function hatirlatmaDurumDeposuKur(dbAl: () => Db) {
  const ornek = (id: string) => dbAl().get<HatirlatmaOrnegi>(`${ORNEK} WHERE id = ?`, id);

  return {
    ornek,
    olustur(planId: string, zamanlar: readonly number[]): void {
      if (zamanlar.length === 0) return;
      const db = dbAl();
      db.tx(() => {
        for (const zaman of zamanlar) db.run(`
          INSERT INTO reminder_fire (id, plan_id, scheduled_for, status, plan_slot, plan_saglik_enc)
          SELECT ?, id, ?, 'planlandi', slot, saglik_enc FROM reminder_plan WHERE id = ?
          ON CONFLICT(plan_id, scheduled_for) DO NOTHING
        `, randomUUID(), zaman, planId);
      });
    },
    bekleyenler(): HatirlatmaOrnegi[] {
      return dbAl().all<HatirlatmaOrnegi>(`${ORNEK} WHERE status IN ${ETKIN_DURUMLAR} ORDER BY scheduled_for`);
    },
    liste(esik: number): HatirlatmaOrnegi[] {
      return dbAl().all<HatirlatmaOrnegi>(`${ORNEK} WHERE scheduled_for >= ? ORDER BY scheduled_for DESC, id`, esik);
    },
    denemeYanitlandiMi(planId: string, kanal: 'mac' | 'telegram'): boolean {
      return dbAl().get(`
        SELECT 1 FROM reminder_fire WHERE plan_id = ? AND status = 'alindi' AND acted_via = ?
      `, planId, kanal) !== undefined;
    },
    bildirimBasladi(id: string, revizyon: number): void {
      dbAl().run(`
        UPDATE reminder_fire SET status = 'bildirildi'
        WHERE id = ? AND revision = ? AND status IN ('planlandi', 'ertelendi')
      `, id, revizyon);
    },
    kacirildi(id: string, revizyon: number): void {
      // Geç Aldım için bu revizyonun jetonları korunur.
      dbAl().run(`UPDATE reminder_fire SET status = 'kacirildi' WHERE id = ? AND revision = ? AND status IN ${ETKIN_DURUMLAR}`, id, revizyon);
    },
    yanitla(id: string, revizyon: number, eylem: HatirlatmaEylemi, kanal: EylemKanali,
      simdi: number, sureler: HatirlatmaSureleri, uyanista = false): HatirlatmaYanitlaSonucu | undefined {
      const db = dbAl();
      return db.tx(() => {
        const o = ornek(id);
        if (o === undefined) return undefined;
        const once = { sinif: 'saglik' as const, id, durum: o.durum, revizyon: o.revizyon, uygulandi: false };
        // Uyanışta işlenen geç atla: Mac uykudayken `kacirildi` olmuş doz, eylem anı geçerlilik içindeyse atlanır.
        const gecAtla = uyanista && eylem === 'atla' && o.durum === 'kacirildi' && simdi >= o.zaman && simdi < gecerlilikBitisi(o, sureler);
        if (o.revizyon !== revizyon || !(gecAtla || eylemler(o, sureler, simdi).includes(eylem))) return once;
        const yeniBildirim = simdi + sureler.ertelemeDk * DAKIKA_MS;
        const ertelendi = eylem === 'ertele' && o.ertelemeSayisi < sureler.enFazlaErteleme && yeniBildirim < aldimBitisi(o);
        const durum = eylem === 'aldim' ? 'alindi' : eylem === 'atla' ? 'atlandi' : ertelendi ? 'ertelendi' : 'kacirildi';
        db.run(`
          UPDATE reminder_fire SET status = ?, revision = revision + 1, snooze_count = snooze_count + ?,
            next_notify_at = ?, acted_at = ?, acted_via = ?, acted_on_wake = ?
          WHERE id = ? AND revision = ?
        `, durum, Number(ertelendi), ertelendi ? yeniBildirim : o.sonrakiBildirim,
        simdi, kanal, Number(uyanista), id, revizyon);
        return { ...once, durum, revizyon: revizyon + 1, uygulandi: true };
      });
    },
  };
}
