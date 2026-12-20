// Sağlayıcı tablosu: komut satırı kuran TEK yer (plan §6.1). Girdiler `adapters/<id>/tablo.ts`'tedir.
import type { SaglayiciGirdisi, CliSaglayiciId } from './adapters/ortak/saglayiciTipi.js';
import { agyGirdisi } from './adapters/agy/tablo.js';
import { claudeGirdisi } from './adapters/claude/tablo.js';
import { codexGirdisi } from './adapters/codex/tablo.js';

export type { AyrismisOlay, CliSaglayiciId, RuntimeBinleri, SaglayiciGirdisi } from './adapters/ortak/saglayiciTipi.js';
export { mutlakBin } from './adapters/ortak/saglayiciTipi.js';

export const SAGLAYICILAR: Readonly<Record<CliSaglayiciId, SaglayiciGirdisi>> = {
  claude: claudeGirdisi,
  codex: codexGirdisi,
  agy: agyGirdisi,
};
