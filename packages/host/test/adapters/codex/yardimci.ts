// Codex adaptör testleri için ortak yardımcılar (fixture okuma, sahte-cli senaryosu, tanım).
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KosuOlayi, KosuTanimi } from '@ofis/contracts';
import { Normalizer } from '../../../src/adapters/ortak/normalizer.js';
import { CodexAkisi } from '../../../src/adapters/codex/akis.js';

export const FIXTURE_DIZINI = fileURLToPath(new URL('../../../../../fixtures/providers/codex/', import.meta.url));
export const SAHTE_CODEX = fileURLToPath(new URL('../../../../../tools/sahte-cli/bin/codex', import.meta.url));
export const SAHTE_APP_SERVER = fileURLToPath(new URL('./sahteAppServer.mjs', import.meta.url));

export async function fixtureSatirlari(ad: string): Promise<string[]> {
  const metin = await readFile(join(FIXTURE_DIZINI, ad), 'utf8');
  return metin.split('\n').filter(s => s.trim() !== '');
}

/** Fixture satırlarını sahte-cli senaryosuna çevirir: stdin okunur, satırlar basılır, `kod` ile çıkılır. */
export async function senaryoYaz(dizin: string, ad: string, satirlar: readonly string[], son: object = { t: 'cikis', kod: 0 }): Promise<string> {
  const adimlar = [{ t: 'stdinOku' }, ...satirlar.map(veri => ({ t: 'stdout', veri })), son];
  const yol = join(dizin, `${ad}.senaryo.jsonl`);
  await writeFile(yol, adimlar.map(a => JSON.stringify(a)).join('\n'));
  return yol;
}

export function tanim(ek: Partial<KosuTanimi> = {}): KosuTanimi {
  return {
    runId: 'run-codex-1', calisanId: 'calisan-1', hesapId: 'codex-ana',
    cwd: '/tmp/proje', ekDizinler: ['/tmp/calisan'], model: 'gpt-6.1-terra',
    erisim: 'tam', kalkan: true, prompt: 'görev metni', ekTalimat: 'ofis kuralları',
    tavan: { maxTurns: 10, zamanAsimiDk: 5 },
    ...ek,
  };
}

/** Fixture satırlarını akıştan geçirir; yayılan olayları döndürür. */
export function akistanGecir(satirlar: readonly string[]): { olaylar: KosuOlayi[]; akis: CodexAkisi } {
  const olaylar: KosuOlayi[] = [];
  const normalizer = new Normalizer({ provider: 'codex', accountId: 'codex-ana', runId: 'run-1', simdi: () => 1 });
  const akis = new CodexAkisi(normalizer, o => olaylar.push(o));
  for (const s of satirlar) akis.satir(s);
  return { olaylar, akis };
}
