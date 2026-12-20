// Profil komutunu çalıştırılabilir satıra çevirir; sağlayıcı süreci başlatmayı reddeder (plan §5.3 değişmez).
import type { CalistirProfili } from '@ofis/contracts';

/** Bu modül hiçbir sağlayıcı (AI) CLI'ını başlatmaz (M2 kabul 12). */
const SAGLAYICI_IKILILERI = new Set(['claude', 'codex', 'agy', 'gemini', 'antigravity', 'claude-code']);

export class SaglayiciKomutuHatasi extends Error {
  constructor() {
    super('ÇALIŞTIR sağlayıcı (AI) CLI süreci başlatmaz');
    this.name = 'SaglayiciKomutuHatasi';
  }
}

/** Komut satırında bir sağlayıcı CLI'ı komut olarak geçiyor mu (kabaca; kabuk ayırıcılarına göre). */
export function saglayiciKomutuMu(komut: string): boolean {
  for (const parca of komut.split(/[\s;&|()`<>]+|\$\(/)) {
    const ad = parca.replace(/^['"]+|['"]+$/g, '').split('/').pop() ?? '';
    if (SAGLAYICI_IKILILERI.has(ad.toLowerCase())) return true;
  }
  return false;
}

/**
 * `{PORT}` yer tutucusunu doldurur; yoksa ve profil bir port bayrağı tanımlıyorsa bayrağı sona
 * ekler (`npm run` ise araya `--`). Portsuz profilde komut olduğu gibi kalır.
 */
export function komutHazirla(profil: CalistirProfili, port: number | null): string {
  if (port === null) return profil.komut.replaceAll('{PORT}', '');
  if (profil.komut.includes('{PORT}')) return profil.komut.replaceAll('{PORT}', String(port));
  const arg = profil.port?.arg;
  if (arg === undefined || profil.port?.sabit === true) return profil.komut;
  const sonParca = profil.komut.split('&&').pop()?.trim() ?? '';
  const npm = /^npm run \S+$/.test(sonParca);
  return `${profil.komut}${npm ? ' --' : ''} ${arg} ${port}`;
}
