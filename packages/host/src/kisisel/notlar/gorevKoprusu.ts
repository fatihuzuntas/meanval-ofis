import type { Db } from '../../db.js';
import type { OrkestraServisi } from '../../orkestrasyon/servis.js';
import type { AtamaGoreviniBul, GorevOlusturucu } from './ata.js';

export function notGorevKoprusuKur(db: Db, olustur: OrkestraServisi['olustur']): {
  gorevOlustur: GorevOlusturucu;
  gorevBul: AtamaGoreviniBul;
} {
  let hazir = false;
  const gorevBul: AtamaGoreviniBul = talepId => {
    if (!hazir) {
      db.tx(() => {
        if (db.get("SELECT 1 FROM pragma_table_info('task') WHERE name = 'not_atama_talep_id'") === undefined) {
          db.exec('ALTER TABLE task ADD COLUMN not_atama_talep_id TEXT');
        }
        db.exec('CREATE UNIQUE INDEX IF NOT EXISTS task_not_atama ON task(not_atama_talep_id) WHERE not_atama_talep_id IS NOT NULL');
      });
      hazir = true;
    }
    return db.get<{ id: string }>('SELECT id FROM task WHERE not_atama_talep_id = ?', talepId)?.id;
  };
  return {
    gorevBul,
    async gorevOlustur(girdi, talepId) {
      const gorevId = gorevBul(talepId);
      if (gorevId !== undefined) return { gorevId };
      try {
        return await olustur(girdi, {
          txIcinde: id => {
            const sonuc = db.run('UPDATE task SET not_atama_talep_id = ? WHERE id = ?', talepId, id);
            if (sonuc.changes !== 1) throw new Error('Atama görevi bulunamadı');
          },
        });
      } catch (hata) {
        const varOlan = gorevBul(talepId);
        if (varOlan !== undefined) return { gorevId: varOlan };
        throw hata;
      }
    },
  };
}
