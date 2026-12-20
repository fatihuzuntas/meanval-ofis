import {
  HatirlatmaDeneParamsSemasi, HatirlatmaKaydetParamsSemasi, HatirlatmaSilParamsSemasi, HatirlatmaYanitlaParamsSemasi, type MacBildirimYuku, type Metod,
} from '@ofis/contracts';
import { z } from 'zod';
import type { MacKanali } from '../../bildirim/macKanali.js';
import type { ModAnligi } from '../../cikis/kayitModu.js';
import type { KanalHedefi } from '../../outbox/calisan.js';
import { aliciOzeti } from '../../outbox/politika.js';
import type { Db } from '../../db.js';
import { IpcHatasi, type IpcSunucusu } from '../../ipc/sunucu.js';
import type { OutboxKaydi } from '../../outbox/depo.js';
import type { TelegramDurumDeposu } from '../../telegram/gelenTipler.js';
import { jetonCozucuOlustur, type JetonCozucu, type JetonDeposu } from '../../telegram/jeton.js';

import { KasaCozmeHatasi, KasaKilitli } from '../kasa.js';
import type { HatirlatmaServisi } from './bildirim.js';
import { HatirlatmaHatasi } from './durum.js';

export const MAC_HATIRLATMA_ALICISI = aliciOzeti('mac', 'yerel');
export const HATIRLATMA_KONUSU = 'kisisel_hatirlatma';
const TIK = 'hatirlatma_tik';
const IMLEC = 'telegram_hatirlatma_imlec';
const IZ = 'hatirlatma_teslim';
const IzSemasi = z.object({
  outboxId: z.uuid(), fireId: z.uuid(), revizyon: z.int().positive(), bitis: z.int(),
  kanal: z.enum(['mac', 'telegram']), mesaj: z.int().positive().optional(), hedef: z.string().optional(),
});
type TeslimIzi = z.infer<typeof IzSemasi>;

export function hatirlatmaAnahtari(id: string, revizyon: number): string {
  return `hatirlatma:${id}:${revizyon}`;
}

export function hatirlatmaRevizyonu(k: OutboxKaydi): number | null {
  const revizyon = Number(k.dedupe_key.split(':').at(-1));
  return k.topic === HATIRLATMA_KONUSU && k.sensitivity === 'saglik' && k.ref_id !== null &&
    Number.isSafeInteger(revizyon) && revizyon > 0 && k.dedupe_key === hatirlatmaAnahtari(k.ref_id, revizyon) ? revizyon : null;
}

export function telegramDurumDeposuKur(db: Db, botKimligi: string): TelegramDurumDeposu {
  return {
    sonUpdateIdOku: () => damgaOku(db, IMLEC, botKimligi),
    sonUpdateIdYaz: id => damgaYaz(db, IMLEC, botKimligi, id),
  };
}

function damgaOku(db: Db, tur: string, hedef: string): number | undefined {
  return db.get<{ observed_at: number }>(
    'SELECT observed_at FROM env_snapshot WHERE kind = ? AND target = ?', tur, hedef,
  )?.observed_at;
}

function damgaYaz(db: Db, tur: string, hedef: string, zaman: number): void {
  db.run(`
    INSERT INTO env_snapshot (kind, target, observed_at, data_json) VALUES (?, ?, ?, '{}')
    ON CONFLICT(kind, target) DO UPDATE SET observed_at = MAX(observed_at, excluded.observed_at)
  `, tur, hedef, zaman);
}

export function hatirlatmaIzDeposuKur(db: Db) {
  return {
    sonTikOku: () => damgaOku(db, TIK, 'yerel'),
    sonTikYaz: (simdi: number) => damgaYaz(db, TIK, 'yerel', simdi),
    macSatirlari: (fireId: string) => db.all<OutboxKaydi>(`
      SELECT * FROM notification_outbox WHERE topic = ? AND channel = 'mac' AND ref_id = ? ORDER BY rowid DESC
    `, HATIRLATMA_KONUSU, fireId),
    bekleyenSatirlar: () => db.all<OutboxKaydi>(`
      SELECT * FROM notification_outbox WHERE topic = ? AND status = 'bekliyor'
    `, HATIRLATMA_KONUSU),
    izBirak(iz: TeslimIzi): void {
      db.run(`
        INSERT INTO env_snapshot (kind, target, observed_at, data_json) VALUES (?, ?, ?, ?)
        ON CONFLICT(kind, target) DO UPDATE SET data_json = excluded.data_json
      `, IZ, iz.outboxId, iz.bitis, JSON.stringify(iz));
    },
    izVarMi: (outboxId: string) => damgaOku(db, IZ, outboxId) !== undefined,
    macGosterildiMi: (outboxId: string) => db.get(`
      SELECT 1 FROM env_snapshot WHERE kind = ? AND target = ? AND json_extract(data_json, '$.gosterildi') = 1
    `, IZ, outboxId) !== undefined,
    macGosterildi(outboxId: string): void {
      db.run(`
        UPDATE env_snapshot SET data_json = json_set(data_json, '$.gosterildi', 1)
        WHERE kind = ? AND target = ? AND json_extract(data_json, '$.kanal') = 'mac'
      `, IZ, outboxId);
    },
    acikIzler(): TeslimIzi[] {
      return db.all<{ data_json: string }>(`
        SELECT data_json FROM env_snapshot WHERE kind = ? AND json_extract(data_json, '$.kapandi') IS NULL
      `, IZ).map(s => IzSemasi.parse(JSON.parse(s.data_json)));
    },
    kapandi(outboxId: string): void {
      db.run("UPDATE env_snapshot SET data_json = json_set(data_json, '$.kapandi', 1) WHERE kind = ? AND target = ?", IZ, outboxId);
    },
    buda(simdi: number): void {
      db.run(`
        DELETE FROM env_snapshot WHERE kind = ? AND observed_at <= ?
          AND json_extract(data_json, '$.kapandi') = 1
          AND NOT EXISTS (SELECT 1 FROM notification_outbox WHERE id = target AND status = 'bekliyor')
      `, IZ, simdi);
    },
  };
}

/** Kasa değişince eski bağlantı tutulmaz. Kanal kapatma yalnız kesinleşen işlemden sonra yapılır. */
export function hatirlatmaJetonCozucuKur(depoAl: () => JetonDeposu, izinli: () => boolean, uygulandi: () => void): JetonCozucu {
  const reddet = { ok: false, neden: 'hatirlatma_kapali' } as const;
  return {
    coz: (jeton, simdi) => izinli() ? jetonCozucuOlustur(depoAl()).coz(jeton, simdi) : reddet,
    geriAc: (jeton) => depoAl().geriAc(jeton),
    async cozVeUygula(jeton, simdi, uygula) {
      if (!izinli()) return reddet;
      const sonuc = await jetonCozucuOlustur(depoAl()).cozVeUygula(jeton, simdi, uygula);
      if (sonuc.ok) {
        try { uygulandi(); } catch { /* Sonraki tik kesinleşen yanıtı uzlaştırır. */ }
      }
      return sonuc;
    },
  };
}

export function hatirlatmaMetotlariKaydet(sunucu: IpcSunucusu, servis: HatirlatmaServisi): void {
  function kaydet<T>(metod: Metod, sema: z.ZodType<T>, islem: (params: T) => unknown, yazim = false): void {
    sunucu.metotKaydet(metod, async (params) => {
      const p = sema.safeParse(params);
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      if (yazim && sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda hatırlatma düzenlenemez');
      try {
        return await islem(p.data);
      } catch (hata) {
        if (hata instanceof HatirlatmaHatasi) throw new IpcHatasi(hata.kod, hata.message);
        if (hata instanceof KasaKilitli || hata instanceof KasaCozmeHatasi) {
          throw new IpcHatasi('kasa_kilitli', 'Kişisel kasa kullanılamıyor');
        }
        throw hata;
      }
    }, { roller: ['ui'] });
  }

  const bos = z.strictObject({});
  kaydet('hatirlatma.liste', bos, servis.liste);
  kaydet('hatirlatma.kaydet', HatirlatmaKaydetParamsSemasi, servis.kaydet, true);
  kaydet('hatirlatma.sil', HatirlatmaSilParamsSemasi, p => servis.sil(p.id), true);
  kaydet('hatirlatma.yanitla', HatirlatmaYanitlaParamsSemasi, servis.yanitla, true);
  kaydet('hatirlatma.dene', HatirlatmaDeneParamsSemasi, servis.dene, true);
  kaydet('kisisel.ozet', bos, servis.ozet);
}

type HazirMac = { yuk: MacBildirimYuku; bitis: number; itildi: () => void };
interface MacKanalKaynagi {
  hazirla(kayit: OutboxKaydi, mod: ModAnligi): HazirMac | 'iptal' | 'ertele';
  gosterildiMi(outboxId: string): boolean;
}

const macKaynaklari = new WeakMap<MacKanali, MacKanalKaynagi>();

export function macKanalKaynagiBagla(macKanali: MacKanali, kaynak: MacKanalKaynagi): () => void {
  macKaynaklari.set(macKanali, kaynak);
  return () => { if (macKaynaklari.get(macKanali) === kaynak) macKaynaklari.delete(macKanali); };
}

export function macKanalHedefiKur(macKanali: MacKanali): KanalHedefi {
  return () => {
    const kaynak = macKaynaklari.get(macKanali);
    if (kaynak === undefined) return null;
    return {
      aliciHash: MAC_HATIRLATMA_ALICISI,
      async gonder(kayit, mod, sinyal) {
        if (kaynak.gosterildiMi(kayit.id)) return { durum: 'teslim', kanalRef: kayit.id };
        if (mod.acik || sinyal.aborted) return { durum: 'ertele' };
        const hazir = kaynak.hazirla(kayit, mod);
        if (typeof hazir === 'string') return { durum: hazir };
        if (!macKanali.bagliMi) return { durum: 'ertele' };
        const sonuc = macKanali.gonder(hazir.yuk, hazir.bitis);
        if (sonuc === 'iletildi') hazir.itildi();
        return { durum: sonuc === 'suresi_doldu' ? 'iptal' : 'ertele' };
      },
    };
  };
}
