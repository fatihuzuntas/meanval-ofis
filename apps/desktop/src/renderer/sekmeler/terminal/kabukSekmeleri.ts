// Açık zsh kabuk sekmeleri: Uygulama'da tutulur (görünüm kapansa da kalır); içerik yalnız bellekte.
// Şekil useTerminalSekmeleri ile aynı; büyüt, RC ve soru yok.
import { useCallback, useMemo, useState } from 'react';
import type { TerminalHedef } from '@ofis/contracts';

export interface KabukSekmesi {
  termId: string;
  hedef: TerminalHedef;
  /** Sekme adı (hedef grup etiketinde zaten var): "zsh". */
  baslik: string;
}

export interface KabukSekmeleri {
  readonly liste: readonly KabukSekmesi[];
  readonly secili: string | null;
  /** Panel odağı: her yeni istek terminale klavye odağı verir. */
  readonly odak: number;
  ac(s: KabukSekmesi): void;
  /** Host'ta süren kabukları odak çalmadan ekler (tekilleştirir; seçim yalnız boşsa düşer). */
  ekle(liste: readonly KabukSekmesi[]): void;
  sec(termId: string): void;
  kapat(termId: string): void;
  /** Yeniden açılan kabuk aynı sekmenin yerine geçer. */
  degistir(eskiTermId: string, yeni: KabukSekmesi): void;
}

interface Durum {
  liste: readonly KabukSekmesi[];
  secili: string | null;
  odak: number;
}

export function useKabukSekmeleri(): KabukSekmeleri {
  const [d, setD] = useState<Durum>({ liste: [], secili: null, odak: 0 });
  const ac = useCallback((s: KabukSekmesi) => {
    setD((o) => ({
      ...o, liste: o.liste.some((x) => x.termId === s.termId) ? o.liste : [...o.liste, s], secili: s.termId, odak: o.odak + 1,
    }));
  }, []);
  const ekle = useCallback((yeniler: readonly KabukSekmesi[]) => {
    setD((o) => {
      const eklenecek = yeniler.filter((s, i) => !o.liste.some((x) => x.termId === s.termId) && yeniler.findIndex((y) => y.termId === s.termId) === i);
      if (eklenecek.length === 0) return o;
      return { ...o, liste: [...o.liste, ...eklenecek], secili: o.secili ?? eklenecek[0]?.termId ?? null };
    });
  }, []);
  const sec = useCallback((termId: string) => {
    setD((o) => ({ ...o, secili: termId, odak: o.odak + 1 }));
  }, []);
  const kapat = useCallback((termId: string) => {
    setD((o) => {
      const liste = o.liste.filter((x) => x.termId !== termId);
      return { ...o, liste, secili: o.secili === termId ? (liste.at(-1)?.termId ?? null) : o.secili };
    });
  }, []);
  const degistir = useCallback((eski: string, yeni: KabukSekmesi) => {
    setD((o) => ({
      ...o, liste: o.liste.some((x) => x.termId === eski) ? o.liste.map((x) => (x.termId === eski ? yeni : x)) : [...o.liste, yeni],
      secili: yeni.termId, odak: o.odak + 1,
    }));
  }, []);
  return useMemo(() => ({ ...d, ac, ekle, sec, kapat, degistir }), [d, ac, ekle, sec, kapat, degistir]);
}
