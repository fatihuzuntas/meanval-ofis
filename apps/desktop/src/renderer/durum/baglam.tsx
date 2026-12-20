// Panel durumunun ortak bağlamı: RPC istemcisi, kayıt modu, kurum seçimi, olay tamponu.
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { KurumBilgisi } from '../ortak/kurumlar.js';
import type { OlayDeposu } from './olayDeposu.js';
import { hataMetni, type RpcIstemcisi, type Sonuc } from './istemci.js';

export interface OfisBaglami {
  readonly istemci: RpcIstemcisi;
  readonly olaylar: OlayDeposu;
  readonly kayitModu: boolean;
  /**
   * `kayitModu` güncel modRev için host'tan doğrulandı mı. Revizyon değiştiği karede (kilit efektinden önce) false;
   * görev akışı bu karede içerik çizmez. Verilmezse doğrulanmış sayılır (test bağlamları).
   */
  readonly modDogrulandi?: boolean;
  readonly kurum: string;
  readonly kurumlar: readonly KurumBilgisi[];
  secKurum(id: string): void;
  kurumBildir(id: string, ad?: string): void;
}

export const OfisBaglamiNesnesi = createContext<OfisBaglami | null>(null);

export function useOfis(): OfisBaglami {
  const b = useContext(OfisBaglamiNesnesi);
  if (b === null) throw new Error('OfisBaglamiNesnesi sağlayıcısı yok');
  return b;
}

/** Kayıt modu revizyonu: artınca bileşenler eski veriyi bırakıp yeniden yükler. */
export function useModRev(istemci: RpcIstemcisi): number {
  const [rev, setRev] = useState(istemci.modRev);
  useEffect(() => istemci.modRevDinle(setRev), [istemci]);
  return rev;
}

export function useOlaySurumu(olaylar: OlayDeposu): number {
  return useSyncExternalStore(olaylar.surumAbonesi, () => olaylar.surum);
}

export interface VeriDurumu<T> {
  veri: T | null;
  hata: string | null;
  /** Ham host kodu (metne eklenmez; bileşen kapalı modül gibi durumları bununla ayırır). */
  hataKodu: string | null;
  yukleniyor: boolean;
  yenile(): void;
}

/**
 * Sunucu verisi yükleyici. `etkin` false iken çağırmaz. Kayıt modu revizyonu değişince
 * eski veri hemen atılır (gerçek adlar ekranda kalmaz) ve yeniden yüklenir.
 * `sifirla` verilirse değeri değişince veri, hata ve hataKodu da ilk çizimde temizlenir.
 */
export function useVeri<T>(
  yukle: () => Promise<Sonuc<T> | null>,
  anahtar: string,
  etkin = true,
  sifirla?: string,
): VeriDurumu<T> {
  const { istemci } = useOfis();
  const modRev = useModRev(istemci);
  const [veri, setVeri] = useState<T | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [hataKodu, setHataKodu] = useState<string | null>(null);
  const [yukleniyor, setYukleniyor] = useState(false);
  const [sayac, setSayac] = useState(0);
  const [gorulenRev, setGorulenRev] = useState(modRev);
  const [gorulenSifirla, setGorulenSifirla] = useState(sifirla);

  if (gorulenRev !== modRev) {
    setGorulenRev(modRev);
    setVeri(null);
  }

  // İsteğe bağlı sıfırlama anahtarı: değişince ilk çizimde eski veri/hata görünmez (efekt eski isteği zaten iptal eder).
  if (gorulenSifirla !== sifirla) {
    setGorulenSifirla(sifirla);
    setVeri(null);
    setHata(null);
    setHataKodu(null);
    setYukleniyor(false);
  }

  useEffect(() => {
    if (!etkin) return;
    let iptal = false;
    setYukleniyor(true);
    void yukle().then((s) => {
      if (iptal || s === null) return;
      setYukleniyor(false);
      if (s.ok) {
        setVeri(s.veri);
        setHata(null);
        setHataKodu(null);
      } else {
        setHata(hataMetni(s));
        setHataKodu(s.kod);
      }
    });
    return () => {
      iptal = true;
    };
    // `yukle` her render yeni kimlik alır; yeniden yükleme anahtar, revizyon ve sayaçla tetiklenir.
  }, [anahtar, etkin, modRev, sayac]);

  return { veri, hata, hataKodu, yukleniyor, yenile: () => setSayac((n) => n + 1) };
}
