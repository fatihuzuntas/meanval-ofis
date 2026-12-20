// OrkestraServisi köprüsü: rutin görevini kapılara tabi başlatır. `yineDeCalistir` HİÇ verilmez:
// Claude ofisDur ve günlük tavan eşiğinde başlamaz (IpcHatasi ofis_dur / gunluk_tavan fırlar).
// Görev satırları ile tetik kaydı (`calisti` + görev kimliği) TEK işlemde yazılır (D7 servis.ts:82):
// çökmede ya ikisi birden vardır ya hiçbiri; telafi kartı aynı işi ikinci kez açamaz.
import { RUTIN_HATA_KODLARI as K } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { RutinBaslatma, RutinBaslatici } from './servis.js';

interface GorevBaslatan {
  olustur(
    p: { calisanId: string; prompt: string; projeId?: string }, ek: { txIcinde?: (gorevId: string) => void },
  ): Promise<{ gorevId: string }>;
}

/**
 * Rutin istemi: yapılandırmadaki `istem` varsa o; yoksa sabit şablon (iş tanımı çalışanın talimatındadır).
 * Kabul ölçütü varsa sona bir kez eklenir; yoksa metin aynen kalır.
 */
export function rutinIstemi(g: RutinBaslatma): string {
  const govde = g.istem !== undefined
    ? `Rutin görevi "${g.rutinId}".\n\n${g.istem}\n\nKısa bir rapor ver; dış eylem gerekirse onay kartı iste.`
    : `Rutin görevi "${g.rutinId}". Çalışma talimatındaki bu rutin işini yap ve kısa bir rapor ver; dış eylem gerekirse onay kartı iste.`;
  if (g.kabulOlcutu === undefined) return govde;
  return `${govde}\n\nKabul ölçütü: ${g.kabulOlcutu}\nRaporda bu ölçütün karşılanıp karşılanmadığını açıkça yaz.`;
}

export function orkestraRutinBaslaticisi(servis: GorevBaslatan, db: Db): RutinBaslatici {
  return async (g) => {
    const p = { calisanId: g.calisanId, prompt: rutinIstemi(g), ...(g.projeId === undefined ? {} : { projeId: g.projeId }) };
    const s = await servis.olustur(p, {
      txIcinde: (gorevId) => {
        // Tetik hâlâ sahiplenilmiş ve görevsizse bağlanır; değilse işlem geri alınır (çift görev yok).
        const bag = db.run(`UPDATE routine_fire SET outcome = 'calisti', task_id = ?
          WHERE routine_id = ? AND scheduled_for = ? AND outcome = 'bekliyor' AND task_id IS NULL`, gorevId, g.rutinId, g.zaman);
        if (bag.changes !== 1) throw new IpcHatasi(K.telafiYok, 'Tetik başka bir görevle bağlandı');
        db.run("UPDATE task SET source = 'rutin' WHERE id = ?", gorevId);
      },
    });
    return { gorevId: s.gorevId };
  };
}
