import type { Migration } from './index.js';

/**
 * Netleştirme masası (göç 019): `netlestirme_adayi` (küme üyeleri, kanıt özeti, öncelik puanı,
 * eleme/erteleme durumu; elenen kanıt değişmeden geri gelmez) ve `netlestirme_karti` (taslak,
 * revizyon, onaylı Showcase changeset önizlemesi, bekleyen makbuz).
 */
export const netlestirme019: Migration = {
  surum: 19,
  ad: '019_netlestirme',
  uygula(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS netlestirme_adayi(
        anahtar TEXT PRIMARY KEY,
        tur TEXT NOT NULL CHECK(tur IN ('repo','fqdn','coolify','klasor')),
        kume TEXT NOT NULL,
        kanit_ozeti TEXT NOT NULL,
        kanit_json TEXT NOT NULL CHECK(json_valid(kanit_json)),
        sira_puani INTEGER NOT NULL,
        durum TEXT NOT NULL CHECK(durum IN ('acik','ertelendi','elendi','yazildi')),
        eleme_nedeni TEXT CHECK(eleme_nedeni IS NULL OR eleme_nedeni IN ('deneme','arsiv','ic_is','yinelenen')),
        elenen_kanit_ozeti TEXT,
        yeniden_acildi INTEGER NOT NULL DEFAULT 0 CHECK(yeniden_acildi IN (0,1)),
        ilk_gorulme_at INTEGER NOT NULL, guncelleme_at INTEGER NOT NULL, karar_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS netlestirme_adayi_kume ON netlestirme_adayi(kume, durum);
      CREATE INDEX IF NOT EXISTS netlestirme_adayi_sira ON netlestirme_adayi(durum, sira_puani DESC, anahtar);

      CREATE TABLE IF NOT EXISTS netlestirme_karti(
        kume TEXT PRIMARY KEY,
        uyeler_json TEXT NOT NULL CHECK(json_valid(uyeler_json)),
        taslak_json TEXT NOT NULL CHECK(json_valid(taslak_json)),
        revizyon INTEGER NOT NULL DEFAULT 1,
        durum TEXT NOT NULL CHECK(durum IN ('taslak','onay_bekliyor','yaziliyor','yazildi','hata','bayat')),
        approval_id TEXT REFERENCES approval(id),
        mutation_key TEXT UNIQUE, onizleme_hash TEXT, onizleme_json TEXT,
        bekleyen_makbuz INTEGER NOT NULL DEFAULT 0 CHECK(bekleyen_makbuz IN (0,1)),
        sonuc_json TEXT, hata_json TEXT, musteri_id TEXT,
        olusturma_at INTEGER NOT NULL, guncelleme_at INTEGER NOT NULL
      );
    `);
    return undefined;
  },
};
