import type { Migration } from './index.js';

/**
 * Meanval Cep kurtarma (mobil-uygulama §11): teslim edilen ama bitmemiş yeniden yürütülebilir işlemin şifreli
 * zarfı (`zarf_json`, sonuçlanınca silinir) ve PIN oturumu denetimini geçtiği bilgisi (`yetkili`).
 */
export const mobilKurtarma013: Migration = {
  surum: 13,
  ad: '013_mobil_kurtarma',
  uygula(db) {
    db.exec(`
      ALTER TABLE mobil_gelen ADD COLUMN zarf_json TEXT;
      ALTER TABLE mobil_gelen ADD COLUMN yetkili INTEGER NOT NULL DEFAULT 0;
    `);
    return undefined;
  },
};
