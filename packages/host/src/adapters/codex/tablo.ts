// Codex sağlayıcı tablosu girdisi (plan §6.1, §6.4). Komut satırı yalnız burada ve argumanlar.ts'te kurulur.
import { mutlakBin, type SaglayiciGirdisi } from '../ortak/saglayiciTipi.js';
import { headlessArgumanlari, resumeArgumanlari } from './argumanlar.js';
import { codexSatiriAyristir } from './ayristir.js';

export const codexGirdisi: SaglayiciGirdisi = {
  id: 'codex',
  homeEnv: 'CODEX_HOME',
  bin: runtime => mutlakBin(runtime, 'codex'),
  // Varsayılan hesap profili; ek hesap/şema seçenekleri adaptörde verilir.
  headlessArgs: t => headlessArgumanlari(t),
  resumeArgs: t => resumeArgumanlari(t),
  parseEvent: satir => codexSatiriAyristir(satir),
};
