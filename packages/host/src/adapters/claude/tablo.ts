import { mutlakBin, type SaglayiciGirdisi } from '../ortak/saglayiciTipi.js';
import { ClaudeOlayEsleyici } from './olay.js';

export const claudeGirdisi: SaglayiciGirdisi = {
  id: 'claude',
  homeEnv: 'CLAUDE_CONFIG_DIR',
  bin: runtime => mutlakBin(runtime, 'claude'),
  headlessArgs() {
    throw new Error('Claude koşuları Agent SDK ile başlatılır.');
  },
  resumeArgs(t) {
    if (!t.resumeSessionId || !/^[a-z0-9][a-z0-9_-]*$/i.test(t.resumeSessionId)) {
      throw new Error('Geçerli Claude oturum kimliği gerekli.');
    }
    return ['--resume', t.resumeSessionId];
  },
  parseEvent(satir) {
    let ham: unknown;
    try {
      ham = JSON.parse(satir) as unknown;
    } catch {
      return [];
    }
    const esleyici = new ClaudeOlayEsleyici();
    const olaylar = esleyici.esle(ham);
    const { sessionId } = esleyici;
    return olaylar.map(govde => ({ govde, ...(sessionId === undefined ? {} : { sessionId }) }));
  },
};
