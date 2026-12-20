// Platform ve tam ekran durumunu `<html>` özniteliğine yazar; kabuk.css trafik ışığı boşluğunu buna göre verir.
import type { OfisKoprusu } from '../../ortak/kopru.js';

/** `data-platform` (ör. `darwin`) ve `data-tam-ekran` (`evet`/`hayir`) kurar; dönen fonksiyon dinlemeyi bırakır. */
export function pencereDurumuKur(kopru: OfisKoprusu | undefined, kok: HTMLElement = document.documentElement): () => void {
  if (kopru === undefined) return () => undefined;
  if (typeof kopru.platform === 'string' && kopru.platform !== '') kok.dataset['platform'] = kopru.platform;
  const birak = kopru.pencereDurumu?.((durum) => {
    kok.dataset['tamEkran'] = durum.tamEkran ? 'evet' : 'hayir';
  });
  return birak ?? (() => undefined);
}
