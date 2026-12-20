// Kurum bilgisi: ofis kökündeki isteğe bağlı `kurumlar/<kurumId>/BILGI.md` koşu talimatına eklenir.
// Kurumun sesi ve hedef kitlesi buradan gelir; dosya yoksa ya da kişiselse hiçbir şey eklenmez.
import type { KosuTanimi } from '@ofis/contracts';
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { basiniOku } from '../adapters/ortak/projeTalimati.js';
import { calisanKlasoruBul } from './isTanimi.js';

export const KURUM_BILGISI_SINIRI_BAYT = 4 * 1024;

// Yol kaçışını önler: yalnız düz klasör adı.
const KURUM_DESENI = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Ofis kökü (ofis.yaml dizini) verilmezse çalışan klasöründen (`<kök>/calisanlar/<id>`) türetilir. */
export async function kurumBilgisi(t: KosuTanimi, kurumId: string | null, ofisKoku?: string): Promise<string | null> {
  if (kurumId === null || kurumId === 'kisisel' || !KURUM_DESENI.test(kurumId)) return null;
  const klasor = ofisKoku === undefined ? calisanKlasoruBul(t) : null;
  const kok = ofisKoku ?? (klasor === null ? null : dirname(dirname(klasor)));
  if (kok === null) return null;
  const kurumKlasoru = join(kok, 'kurumlar', kurumId);
  // Kurum klasörü sembolik bağsa başka kurumun bilgisi okunmasın.
  const bilgi = await lstat(kurumKlasoru).catch(() => null);
  if (bilgi === null || !bilgi.isDirectory()) return null;
  const metin = (await basiniOku(join(kurumKlasoru, 'BILGI.md'), KURUM_BILGISI_SINIRI_BAYT))?.trim();
  if (metin === undefined || metin === '') return null;
  return `<kurum-bilgisi>\n${metin}\n</kurum-bilgisi>`;
}
