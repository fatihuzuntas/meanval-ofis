// agy prompt ve talimat hazırlayıcı (plan §6.5, spike S3 §1/§3/§7/§8).
// AGENTS.md agy tarafından kendiliğinden okunur; CLAUDE.md okunmaz, en çok 24 kB olarak gömülür.
import { join, resolve } from 'node:path';
import type { KosuTanimi } from '@ofis/contracts';
import { basiniOku, PROJE_TALIMAT_SINIRI_BAYT } from '../ortak/projeTalimati.js';

export { PROJE_TALIMAT_SINIRI_BAYT } from '../ortak/projeTalimati.js';
const KISALTMA_NOTU = '\n...[24 kB sınırında kesildi]';

export interface TalimatSecenekleri {
  /** S3 §7: AGENTS.md kendiliğinden okunduğu için varsayılan false (çift gömülmez). */
  agentsMdGom?: boolean;
  /** En çok okunacak proje talimatı bayt sınırı (varsayılan 24 kB). */
  sinirBayt?: number;
}

/** UTF-8 karakter ortasında bölmeden metni en çok `sinirBayt` bayta indirger. */
export function utf8Sinirla(metin: string, sinirBayt: number): { metin: string; kesildi: boolean } {
  const tampon = Buffer.from(metin, 'utf8');
  if (tampon.length <= sinirBayt) return { metin, kesildi: false };
  const notBayt = Buffer.byteLength(KISALTMA_NOTU, 'utf8');
  const hedef = Math.max(0, sinirBayt - notBayt);
  let bitis = hedef;
  // Devam baytlarını (10xxxxxx) geri sararak geçerli UTF-8 karakter sınırında dur.
  while (bitis > 0 && (tampon[bitis]! & 0xc0) === 0x80) bitis -= 1;
  return { metin: `${tampon.subarray(0, bitis).toString('utf8')}${KISALTMA_NOTU}`, kesildi: true };
}

/**
 * Proje kökündeki `CLAUDE.md` (ve istenirse `AGENTS.md`) içeriğini en çok 24 kB olarak okur.
 * S3 §7: agy `AGENTS.md`'yi kendiliğinden okuduğu için varsayılan yalnız `CLAUDE.md` gömülür.
 */
export async function projeTalimatiOku(cwd: string, sec: TalimatSecenekleri = {}): Promise<string> {
  const sinir = sec.sinirBayt ?? PROJE_TALIMAT_SINIRI_BAYT;
  const bolumler: string[] = [];
  const claudeMd = await basiniOku(join(cwd, 'CLAUDE.md'), sinir);
  if (claudeMd !== undefined && claudeMd.trim().length > 0) {
    bolumler.push(`## Proje Talimatı (CLAUDE.md)\n${claudeMd.trim()}`);
  }
  if (sec.agentsMdGom === true) {
    const agentsMd = await basiniOku(join(cwd, 'AGENTS.md'), sinir);
    if (agentsMd !== undefined && agentsMd.trim().length > 0) {
      bolumler.push(`## Proje Talimatı (AGENTS.md)\n${agentsMd.trim()}`);
    }
  }
  if (bolumler.length === 0) return '';
  return utf8Sinirla(bolumler.join('\n\n'), sinir).metin;
}

const AGY_ORTAM_NOTU = [
  'Kural: Commit ve PR metnine hiçbir AI atfı (Co-Authored-By, Gemini, Google, Antigravity vb.) ekleme.',
  'Not: read_file/edit_file/write_file araçları yalnız mutlak yol kabul eder.',
  'Not: Yerel git commit `.git/index.lock` sandbox hatası verirse BypassSandbox ile yeniden dene; dış eylem reddedilirse raporun "Onay bekleyenler" bölümüne ofis-oneri yaz.',
].join('\n');

/** Görev prompt'unun başına mutlak kök, ekTalimat, proje CLAUDE.md ve agy kurallarını ekler. */
export function promptHazirla(t: KosuTanimi, projeTalimati: string): string {
  const parcalar: string[] = [`Proje kökü (mutlak yol): ${resolve(t.cwd)}`, AGY_ORTAM_NOTU];
  if (t.ekTalimat.trim().length > 0) parcalar.push(t.ekTalimat.trim());
  if (projeTalimati.trim().length > 0) parcalar.push(projeTalimati.trim());
  parcalar.push(t.prompt);
  return parcalar.join('\n\n');
}

/**
 * S3 §1: `--input-format stream-json` için tek girdi satırı.
 * Düz string `message` agy tarafından reddedilir; `{event:"user", message:{content}}` gerekir.
 */
export function stdinSatiriOlustur(icerik: string): string {
  return `${JSON.stringify({ event: 'user', message: { content: icerik } })}\n`;
}
