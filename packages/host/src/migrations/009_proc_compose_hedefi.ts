import type { Migration } from './index.js';

/**
 * Bulgu 5: compose profilinin başlatıldığı hedef (dizin + genel bayraklar: -f/-p/...) `proc` ile
 * saklanır; Durdur güncel profilden değil bu kayıttan `compose stop` üretir. NULL: eski kayıt
 * ya da compose olmayan profil.
 */
export const procComposeHedefi009: Migration = {
  surum: 9,
  ad: '009_proc_compose_hedefi',
  uygula(db) {
    const sutunlar = db.all<{ name: string }>('PRAGMA table_info(proc)');
    if (!sutunlar.some(({ name }) => name === 'compose_target')) db.exec('ALTER TABLE proc ADD COLUMN compose_target TEXT');
    return undefined;
  },
};
