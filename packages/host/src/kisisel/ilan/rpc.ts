// İş ilanı RPC'leri (yalnız `ui` rolü). Sonuç şemaları contracts'tan (SONUC_SOZLESMELERI). Kayıt modunda hepsi kapalı.
import {
  IlanErteleParamsSemasi, IlanIsaretleParamsSemasi, IlanListeParamsSemasi, type Metod,
} from '@ofis/contracts';
import { z } from 'zod';
import { IpcHatasi, type IpcSunucusu } from '../../ipc/sunucu.js';
import { KasaCozmeHatasi, KasaKilitli } from '../kasa.js';
import { IlanHatasi, type IlanServisi } from './servis.js';

const Bos = z.strictObject({});

function hataCevir(hata: unknown): never {
  if (hata instanceof IpcHatasi) throw hata;
  if (hata instanceof KasaKilitli || hata instanceof KasaCozmeHatasi) throw new IpcHatasi('kasa_kilitli', 'Kişisel kasa kilitli');
  if (hata instanceof IlanHatasi) throw new IpcHatasi(hata.kod, hata.message);
  throw hata;
}

export function ilanMetotlariKaydet(sunucu: IpcSunucusu, servis: IlanServisi | null): void {
  function kaydet<T>(metod: Metod, sema: z.ZodType<T>, islem: (s: IlanServisi, p: T) => unknown) {
    sunucu.metotKaydet(metod, async (params) => {
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda iş ilanları kullanılamaz');
      const dogru = sema.safeParse(params ?? {});
      if (!dogru.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      if (servis === null) throw new IpcHatasi('ilan_kapali', 'İş ilanı takibi kullanılamıyor');
      let sonuc: unknown;
      try {
        sonuc = await islem(servis, dogru.data);
      } catch (hata) {
        return hataCevir(hata);
      }
      // Beklerken mod açıldıysa yanıt (ilan başlığı, adres) gitmez.
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modu değişti');
      return sonuc;
    }, { roller: ['ui'] });
  }

  kaydet('ilan.durum', Bos, (s) => s.durum());
  kaydet('ilan.liste', IlanListeParamsSemasi, (s, p) => s.liste(p.durum));
  kaydet('ilan.baslat', Bos, (s) => s.baslat());
  kaydet('ilan.ertele', IlanErteleParamsSemasi, (s, p) => s.ertele(p.kip));
  kaydet('ilan.isaretle', IlanIsaretleParamsSemasi, (s, p) => s.isaretle(p.anahtar, p.durum));
}
