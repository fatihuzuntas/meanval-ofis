// Amblem dokuları tembel yüklenir (astra bulgu 8): PNG baytlarını taşıyan modül (dom/amblem.ts + varlik/amblem) Vite'ta
// ayrı parçadır ve yalnız kayıt modu kapalıyken, doku gerçekten istendiğinde import edilir. Kayıt modunda açılış bu
// parçayı hiç istemez; CSP değişmez (parça aynı kökenden betik olarak yüklenir).
import { AmblemAnahtariSemasi, SahneAmblemSonucuSemasi } from '@ofis/contracts';
import type { Texture } from 'three';
import type { RpcIstemcisi } from '../../durum/istemci.js';
import type { UzakAmblemKaynagi } from './amblem.js';

/** `AmblemDokusuUretici` + paketli olmayan anahtarlar için isteğe bağlı host kaynağı. */
export type UzakliAmblemUretici = (
  anahtarlar: readonly string[], kayitModu: boolean, sinyal?: AbortSignal, uzak?: UzakAmblemKaynagi,
) => Promise<ReadonlyMap<string, Texture>>;

export interface AmblemModulu {
  readonly amblemDokulariUret: UzakliAmblemUretici;
}

function base64Coz(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const ikili = atob(b64);
    const bayt = new Uint8Array(ikili.length);
    for (let i = 0; i < ikili.length; i++) bayt[i] = ikili.charCodeAt(i);
    return bayt;
  } catch {
    return null;
  }
}

/**
 * Host `sahne.amblem` kaynağı: anahtar başına eşzamanlı istekler tekilleştirilir, yalnız BAŞARILI baytlar önbelleğe
 * alınır. Geçersiz anahtar, RPC hatası, kopuk bağlantı ya da dosya yoksa null döner (nötr amblem çizilir) ve
 * sonraki istekte yeniden denenir. Önbellek kaynak ömrüdür: bağlantı/mod revizyonunda çağıran yeni kaynak kurar.
 */
export function uzakAmblemKaynagiKur(istemci: RpcIstemcisi): UzakAmblemKaynagi {
  const basarili = new Map<string, Uint8Array<ArrayBuffer>>();
  const suren = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>();
  return (anahtar) => {
    const kayitli = basarili.get(anahtar);
    if (kayitli) return Promise.resolve(kayitli);
    const zatenSuren = suren.get(anahtar);
    if (zatenSuren) return zatenSuren;
    const istek = (async (): Promise<Uint8Array<ArrayBuffer> | null> => {
      try {
        if (!AmblemAnahtariSemasi.safeParse(anahtar).success) return null;
        const s = await istemci.cagir('sahne.amblem', { anahtar }, SahneAmblemSonucuSemasi);
        const bayt = s !== null && s.ok && s.veri.png !== null ? base64Coz(s.veri.png) : null;
        if (bayt !== null) basarili.set(anahtar, bayt);
        return bayt;
      } catch {
        return null;
      }
    })();
    suren.set(anahtar, istek);
    void istek.finally(() => suren.delete(anahtar));
    return istek;
  };
}

const iptalMi = (sinyal: AbortSignal | undefined): boolean => sinyal?.aborted === true;

/** Kayıt ve iptal denetimi modül yüklenmeden önce ve sonra yapılır; test sahte yükleyici verir. */
export function amblemYukleyici(yukle: () => Promise<AmblemModulu>): UzakliAmblemUretici {
  return async (anahtarlar, kayitModu, sinyal, uzak) => {
    if (kayitModu || anahtarlar.length === 0 || iptalMi(sinyal)) return new Map();
    const m = await yukle();
    if (iptalMi(sinyal)) return new Map();
    return m.amblemDokulariUret(anahtarlar, kayitModu, sinyal, uzak);
  };
}

export const amblemDokulariYukle: UzakliAmblemUretici = amblemYukleyici(() => import('./amblem.js'));
