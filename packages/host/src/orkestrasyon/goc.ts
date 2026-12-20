// Göç 007 (M3 kabul 18): koşunun yetenek profili sabitlenir — `run.capability_profile_json`.
// LEAD'E NOT: migrations/index.ts kaydı lead'indir (006'dan sonra). Kayıtsızken depo sütunu atlar,
// profil `kosular/<runId>/profil.json` dosyasında ve `config_hash` içinde yine sabittir.
import type { Migration } from '../migrations/index.js';

export const orkestra007: Migration = {
  surum: 7,
  ad: '007_m3_orkestra',
  uygula(db) {
    db.exec(`
      ALTER TABLE run ADD COLUMN capability_profile_json TEXT
        CHECK(capability_profile_json IS NULL OR json_valid(capability_profile_json));
      CREATE INDEX IF NOT EXISTS run_durum ON run(status);
      CREATE INDEX IF NOT EXISTS run_adim ON run(step_id, attempt);
    `);
    return undefined;
  },
};
