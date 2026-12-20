import type { Migration } from './index.js';

/**
 * Yansımanın kesit şema sürümü (`schema_version`). Netleştirme yazımı yalnız açıkça `2` olan yansımada
 * önizleme açar; boş v1 kesitinde satır olmadığından sürüm satırlardan çıkarılamaz. Eski kurulumda NULL kalır,
 * sonraki eşitleme yazar.
 */
export const kesitSurumu020: Migration = {
  surum: 20,
  ad: '020_kesit_surumu',
  uygula(db) {
    db.exec('ALTER TABLE yansima_durumu ADD COLUMN kesit_surumu INTEGER;');
  },
};
