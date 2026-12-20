// Yerleşik özellik yoklaması (D6 m3.ts:185, plan §23.2): prompt göndermeyen CLI kanıtı. Yalnız
// `yetenek.yokla` (elle ya da ekran açılışında 24 sa kuralıyla) çalışır; açılışta süreç yok.
// Üç sağlayıcı: `--version`, `--help`, `codex features list`, `agy plugin list --json`, `agy mcp list`
// ve yerel yapılandırma/beceri dizinleri (yetenek/cliYoklama.ts). Prompt asla gönderilmez.
import { homedir } from 'node:os';
import type { YetenekSaglayici } from '@ofis/contracts';
import type { RuntimeBinleri } from '../adapters/ortak/saglayiciTipi.js';
import { surecOrtami } from '../surec/ortam.js';
import { varsayilanCalistirici, type KomutCalistirici } from '../surec/gozlem.js';
import { agyYokla, claudeYokla, codexBayraklari, codexYokla, type CliYoklamaOrtami } from '../yetenek/cliYoklama.js';
import type { OzellikSonucu, OzellikYoklayici } from '../yetenek/probe.js';
import { SAGLAYICILAR } from '../saglayicilar.js';

/** `codex features list` çıktısından etkin katalog anahtarları. */
export function codexOzellikleriAyristir(cikti: string): string[] {
  return [...codexBayraklari(cikti)].flatMap(([anahtar, acik]) => (acik ? [anahtar] : []));
}

const YOKLAYICILAR: Record<YetenekSaglayici, (bin: string, o: CliYoklamaOrtami) => Promise<OzellikSonucu | null>> = {
  codex: codexYokla, claude: claudeYokla, agy: agyYokla,
};

export function ozellikYoklayiciKur(
  runtime: RuntimeBinleri | null,
  calistir: KomutCalistirici = varsayilanCalistirici(surecOrtami(process.env), 15_000),
  home: string = homedir(),
): OzellikYoklayici {
  return async (saglayici: YetenekSaglayici): Promise<OzellikSonucu | null> => {
    if (runtime === null) return null;
    let bin: string;
    try {
      bin = SAGLAYICILAR[saglayici].bin(runtime);
    } catch {
      return null;
    }
    return YOKLAYICILAR[saglayici](bin, { calistir, home }).catch(() => null);
  };
}
