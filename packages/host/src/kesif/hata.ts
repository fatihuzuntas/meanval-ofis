import type { KesifHataKodu } from '@ofis/contracts';

const MESAJLAR: Readonly<Record<KesifHataKodu, string>> = {
  kayit_modu: 'Kayıt modunda keşif listesi düzenlenemez',
  gecersiz_alan: 'Geçerli bir alan adı değil',
  alan_var: 'Alan adı zaten izleniyor',
  alan_yok: 'Alan adı izleme listesinde yok',
  alan_siniri: 'Elle izlenen alan adı sınırına ulaşıldı',
};

export class KesifHatasi extends Error {
  constructor(readonly kod: KesifHataKodu) {
    super(MESAJLAR[kod]);
    this.name = 'KesifHatasi';
  }
}
