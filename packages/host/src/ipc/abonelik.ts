// Tek `olay.abone` aboneliği: geçmiş + canlı yayın, imleç yalnız teslim edilen olayla ilerler.
// Çerçeve süzülemezse (kayıt modu açık + sözlük yok ya da süzgeç hatası) abonelik DURAKLAR:
// o olay ve sonrakiler verilmez (sıra korunur), imleç ilerlemez. Mod ya da sözlük değişince son
// teslim edilen olaydan sonrası yeniden oynatılır; abone sessiz boşluk görmez.
import type { KayitliOlay } from '@ofis/contracts';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Yayinci } from '../olayYazici.js';
import type { OlayGonderimi } from './tipler.js';

export interface AbonelikSecenekleri {
  yayinci: Yayinci;
  kayitModu: KayitModu;
  afterEventId: number;
  gonder: (olay: KayitliOlay) => OlayGonderimi;
}

export interface Abonelik {
  /** Aboneliği bitirir (tekrar çağrılabilir). */
  iptal(): void;
  /** Süzülemeyen çerçeve yüzünden bekliyor mu. */
  readonly duraklatildi: boolean;
  /** Aboneye en son teslim edilen olay kimliği. */
  readonly sonTeslim: number;
}

export function abonelikBaslat(sec: AbonelikSecenekleri): Abonelik {
  let sonTeslim = sec.afterEventId;
  let duraklatildi = false;
  let bitti = false;
  let cik: (() => void) | null = null;

  const durdur = (): void => {
    const c = cik;
    cik = null;
    c?.();
  };

  const baslat = (): void => {
    if (bitti) return;
    durdur();
    duraklatildi = false;
    let etkin = true;
    let bagli = false;
    // Yayıncı geçmişi `abone` içinde senkron oynatabilir: o sırada çıkış fonksiyonu henüz yoktur,
    // yalnız bayrak düşer; `abone` dönünce bırakılır.
    const yerel = sec.yayinci.abone(sonTeslim, (olay) => {
      if (!etkin || bitti) return;
      const sonuc = sec.gonder(olay);
      if (sonuc === 'gonderildi' || sonuc === 'atlandi') {
        sonTeslim = olay.id;
        return;
      }
      etkin = false;
      duraklatildi = sonuc === 'suzulemedi';
      if (bagli) durdur();
    });
    if (etkin && !bitti) {
      cik = yerel;
      bagli = true;
    } else {
      yerel();
    }
  };

  const birak = sec.kayitModu.degisince(() => {
    if (duraklatildi && !bitti) baslat();
  });
  baslat();

  return {
    iptal() {
      if (bitti) return;
      bitti = true;
      birak();
      durdur();
    },
    get duraklatildi() {
      return duraklatildi;
    },
    get sonTeslim() {
      return sonTeslim;
    },
  };
}
