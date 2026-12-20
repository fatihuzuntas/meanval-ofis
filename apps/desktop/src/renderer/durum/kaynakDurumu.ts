// Yerel kaynak durumu (bellek, disk, host RSS, PTY duraklama): belge görünürken 30 sn'de bir `kaynak.durum`
// yoklanır, gizliyken durur. Ana pencere ve ayrık terminal penceresi kökte bir kez çağırır, bağlamla dağıtır.
import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from 'react';
import { KaynakDurumSonucuSemasi, type KaynakDurumSonucu, type KaynakKademesi } from '@ofis/contracts';
import type { RpcIstemcisi } from './istemci.js';

export const KAYNAK_YOKLAMA_MS = 30_000;

/** Bağlantı yoksa ya da host yanıt vermediyse null. */
export function useKaynakDurumu(istemci: RpcIstemcisi, bagli: boolean): KaynakDurumSonucu | null {
  const [durum, setDurum] = useState<KaynakDurumSonucu | null>(null);
  useEffect(() => {
    if (!bagli) return;
    let iptal = false;
    let zaman: ReturnType<typeof setInterval> | null = null;
    const oku = () => {
      void istemci.cagir('kaynak.durum', {}, KaynakDurumSonucuSemasi).then((s) => {
        if (!iptal && s !== null) setDurum(s.ok ? s.veri : null);
      });
    };
    const ayarla = () => {
      const gorunur = document.visibilityState === 'visible';
      if (gorunur && zaman === null) {
        oku();
        zaman = setInterval(oku, KAYNAK_YOKLAMA_MS);
      } else if (!gorunur && zaman !== null) {
        clearInterval(zaman);
        zaman = null;
      }
    };
    ayarla();
    document.addEventListener('visibilitychange', ayarla);
    return () => {
      iptal = true;
      if (zaman !== null) clearInterval(zaman);
      document.removeEventListener('visibilitychange', ayarla);
    };
  }, [istemci, bagli]);
  return bagli ? durum : null;
}

/** Kökün yokladığı son durum (her yoklamada yeni nesne: yalnız şerit ve ayrıntı okur); sağlayıcı yoksa null. */
export const KaynakBaglami = createContext<KaynakDurumSonucu | null>(null);
/** Yalnız bellek kademesi: değer ilkel olduğundan tüketiciler (panel, onay) yalnız kademe değişince çizilir. */
export const BellekKademeBaglami = createContext<KaynakKademesi>('normal');

export function useKaynak(): KaynakDurumSonucu | null {
  return useContext(KaynakBaglami);
}

export function useBellekKademesi(): KaynakKademesi {
  return useContext(BellekKademeBaglami);
}

/** Bilinmiyorsa normal sayılır. */
export function bellekKademesi(d: KaynakDurumSonucu | null): KaynakKademesi {
  return d?.bellek.kademe ?? 'normal';
}

/**
 * Ana ve ayrık pencere kökü: yoklamayı yapar, iki bağlamı sağlar. Durum burada tutulur; kök her yoklamada yeniden
 * çizilmez (`children` aynı öğe), yalnız bağlam tüketicileri çizilir.
 */
export function KaynakSaglayici({ istemci, bagli, children }: { istemci: RpcIstemcisi; bagli: boolean; children: ReactNode }) {
  const durum = useKaynakDurumu(istemci, bagli);
  return createElement(KaynakBaglami.Provider, { value: durum },
    createElement(BellekKademeBaglami.Provider, { value: bellekKademesi(durum) }, children));
}

/** Bellek baskısında yeni xterm'ler daha kısa geçmişle açılır. */
export const SCROLLBACK_NORMAL = 10_000;
export const SCROLLBACK_DAR = 2_000;

export function scrollbackSec(kademe: KaynakKademesi): number {
  return kademe === 'normal' ? SCROLLBACK_NORMAL : SCROLLBACK_DAR;
}
