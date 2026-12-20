// Telefondan verilmiş `ozel` görevin sonuç özeti: ekli görev `ozel` olur ve `done.rapor` DB'ye boş yazılır
// (orkestrasyon/kosu.ts HASSAS_BOS_ALANLAR); özet koşunun rapor.md dosyasının son `### Rapor` bölümünden okunur.
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { Db } from '../db.js';
import { temizMetin } from '../telegram/yetkili.js';

/** Kapatılırsa özel telefon işinde telefona yalnız durum gider. */
export const OZEL_OZET_GONDER = { acik: true };

const OKUMA_BAYT = 64 * 1024;
const KOSU = '\n## Koşu ';
const BASLIK = '\n### Rapor\n\n';
const ALINTI = 2000;

async function sonunuOku(yol: string): Promise<string | null> {
  try {
    const dosya = await open(yol, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const bilgi = await dosya.stat();
      if (!bilgi.isFile()) return null;
      const boyut = Math.min(bilgi.size, OKUMA_BAYT);
      const tampon = Buffer.alloc(boyut);
      const { bytesRead } = await dosya.read(tampon, 0, boyut, bilgi.size - boyut);
      return tampon.subarray(0, bytesRead).toString('utf8');
    } finally {
      await dosya.close();
    }
  } catch {
    return null;
  }
}

/** Hassas (ozel/finans) görevin DB özeti boştur; eski `is` koşusunun `done.rapor`'u da özet sayılmaz. */
export function ozelGorevMu(db: Db, gorevId: string): boolean {
  const g = db.get<{ h: string }>('SELECT sensitivity AS h FROM task WHERE id = ?', gorevId);
  return g !== undefined && g.h !== 'is';
}

/**
 * Yalnız telefon kaynaklı (mobil_is bağlı) `ozel` görev; finans ve `is` görevde null. Son koşu bölümünün (rapor.ts
 * `## Koşu`) ilk `### Rapor` başlığından sonrası alınır: ajan metnindeki aynı başlık özeti kesmez.
 */
export async function ozelRaporAlintisi(db: Db, gorevId: string): Promise<string | null> {
  if (!OZEL_OZET_GONDER.acik) return null;
  const g = db.get<{ v: number }>(`SELECT 1 AS v FROM task t JOIN mobil_is m ON m.gorev_id = t.id
    WHERE t.id = ? AND t.sensitivity = 'ozel'`, gorevId);
  if (g === undefined) return null;
  const r = db.get<{ yol: string | null }>(`SELECT r.report_path AS yol FROM run r JOIN step s ON s.id = r.step_id
    WHERE s.task_id = ? ORDER BY r.rowid DESC LIMIT 1`, gorevId);
  if (r?.yol === undefined || r.yol === null || r.yol === '') return null;
  const metin = await sonunuOku(r.yol);
  if (metin === null) return null;
  const bolum = metin.lastIndexOf(KOSU);
  const i = bolum < 0 ? -1 : metin.indexOf(BASLIK, bolum);
  if (i < 0) return null;
  const govde = metin.slice(i + BASLIK.length).trim();
  if (govde === '' || govde === '_(rapor metni yok)_') return null;
  return temizMetin(govde, ALINTI);
}
