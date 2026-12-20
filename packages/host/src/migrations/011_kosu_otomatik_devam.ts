import type { Migration } from './index.js';

/**
 * Limit sonrası tıklamasız açılan devam koşusunun kalıcı işareti `run.auto_resume` (1 otomatik, 0 değil).
 * Göç öncesi satırlar NULL (bilinmiyor) kalır; ilk okumada eski `kosular/<runId>/otomatik-devam`
 * dosyasından doldurulur (orkestrasyon/devam.ts). Göç senkron ve dosya sistemine dokunmaz.
 */
export const kosuOtomatikDevam011: Migration = {
  surum: 11,
  ad: '011_kosu_otomatik_devam',
  uygula(db) {
    const sutunlar = db.all<{ name: string }>('PRAGMA table_info(run)');
    if (!sutunlar.some(({ name }) => name === 'auto_resume')) {
      db.exec('ALTER TABLE run ADD COLUMN auto_resume INTEGER CHECK(auto_resume IS NULL OR auto_resume IN (0, 1))');
    }
    return undefined;
  },
};
