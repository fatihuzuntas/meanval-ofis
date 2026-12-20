// env_snapshot(kind='finance') okuma/yazma deposu (plan §20.1, §20.5, v4 §27.2, S7 §6).
// Son başarılı yenileme zamanı hata durumunda ASLA ileri alınmaz; önbellek silinebilir.
import { z } from 'zod';
import {
  FINANS_ISTEK_ID_SINIRI,
  FinansHataKaydiSemasi,
  MUSTERI_FINANSI_KURUMU,
  ShowcaseFinansOzetiSemasi,
  redact,
  type FinansHataKaydi,
  type ShowcaseFinansOzeti,
} from '@ofis/contracts';
import type { Db } from '../db.js';

export const FINANS_SNAPSHOT_KIND = 'finance';
export const FINANS_SNAPSHOT_TARGET = MUSTERI_FINANSI_KURUMU;
const EN_COK_HATA = 20;

function istekIdTemizle(id: string): string {
  return redact(id).slice(0, FINANS_ISTEK_ID_SINIRI);
}

const FinansSnapshotVeriSemasi = z.strictObject({
  surum: z.literal(1),
  ozet: ShowcaseFinansOzetiSemasi.nullable(),
  sonBasariliYenilemeMs: z.int().nonnegative().nullable(),
  sonDenemeMs: z.int().nonnegative().nullable(),
  elleYenileGerekli: z.boolean(),
  hatalar: z.array(FinansHataKaydiSemasi.extend({
    // Önceki sürümün uzun kimlikleri anlığı okunamaz hale getirmesin.
    istekId: z.preprocess(
      (id) => typeof id === 'string' ? istekIdTemizle(id) : id,
      FinansHataKaydiSemasi.shape.istekId,
    ),
  })),
  sonrakiIzinliMs: z.int().nonnegative().optional(),
});

export type FinansSnapshotKaydi = z.infer<typeof FinansSnapshotVeriSemasi>;

const OKU_SQL = 'SELECT observed_at, data_json FROM env_snapshot WHERE kind = ? AND target = ?';
const YAZ_SQL = `
  INSERT INTO env_snapshot(kind, target, observed_at, data_json)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(kind, target) DO UPDATE SET
    observed_at = excluded.observed_at,
    data_json = excluded.data_json
`;

export interface FinansSnapshotDeposu {
  oku(): FinansSnapshotKaydi | null;
  basariliKaydet(ozet: ShowcaseFinansOzeti, simdiMs: number): FinansSnapshotKaydi;
  hataKaydet(hata: FinansHataKaydi, elleYenileGerekli: boolean, simdiMs: number): FinansSnapshotKaydi;
  erisimYokKaydet(simdiMs: number): FinansSnapshotKaydi;
}

function hataTemizle(hata: FinansHataKaydi): FinansHataKaydi {
  return {
    ...hata,
    mesaj: redact(hata.mesaj).slice(0, 500),
    ...(hata.istekId === undefined ? {} : { istekId: istekIdTemizle(hata.istekId) }),
  };
}

export function finansIzinZamani(hata: FinansHataKaydi, simdiMs: number): number {
  return Math.min(Number.MAX_SAFE_INTEGER, simdiMs + (hata.retryAfterSn ?? 0) * 1000);
}

export function finansSnapshotDeposuOlustur(db: Db): FinansSnapshotDeposu {
  function oku(): FinansSnapshotKaydi | null {
    const satir = db.get<{ observed_at: number; data_json: string }>(
      OKU_SQL,
      FINANS_SNAPSHOT_KIND,
      FINANS_SNAPSHOT_TARGET,
    );
    if (satir === undefined) return null;
    let ham: unknown;
    try {
      ham = JSON.parse(satir.data_json);
    } catch {
      return null;
    }
    const cozum = FinansSnapshotVeriSemasi.safeParse(ham);
    return cozum.success ? cozum.data : null;
  }

  function yaz(kayit: FinansSnapshotKaydi, observedAt: number): FinansSnapshotKaydi {
    db.run(YAZ_SQL, FINANS_SNAPSHOT_KIND, FINANS_SNAPSHOT_TARGET, observedAt, JSON.stringify(kayit));
    return kayit;
  }

  return {
    oku,

    basariliKaydet(ozet, simdiMs) {
      const onceki = oku();
      const kayit: FinansSnapshotKaydi = {
        surum: 1,
        ozet,
        sonBasariliYenilemeMs: simdiMs,
        sonDenemeMs: simdiMs,
        elleYenileGerekli: false,
        // Hata geçmişi tanılama için korunur (M1 kabul 10); en fazla EN_COK_HATA kayıt.
        hatalar: (onceki?.hatalar ?? []).slice(-EN_COK_HATA),
      };
      return yaz(kayit, simdiMs);
    },

    hataKaydet(hata, elleYenileGerekli, simdiMs) {
      const onceki = oku();
      const sonBasarili = onceki?.sonBasariliYenilemeMs ?? null;
      const hatalar = [...(onceki?.hatalar ?? []), hataTemizle(hata)].slice(-EN_COK_HATA);
      const kayit: FinansSnapshotKaydi = {
        surum: 1,
        ozet: onceki?.ozet ?? null,
        // Hata son başarılı tarihi ASLA ileri almaz (S7 §6).
        sonBasariliYenilemeMs: sonBasarili,
        sonDenemeMs: simdiMs,
        elleYenileGerekli,
        hatalar,
        ...(hata.retryAfterSn === undefined ? {} : { sonrakiIzinliMs: finansIzinZamani(hata, simdiMs) }),
      };
      return yaz(kayit, sonBasarili ?? simdiMs);
    },

    erisimYokKaydet(simdiMs) {
      const onceki = oku();
      const sonBasarili = onceki?.sonBasariliYenilemeMs ?? null;
      const kayit: FinansSnapshotKaydi = {
        surum: 1,
        ozet: onceki?.ozet ?? null,
        sonBasariliYenilemeMs: sonBasarili,
        sonDenemeMs: simdiMs,
        elleYenileGerekli: true,
        hatalar: (onceki?.hatalar ?? []).slice(-EN_COK_HATA),
        sonrakiIzinliMs: onceki?.sonrakiIzinliMs ?? 0,
      };
      return yaz(kayit, sonBasarili ?? simdiMs);
    },
  };
}
