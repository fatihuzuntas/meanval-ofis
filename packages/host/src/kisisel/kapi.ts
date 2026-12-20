// Ham sınıflı alanların çıkış kapısı. Nötr metinler kaynağında üretilir.
import { cikisaIzinVarMi, type Cikis, type GizlilikSinifi } from '@ofis/contracts';

export type KisiselCikis = Cikis | 'outbox' | 'raw';

export class CikisEngellendi extends Error {
  constructor() {
    super('Alan sınıfı bu çıkışa kapalı');
    this.name = 'CikisEngellendi';
  }
}

export function cikisKapisi<T>(sinif: GizlilikSinifi, cikis: KisiselCikis, deger: T): T {
  // Kişisel outbox yükünde opak kimlik ayrı oluşturulur.
  const izinli = cikis === 'outbox' || cikis === 'raw'
    ? sinif === 'is'
    : cikisaIzinVarMi(sinif, cikis);
  if (!izinli) throw new CikisEngellendi();
  const gorulen = new WeakSet<object>();
  function denetle(alan: unknown): void {
    if (alan === null || typeof alan !== 'object' || gorulen.has(alan)) return;
    gorulen.add(alan);
    if ('sinif' in alan) {
      const etiket = alan.sinif;
      const gecerli = cikis === 'outbox' || cikis === 'raw'
        ? etiket === 'is'
        : cikisaIzinVarMi(etiket, cikis);
      if (!gecerli) throw new CikisEngellendi();
    }
    for (const alt of Object.values(alan)) denetle(alt);
  }
  denetle(deger);
  return deger;
}
