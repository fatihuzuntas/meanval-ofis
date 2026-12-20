// Abonelik bölümü kapalılığı (canlı 5 bulgu 7): host bir kez `abonelik_kapali` dediyse aynı bağlantı (istemci)
// boyunca hatırlanır; fatura formu sekme/kurum değişiminde baştan gizli kalır. Yapılandırma değişince unutulur.
// Canlı 6 madde 7: ilk açılışta ve yapılandırma değişince salt okuma `abonelik.durum` yoklanır; eski host metodu
// tanımazsa (hata) bilinen durum korunur, kapalılık kaydette öğrenilir.
import { useEffect, useSyncExternalStore } from 'react';
import { AbonelikDurumuSemasi } from '@ofis/contracts';
import type { OlayDeposu } from '../durum/olayDeposu.js';
import type { RpcIstemcisi } from '../durum/istemci.js';

const UNUTTURAN_OLAYLAR: ReadonlySet<string> = new Set(['config.degisti', 'config.onayBekliyor']);
const kapalilar = new WeakSet<RpcIstemcisi>();
const dinleyiciler = new Set<() => void>();

function bildir(): void {
  for (const d of dinleyiciler) d();
}

export function abonelikKapaliOgren(istemci: RpcIstemcisi): void {
  if (kapalilar.has(istemci)) return;
  kapalilar.add(istemci);
  bildir();
}

const yoklananlar = new WeakSet<RpcIstemcisi>();

function yokla(istemci: RpcIstemcisi): void {
  yoklananlar.add(istemci);
  void istemci.cagir('abonelik.durum', {}, AbonelikDurumuSemasi).then((s) => {
    if (s?.ok !== true) return;
    if (!s.veri.etkin) abonelikKapaliOgren(istemci);
    else if (kapalilar.delete(istemci)) bildir();
  }, () => undefined);
}

function abone(d: () => void): () => void {
  dinleyiciler.add(d);
  return () => void dinleyiciler.delete(d);
}

export function useAbonelikKapali(istemci: RpcIstemcisi, olaylar: OlayDeposu): boolean {
  useEffect(() => {
    if (!yoklananlar.has(istemci)) yokla(istemci);
    return olaylar.dinle((o) => {
      if (!UNUTTURAN_OLAYLAR.has(o.type)) return;
      if (kapalilar.delete(istemci)) bildir();
      yokla(istemci);
    });
  }, [istemci, olaylar]);
  return useSyncExternalStore(abone, () => kapalilar.has(istemci));
}
