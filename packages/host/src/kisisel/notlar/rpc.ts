// Not RPC'leri (yalnız `ui` rolü). Sonuç şemaları contracts'tan (SONUC_SOZLESMELERI). Kayıt modunda hepsi kapalı.
import {
  NotAtaOnizleParamsSemasi, NotAtaParamsSemasi, NotKaydetParamsSemasi, NotKopyalaParamsSemasi, NotSilParamsSemasi,
  NotErteleParamsSemasi, NotListeParamsSemasi, NotTamamlaParamsSemasi, type Metod,
} from '@ofis/contracts';
import type { z } from 'zod';
import { IpcHatasi, type IpcSunucusu } from '../../ipc/sunucu.js';
import { KasaCozmeHatasi, KasaKilitli } from '../kasa.js';
import { NotHatasi } from './tipler.js';
import { NotlarKapali, type NotlarServisi } from './servis.js';

function hataCevir(hata: unknown): never {
  if (hata instanceof IpcHatasi) throw hata;
  if (hata instanceof KasaKilitli || hata instanceof KasaCozmeHatasi) throw new IpcHatasi('kasa_kilitli', 'Kişisel kasa kilitli');
  if (hata instanceof NotlarKapali) {
    throw new IpcHatasi('notlar_kapali', 'Notlar kullanılamıyor');
  }
  if (hata instanceof NotHatasi) throw new IpcHatasi(hata.kod, hata.message);
  throw hata;
}

export function notlarMetotlariKaydet(sunucu: IpcSunucusu, servis: NotlarServisi | null): void {
  function kaydet<T>(metod: Metod, sema: z.ZodType<T>, islem: (s: NotlarServisi, p: T) => unknown) {
    sunucu.metotKaydet(metod, async (params) => {
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda notlar kullanılamaz');
      const dogru = sema.safeParse(params);
      if (!dogru.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      if (servis === null) throw new IpcHatasi('notlar_kapali', 'Notlar kullanılamıyor');
      let sonuc: unknown;
      try {
        sonuc = await islem(servis, dogru.data);
      } catch (hata) {
        return hataCevir(hata);
      }
      // Beklerken mod açıldıysa yanıt (not metni) gitmez.
      if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modu değişti');
      return sonuc;
    }, { roller: ['ui'] });
  }

  kaydet('not.liste', NotListeParamsSemasi.optional(), (s, p) => s.liste(p?.durum));
  kaydet('not.kaydet', NotKaydetParamsSemasi, (s, p) => s.kaydet(p));
  kaydet('not.tamamla', NotTamamlaParamsSemasi, (s, p) => s.tamamla(p.id, p.revizyon, p.tamam));
  kaydet('not.ertele', NotErteleParamsSemasi, (s, p) => s.ertele(p.id, p.revizyon, p.vade));
  kaydet('not.kopyala', NotKopyalaParamsSemasi, (s, p) => s.kopyala(p.id));
  kaydet('not.sil', NotSilParamsSemasi, (s, p) => ({ id: p.id, silindi: s.sil(p.id, p.revizyon) }));
  kaydet('not.ataOnizle', NotAtaOnizleParamsSemasi, (s, p) => s.ataOnizle(p));
  kaydet('not.ata', NotAtaParamsSemasi, (s, p) => s.ata(p));
}
