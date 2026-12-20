// React bağlamı: CepIstemcisi'ni ve durum anlığını bileşenlere verir; gezinme yardımcıları.
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import type { CepAnlik } from '../cekirdek/durum.js';
import type { CepIstemcisi } from './CepIstemcisi.js';

export type EkranAdi =
  | 'bugun'
  | 'isver'
  | 'gorevler'
  | 'soru'
  | 'daha'
  | 'projeler'
  | 'onaylar'
  | 'ortamlar'
  | 'ayarlar';

/** İş ver formunun ön doldurması (soru yanıtı ya da projeden). */
export type IsTaslagi = { metin: string; projeId?: string; kaynak: 'elle' | 'soru' };

export type Gezinme = {
  ekran: EkranAdi;
  git(e: EkranAdi, taslak?: IsTaslagi): void;
  taslak: IsTaslagi | null;
  /** Derin bağlantıyla gelen görev; Görevler ekranı okuyunca `odakTemizle` ile silinir. */
  odakGorev?: string | null;
  odakTemizle?(): void;
};

export type TarayiciYuzeyi = {
  /** Bildirim izni (desteklenmiyorsa 'desteklenmiyor'). */
  bildirimIzni(): NotificationPermission | 'desteklenmiyor';
  bildirimIzniIste(): Promise<NotificationPermission | 'desteklenmiyor'>;
  /** Service worker kaydının push yöneticisi ve yerel bildirim gösterimi. */
  swKaydi(): Promise<ServiceWorkerRegistration | null>;
};

type BaglamDegeri = { istemci: CepIstemcisi; gezinme: Gezinme; tarayici: TarayiciYuzeyi };

const Baglam = createContext<BaglamDegeri | null>(null);

export function CepSaglayici(p: BaglamDegeri & { children: ReactNode }): ReactElement {
  const { children, ...deger } = p;
  return <Baglam.Provider value={deger}>{children}</Baglam.Provider>;
}

function useBaglam(): BaglamDegeri {
  const d = useContext(Baglam);
  if (d === null) throw new Error('CepSaglayici yok');
  return d;
}

export function useIstemci(): CepIstemcisi {
  return useBaglam().istemci;
}

export function useGezinme(): Gezinme {
  return useBaglam().gezinme;
}

export function useTarayici(): TarayiciYuzeyi {
  return useBaglam().tarayici;
}

export function useAnlik(): CepAnlik {
  const { durum } = useBaglam().istemci;
  return useSyncExternalStore(durum.abone, durum.anlik);
}

/** Dakikalık tazelik ve geri sayımlar için yerel saat (varsayılan 30 sn). */
export function useSimdi(aralikMs = 30_000): number {
  const [simdi, setSimdi] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setSimdi(Date.now()), aralikMs);
    return () => clearInterval(id);
  }, [aralikMs]);
  return simdi;
}

/** Varsayılan tarayıcı yüzeyi. */
export function tarayiciYuzeyi(): TarayiciYuzeyi {
  return {
    bildirimIzni: () => (typeof Notification === 'undefined' ? 'desteklenmiyor' : Notification.permission),
    bildirimIzniIste: async () => (typeof Notification === 'undefined' ? 'desteklenmiyor' : Notification.requestPermission()),
    swKaydi: async () => {
      if (!('serviceWorker' in navigator)) return null;
      try {
        return (await navigator.serviceWorker.getRegistration('/')) ?? null;
      } catch {
        return null;
      }
    },
  };
}
