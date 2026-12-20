// M13 compose port eşlemesi (plan §5.2): çalışan compose servislerinin GERÇEK yayın portları.
// Yalnız `docker compose ps --format json` (salt okuma); up/down/stop/port yeniden eşleme yok.
// Dosya adı kabuğa konumsal argümanla geçer (enjeksiyon yok); çıktıdan yalnız servis/port alanları alınır.
import { resolve } from 'node:path';
import type { CalistirProfili, ComposePortEslemesi } from '@ofis/contracts';
import type { KomutCalistirici } from '../surec/gozlem.js';
import { composePortlari } from './compose.js';

const SERVIS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const EN_COK = 128;

function port(deger: unknown): number | null {
  return typeof deger === 'number' && Number.isInteger(deger) && deger > 0 && deger < 65536 ? deger : null;
}

function kayit(deger: unknown): Record<string, unknown> | null {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger) ? deger as Record<string, unknown> : null;
}

/** Hem JSON dizi (eski compose) hem satır başına JSON (yeni compose) biçimini okur. */
function nesneler(cikti: string): unknown[] | null {
  const metin = cikti.trim();
  if (metin === '') return [];
  try {
    const tek: unknown = JSON.parse(metin);
    return Array.isArray(tek) ? tek : [tek];
  } catch {
    try {
      return metin.split('\n').filter(s => s.trim() !== '').map(s => JSON.parse(s) as unknown);
    } catch {
      return null;
    }
  }
}

/** `docker compose ps --format json` çıktısını eşlemelere çevirir; bozuk çıktıda null. */
export function composePsAyristir(cikti: string, dosyaPortlari: readonly number[]): ComposePortEslemesi[] | null {
  const liste = nesneler(cikti);
  if (liste === null) return null;
  const sonuc: ComposePortEslemesi[] = [];
  const gorulen = new Set<string>();
  for (const oge of liste) {
    const k = kayit(oge);
    const servis = k?.['Service'];
    if (k === null || typeof servis !== 'string' || !SERVIS.test(servis) || !Array.isArray(k['Publishers'])) continue;
    for (const ham of k['Publishers']) {
      const p = kayit(ham);
      const hedefPort = port(p?.['TargetPort']);
      if (p === null || hedefPort === null) continue;
      const yayinPort = port(p['PublishedPort']);
      const protokol = p['Protocol'] === 'udp' ? 'udp' : 'tcp';
      // IPv4/IPv6 için aynı eşleme iki kez gelir; tekilleştirilir.
      const anahtar = `${servis}:${hedefPort}:${String(yayinPort)}:${protokol}`;
      if (gorulen.has(anahtar) || sonuc.length >= EN_COK) continue;
      gorulen.add(anahtar);
      sonuc.push({ servis, hedefPort, yayinPort, protokol, dosyaylaAyni: yayinPort === null ? null : dosyaPortlari.includes(yayinPort) });
    }
  }
  return sonuc.sort((a, b) => a.servis.localeCompare(b.servis) || a.hedefPort - b.hedefPort);
}

/** Profilin compose dosyası için gerçek eşleme; okunamazsa null. */
export async function composeCalisanPortlari(kabuk: KomutCalistirici, kok: string, profil: CalistirProfili):
  Promise<ComposePortEslemesi[] | null> {
  const dosya = /-f\s+(\S+)/.exec(profil.komut)?.[1];
  if (dosya === undefined || dosya.startsWith('-')) return null;
  const cwd = resolve(kok, profil.cwd ?? '.');
  const r = await kabuk('/bin/zsh', ['-lc', 'docker compose -f "$1" ps --format json', 'zsh', dosya], cwd);
  if (r.kod !== 0) return null;
  return composePsAyristir(r.cikti, await composePortlari(resolve(cwd, dosya)));
}
