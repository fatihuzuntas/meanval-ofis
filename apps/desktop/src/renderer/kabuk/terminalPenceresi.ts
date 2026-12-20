// Ana pencere: terminaller ayrık pencerede mi; ayırma ve öne getirme köprüsü. Köprü desteklemiyorsa hep ana pencere.
import { useCallback, useEffect, useMemo, useState } from 'react';

export interface TerminalPenceresiKancasi {
  /** Terminaller şu an ayrık pencerede. */
  readonly ayrik: boolean;
  /** Köprü ayrık pencereyi destekliyor (düğme yalnız o zaman gösterilir). */
  readonly destekli: boolean;
  ayir(): void;
  /** Ayrık pencereyi öne getirir; termId verilirse o oturum seçilir. */
  goster(termId?: string): void;
}

export function useTerminalPenceresi(): TerminalPenceresiKancasi {
  const [ayrik, setAyrik] = useState(false);
  const destekli = typeof window.ofis.terminalPenceresi === 'function';
  useEffect(() => window.ofis.terminalPenceresiDurumu?.((d) => setAyrik(d.ayrik)), []);
  const ayir = useCallback(() => { void window.ofis.terminalPenceresi?.('ayir'); }, []);
  const goster = useCallback((termId?: string) => {
    void (termId === undefined ? window.ofis.terminalPenceresi?.('goster') : window.ofis.terminalPenceresi?.('goster', termId));
  }, []);
  return useMemo(() => ({ ayrik, destekli, ayir, goster }), [ayrik, destekli, ayir, goster]);
}
