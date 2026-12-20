// Pencere küçültülmüş ya da örtülü (belge gizli) kaldıkça terminal aboneliği askıya alınır: arka plandaki pencere
// ACK geciktirip host'un PTY'yi duraklatmasına yol açmasın. Kısa gizlenmeler (sekme/uygulama geçişi) dokunmaz.
export const ASKI_BEKLEME_MS = 5_000;

/** Belge `bekleme` ms kesintisiz gizli kalınca `askiya(true)`; görünür olunca (askıdaysa) `askiya(false)`. */
export function belgeAskisiniIzle(
  askiya: (askida: boolean) => void, bekleme = ASKI_BEKLEME_MS, belge: Document = document,
): () => void {
  let zaman: ReturnType<typeof setTimeout> | null = null;
  let askida = false;
  const degisti = () => {
    if (belge.visibilityState === 'hidden') {
      if (zaman === null && !askida) {
        zaman = setTimeout(() => {
          zaman = null;
          askida = true;
          askiya(true);
        }, bekleme);
      }
      return;
    }
    if (zaman !== null) clearTimeout(zaman);
    zaman = null;
    if (askida) {
      askida = false;
      askiya(false);
    }
  };
  belge.addEventListener('visibilitychange', degisti);
  degisti();
  return () => {
    belge.removeEventListener('visibilitychange', degisti);
    if (zaman !== null) clearTimeout(zaman);
    zaman = null;
  };
}
