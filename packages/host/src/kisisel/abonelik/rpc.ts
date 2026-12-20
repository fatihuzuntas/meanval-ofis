import {
  AbonelikBaglaParamsSemasi, AbonelikKaydetParamsSemasi, AbonelikOdendiParamsSemasi, AbonelikSilParamsSemasi,
  type AbonelikYazimSonucu, type Metod,
} from '@ofis/contracts';
import type { z } from 'zod';
import { IpcHatasi, type IpcSunucusu } from '../../ipc/sunucu.js';
import { KasaKilitli, type Kasa } from '../kasa.js';
import { AbonelikHatasi, type AbonelikDeposu } from './depo.js';

export interface AbonelikRpcSecenekleri {
  kasa: Kasa | null;
  kurumEtkinMi: (kimlik: string) => boolean;
  /** ofis.yaml `abonelik` bölümü kapalı mı (kasa kilidinden önce denetlenir; canlı tur 3). */
  abonelikKapali?: () => boolean;
  simdi?: () => number;
}

export function abonelikMetotlariKaydet(sunucu: IpcSunucusu, sec?: AbonelikRpcSecenekleri): void {
  function kaydet<T>(metod: Metod, sema: z.ZodType<T>, islem: (depo: AbonelikDeposu, params: T) => AbonelikYazimSonucu) {
    sunucu.metotKaydet(metod, (params) => {
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda abonelik düzenlenemez');
      const dogru = sema.safeParse(params);
      if (!dogru.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      if (sec?.abonelikKapali?.() === true) throw new IpcHatasi('abonelik_kapali', 'Abonelik bölümü kapalı (ofis.yaml)');
      if (sec?.kasa?.durum !== 'acik') throw new IpcHatasi('kasa_kilitli', 'Kişisel kasa kullanılamıyor');
      try {
        return islem(sec.kasa.abonelik(), dogru.data);
      } catch (hata) {
        if (hata instanceof AbonelikHatasi) throw new IpcHatasi(hata.kod, hata.message);
        if (hata instanceof KasaKilitli) throw new IpcHatasi('kasa_kilitli', 'Kişisel kasa kullanılamıyor');
        throw hata;
      }
    }, { roller: ['ui'] });
  }

  kaydet('abonelik.kaydet', AbonelikKaydetParamsSemasi, (depo, p) => {
    if (sec?.kurumEtkinMi(p.kurum) !== true) throw new IpcHatasi('kurum_yok', 'Etkin kurum bulunamadı');
    return depo.kaydet(p);
  });
  kaydet('abonelik.sil', AbonelikSilParamsSemasi, (depo, p) => depo.sil(p.id));
  kaydet('abonelik.odendi', AbonelikOdendiParamsSemasi, (depo, p) => depo.odendi(p, (sec?.simdi ?? Date.now)()));
  kaydet('abonelik.bagla', AbonelikBaglaParamsSemasi, (depo, p) => depo.bagla(p));
  // Salt okuma (canlı 6 madde 7): kasa ve kayıt modundan bağımsız; yalnız bölümün açık olup olmadığını söyler.
  sunucu.metotKaydet('abonelik.durum', () => ({ etkin: sec?.abonelikKapali?.() !== true }), { roller: ['ui'] });
}
