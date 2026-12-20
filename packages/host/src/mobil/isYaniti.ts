// Bitmiş göreve telefondan yanıtın ortak yolu (isler.ts'ten çıkarıldı): bayat denetimi, ek çözme, orkestra
// `gorev.yanitla` ve hata eşlemesi. Telefon işi (IsKoprusu) ve masaüstü görevi (MasaIsleri) kullanır.
import type { GorevYanitlaParams, KosuBaslatmaSonucu } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';
import { isEkleriCoz, type IsEkDeposu } from './isEkleri.js';

export interface IsYanitiSecenekleri {
  db: Db;
  /** Bitmiş göreve yanıt (orkestra `gorev.yanitla`); yoksa telefondan yanıt desteklenmez. */
  yanitla: ((p: GorevYanitlaParams) => Promise<KosuBaslatmaSonucu>) | null;
  ekler: IsEkDeposu | null;
  log: (satir: string) => void;
}

/** Görevin son koşu değişimi (başlama ya da bitiş; bayat istek denetimi); başlamış koşu yoksa null. */
export function sonKosuDegisimi(db: Db, gorevId: string): number | null {
  return db.get<{ t: number | null }>(
    'SELECT MAX(COALESCE(r.ended_at, r.started_at)) AS t FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ?', gorevId)?.t ?? null;
}

/** Kurtarılmaz: yarım kalırsa `belirsiz` (çift koşu olmasın). Tamamsa `gorevId` döner. */
export async function isYaniti(s: IsYanitiSecenekleri,
  p: { gorevId: string; metin: string; ekler?: readonly string[] | undefined; gordu?: number | undefined },
  b: IslemBaglami): Promise<IslemSonucu> {
  if (s.yanitla === null) return { durum: 'ret', kod: 'desteklenmiyor' };
  // Bayat yanıt: sen yazdıktan (ya da gördüğün sonuçtan) sonra görev (ör. masaüstünden) yeniden çalıştıysa ya da
  // bittiyse yanıt başka bir soruya gitmesin.
  const son = sonKosuDegisimi(s.db, p.gorevId);
  if (son !== null && (son > b.zaman || (p.gordu !== undefined && son > p.gordu))) {
    return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Sen yazdıktan sonra görev yeniden çalıştı; yanıtını son sonuca göre yeniden yaz.' };
  }
  const ekler = p.ekler === undefined ? null : isEkleriCoz(s.ekler, p.ekler);
  if (ekler !== null && 'ret' in ekler) return ekler.ret;
  try {
    await s.yanitla({ gorevId: p.gorevId, mesaj: p.metin, ...(ekler === null ? {} : { ekler: ekler.ids }) });
  } catch (hata) {
    const { kod, message } = hata as { kod?: unknown; message?: unknown };
    if (kod === 'gorev_yok') return { durum: 'ret', kod: 'gorev_yok' };
    // Orkestra kapıları (sürüyor, oturum yok, hesap/kota) kuyruğa almadan reddeder: sabit Türkçe metin gider.
    if (typeof kod === 'string') {
      return { durum: 'ret', kod: 'surdurulemez', ...(typeof message === 'string' ? { mesaj: message.slice(0, 300) } : {}) };
    }
    s.log('mobil köprü: yanıt sürdürülemedi');
    return { durum: 'belirsiz', kod: 'belirsiz' };
  }
  return { durum: 'tamam', gorevId: p.gorevId };
}
