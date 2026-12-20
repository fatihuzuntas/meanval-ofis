// Çalışan iş tanımı: `calisanlar/<id>/CLAUDE.md` koşu talimatına eklenir. Sağlayıcı cwd'deki
// CLAUDE.md'yi zaten yüklüyorsa (projesiz rol) çift gömülmez. Dosya yoksa hiçbir şey eklenmez.
import type { KosuTanimi } from '@ofis/contracts';
import { basename, dirname, join } from 'node:path';
import { basiniOku } from '../adapters/ortak/projeTalimati.js';

export const IS_TANIMI_SINIRI_BAYT = 8 * 1024;

export interface IsTanimiProfili {
  saglayici: string;
  claude?: { ayarlar?: 'varsayilan' | 'yalin' | undefined } | undefined;
}

/** Sağlayıcı cwd'deki CLAUDE.md'yi kendisi yüklüyor mu (adaptör/profil kuralları). */
export function cwdTalimatiYuklu(t: KosuTanimi, p: IsTanimiProfili): boolean {
  if (p.saglayici === 'agy') return true;
  if (p.saglayici === 'codex') return t.erisim !== 'aracsiz';
  if (p.saglayici === 'claude') return t.erisim === 'tam' && p.claude?.ayarlar !== 'yalin';
  return false;
}

/** Tanımdaki dizinlerden çalışan klasörü (`.../calisanlar/<calisanId>`); aynı adla biten proje kökünü gölgelemesin diye ek dizinler önce. */
export function calisanKlasoruBul(t: KosuTanimi): string | null {
  return [...t.ekDizinler, t.cwd]
    .find((d) => basename(d) === t.calisanId && basename(dirname(d)) === 'calisanlar') ?? null;
}

export async function calisanIsTanimi(t: KosuTanimi, p: IsTanimiProfili): Promise<string | null> {
  const klasor = calisanKlasoruBul(t);
  if (klasor === null) return null;
  if (klasor === t.cwd && cwdTalimatiYuklu(t, p)) return null;
  const metin = (await basiniOku(join(klasor, 'CLAUDE.md'), IS_TANIMI_SINIRI_BAYT))?.trim();
  if (metin === undefined || metin === '') return null;
  return `<calisan-is-tanimi>\n${metin}\n</calisan-is-tanimi>`;
}
