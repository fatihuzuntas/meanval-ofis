// agy sağlayıcı tablosu girdisi (plan §6.1, §6.5; spike S3).
// saglayicilar.ts yalnız agyGirdisi'ni import eder.
import { mutlakBin, type SaglayiciGirdisi } from '../ortak/saglayiciTipi.js';
import { agyArgumanlari, oturumIdDogrula } from './argumanlar.js';
import { agySatirAyristir } from './olayAyristir.js';

export const agyGirdisi: SaglayiciGirdisi = {
  id: 'agy',
  homeEnv: null,
  bin: runtime => mutlakBin(runtime, 'agy'),
  headlessArgs: t => agyArgumanlari(t),
  resumeArgs: t => {
    if (t.resumeSessionId === undefined) {
      throw new Error('agy resumeArgs için resumeSessionId zorunludur');
    }
    return agyArgumanlari(t, { conversationId: oturumIdDogrula(t.resumeSessionId) });
  },
  parseEvent: agySatirAyristir,
};
