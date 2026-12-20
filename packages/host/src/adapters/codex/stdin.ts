// Codex stdin metni (plan §6.4): Codex CLAUDE.md okumaz; adaptör iş tanımını, ofis kurallarını ve
// proje kökündeki CLAUDE.md'yi (en çok 24 kB) prompt'un başına kendisi ekler. AGENTS.md'yi Codex
// `-C` dizininden zaten kendisi okur; yinelenmesin diye eklenmez.
import { join } from 'node:path';
import type { KosuTanimi } from '@ofis/contracts';
import { basiniOku, PROJE_TALIMAT_SINIRI_BAYT } from '../ortak/projeTalimati.js';

export { basiniOku } from '../ortak/projeTalimati.js';
export const PROJE_KURALI_SINIRI_BAYT = PROJE_TALIMAT_SINIRI_BAYT;

/** İlk koşuda talimat + proje kuralları + prompt; resume'da yalnız prompt (bağlam oturumda). */
export async function stdinHazirla(t: KosuTanimi): Promise<string> {
  if (t.resumeSessionId !== undefined) return t.prompt;
  const parcalar: string[] = [];
  if (t.ekTalimat.trim() !== '') parcalar.push(`<ofis-talimati>\n${t.ekTalimat.trim()}\n</ofis-talimati>`);
  if (t.erisim !== 'aracsiz') {
    const kurallar = await basiniOku(join(t.cwd, 'CLAUDE.md'));
    if (kurallar !== undefined && kurallar.trim() !== '') {
      parcalar.push(`<proje-kurallari kaynak="CLAUDE.md">\n${kurallar.trim()}\n</proje-kurallari>`);
    }
  }
  parcalar.push(t.prompt);
  return parcalar.join('\n\n');
}
