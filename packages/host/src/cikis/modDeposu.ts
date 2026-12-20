// Kayıt modunun ofis.db'deki kalıcı kaydı (002_kayit_modu). Bozuk satır okunamaz sayılır;
// KayitModu her durumda kapalı açılır, kayıttan yalnız revizyonu kullanır.
import type { Db } from '../db.js';
import type { ModAnligi, ModDeposu } from './kayitModu.js';

interface Satir {
  acik: unknown;
  rev: unknown;
}

export function dbModDeposu(db: Db): ModDeposu {
  return {
    oku(): ModAnligi | null {
      const satir = db.get<Satir>('SELECT acik, rev FROM kayit_modu WHERE id = 1');
      if (satir === undefined) return null;
      const { acik, rev } = satir;
      if ((acik !== 0 && acik !== 1) || typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 0) {
        throw new Error('kayit_modu satırı bozuk');
      }
      return { acik: acik === 1, rev };
    },
    yaz({ acik, rev }: ModAnligi): void {
      db.run(
        'INSERT INTO kayit_modu(id, acik, rev) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET acik = excluded.acik, rev = excluded.rev',
        acik ? 1 : 0,
        rev,
      );
    },
  };
}
