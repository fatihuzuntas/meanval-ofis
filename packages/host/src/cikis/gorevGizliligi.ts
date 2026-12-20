// Kayıt modu görev süzgeci (v4 §26.2, §28.2 madde 5): `task.sensitivity` `ozel`/`finans` olan görevin
// görev, adım, koşu, onay ve eylem olayları Görevler ve Canlı akışta hiç satır oluşturmaz. Olay görev,
// koşu ya da adım kimliğiyle görevine çözülür. Hassasiyet yalnız yükselir (ekli yanıt `is` → `ozel`): önbelleğe
// yalnız hassas sonuç girer, `is` her olayda yeniden okunur.
import type { Db } from '../db.js';

type Hassasiyet = 'is' | 'ozel' | 'finans';
const ONBELLEK_SINIRI = 2000;

function kimlik(olay: Readonly<Record<string, unknown>>, alan: string): string | undefined {
  const d = olay[alan];
  return typeof d === 'string' && d.length > 0 ? d : undefined;
}

export function gorevGizliligiKur(db: Db): (olay: Readonly<Record<string, unknown>>) => boolean {
  const onbellek = new Map<string, Hassasiyet>();
  const hatirla = (anahtar: string, h: Hassasiyet | undefined): Hassasiyet | undefined => {
    if (h === undefined || h === 'is') return h;
    if (onbellek.size >= ONBELLEK_SINIRI) onbellek.clear();
    onbellek.set(anahtar, h);
    return h;
  };
  const coz = (anahtar: string, sql: string, deger: string): Hassasiyet | undefined => {
    const var_ = onbellek.get(anahtar);
    if (var_ !== undefined) return var_;
    return hatirla(anahtar, db.get<{ h: Hassasiyet }>(sql, deger)?.h);
  };
  return (olay) => {
    const gorevId = kimlik(olay, 'gorevId');
    const runId = kimlik(olay, 'runId');
    const adimId = kimlik(olay, 'adimId');
    const h = (gorevId === undefined ? undefined : coz(`g:${gorevId}`, 'SELECT sensitivity AS h FROM task WHERE id = ?', gorevId))
      ?? (runId === undefined ? undefined : coz(`r:${runId}`,
        'SELECT t.sensitivity AS h FROM run r JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id WHERE r.id = ?', runId))
      ?? (adimId === undefined ? undefined : coz(`a:${adimId}`,
        'SELECT t.sensitivity AS h FROM step s JOIN task t ON t.id = s.task_id WHERE s.id = ?', adimId));
    return h !== undefined && h !== 'is';
  };
}
