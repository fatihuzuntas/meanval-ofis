import type { Migration } from './index.js';

/**
 * Keşif: elle izleme listesi + yalnız eklenen gözlemler. Otomatik kaynaklar (coolify, proje, showcase)
 * her okumada yeniden hesaplanır, saklanmaz. `kaynak` CHECK'i KM 07 değerlerini (whois, tls, coolify,
 * panel) şimdiden içerir; 02 yalnız rdap ve dns yazar.
 */
export const kesif016: Migration = {
  surum: 16,
  ad: '016_kesif',
  uygula(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS kesif_alan(alan TEXT PRIMARY KEY, eklendi_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kesif_gozlemi(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fqdn TEXT NOT NULL,
        kayitli_alan TEXT NOT NULL,
        kaynak TEXT NOT NULL CHECK(kaynak IN ('rdap','whois','dns','tls','coolify','panel')),
        durum TEXT NOT NULL CHECK(durum IN ('tamam','bulunamadi','hata')),
        tarih_turu TEXT CHECK(tarih_turu IS NULL OR tarih_turu IN ('sicil_bitis','tls_bitis')),
        bitis TEXT,
        kayit_sirketi TEXT,
        ns_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(ns_json)),
        a_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(a_json)),
        aaaa_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(aaaa_json)),
        mx_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(mx_json)),
        cname TEXT,
        ip_grubu TEXT,
        hata_kodu TEXT,
        gozlem_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS kesif_gozlemi_son ON kesif_gozlemi(kayitli_alan, kaynak, gozlem_at DESC);
      CREATE INDEX IF NOT EXISTS kesif_gozlemi_fqdn ON kesif_gozlemi(fqdn, kaynak, gozlem_at DESC);
    `);
    return undefined;
  },
};
