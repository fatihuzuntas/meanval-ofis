// Paketli kurum amblemi (yalnız Meanval): Vite `?inline` ile gömülü veri dizgesi; CSP gereği URL olarak kullanılmaz.
// Diğer kurum amblemleri paketlenmez; `sahne.amblem` RPC'siyle ofis.yaml dizinindeki amblemler/ klasöründen gelir.
import meanvalVeri from './meanval.png?inline';

export const AMBLEM_ANAHTARLARI = ['meanval'] as const;
export type AmblemAnahtari = (typeof AMBLEM_ANAHTARLARI)[number];

const HAM_VERILER: ReadonlyMap<string, string> = new Map([
  ['meanval', meanvalVeri],
]);

function base64Coz(veriUrl: string): Uint8Array<ArrayBuffer> {
  const virgul = veriUrl.indexOf(',');
  const ham = virgul >= 0 ? veriUrl.slice(virgul + 1) : veriUrl;
  const ikili = atob(ham);
  const baytlar = new Uint8Array(ikili.length);
  for (let i = 0; i < ikili.length; i++) {
    baytlar[i] = ikili.charCodeAt(i);
  }
  return baytlar;
}

/** Bilinen amblem anahtarının PNG baytlarını çözer; bilinmeyen anahtarda `null` döner. */
export function amblemBaytlari(anahtar: string): Uint8Array<ArrayBuffer> | null {
  const veri = HAM_VERILER.get(anahtar);
  if (veri === undefined) return null;
  return base64Coz(veri);
}
