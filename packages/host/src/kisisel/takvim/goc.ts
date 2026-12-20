// Takvim kasa göçü (kisisel.db, v4 §27.3). Düz sütunlar yalnız sorgu için gereken opak alanlardır;
// başlık, takvim/liste adı, hesap etiketi, takvim kimliği, ical_uid ve sync_token `veri_enc`tedir.
// `google_baglanti_yetki` (görev yazma kapsamı) sonradan eklendi: IF NOT EXISTS, kasa açılışında tamamlanır.
import type { Migration } from '../../migrations/index.js';

export const TAKVIM_SEMASI = `
  CREATE TABLE IF NOT EXISTS google_baglanti(id TEXT PRIMARY KEY,
    durum TEXT NOT NULL CHECK(durum IN('bagli','yeniden_baglan')), created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS google_baglanti_hesap(
    baglanti_id TEXT PRIMARY KEY REFERENCES google_baglanti(id) ON DELETE CASCADE, veri_enc BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS google_baglanti_yetki(
    baglanti_id TEXT PRIMARY KEY REFERENCES google_baglanti(id) ON DELETE CASCADE,
    yazma INTEGER NOT NULL CHECK(yazma IN(0,1)));
  CREATE TABLE IF NOT EXISTS calendar_source(id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN('eventkit','google')),
    icerik TEXT NOT NULL CHECK(icerik IN('takvim','gorev')),
    sinif TEXT NOT NULL CHECK(sinif IN('ozel','saglik')),
    telegram_view TEXT NOT NULL CHECK(telegram_view IN('sayi','saat','baslik')),
    mantiksal_id TEXT CHECK(mantiksal_id IS NULL OR length(mantiksal_id) BETWEEN 1 AND 64),
    durum TEXT NOT NULL CHECK(durum IN('tamam','izin_yok','izin_sorulmadi','izin_kisitli','hata','yeniden_baglan','bekliyor')),
    last_ok_at INTEGER, baglanti_id TEXT REFERENCES google_baglanti(id),
    veri_enc BLOB NOT NULL,
    CHECK(NOT(sinif = 'saglik' AND telegram_view = 'baslik')),
    CHECK((kind = 'google') = (baglanti_id IS NOT NULL)));
  CREATE TABLE IF NOT EXISTS calendar_event(source_id TEXT NOT NULL REFERENCES calendar_source(id),
    ext_id TEXT NOT NULL, original_start INTEGER NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
    all_day INTEGER NOT NULL CHECK(all_day IN(0,1)), cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN(0,1)),
    veri_enc BLOB NOT NULL, UNIQUE(source_id, ext_id, original_start));
  CREATE INDEX IF NOT EXISTS calendar_event_zaman ON calendar_event(start_at);
  CREATE TABLE IF NOT EXISTS calendar_task(source_id TEXT NOT NULL REFERENCES calendar_source(id),
    ext_id TEXT NOT NULL, due_date TEXT, due_at INTEGER, veri_enc BLOB NOT NULL, UNIQUE(source_id, ext_id));
`;

/** Kasa göçü; `surum` kasa listesindeki sıra numarasıdır (lead kaydederken doğrular). */
export function takvimKasaGocu(surum: number): Migration {
  return {
    surum,
    ad: `${String(surum).padStart(3, '0')}_takvim`,
    uygula(db) {
      db.exec(TAKVIM_SEMASI);
      return undefined;
    },
  };
}

export const TAKVIM_KASA_GOCU: Migration = takvimKasaGocu(5);
