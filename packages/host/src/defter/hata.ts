import type { DefterHataKodu } from '@ofis/contracts';

const MESAJLAR: Readonly<Record<DefterHataKodu, string>> = {
  kayit_modu: 'Kayıt modunda defter düzenlenemez',
  proje_yok: 'Proje bulunamadı',
  bulunamadi: 'Defter girdisi bulunamadı',
  revizyon_degisti: 'Girdi başka bir yerde değişmiş; listeyi yenile',
  panel_yok: 'Coolify paneli yapılandırmada yok',
};

export class DefterHatasi extends Error {
  constructor(readonly kod: DefterHataKodu) {
    super(MESAJLAR[kod]);
    this.name = 'DefterHatasi';
  }
}
