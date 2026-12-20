// Takvim + Google bağlantı RPC'leri (yalnız `ui` rolü). Sonuç şemaları contracts'tan (SONUC_SOZLESMELERI).
import {
  GoogleBaglanParamsSemasi, GoogleKaldirParamsSemasi, TakvimGorevEkleParamsSemasi, TakvimGorevGuncelleParamsSemasi,
  TakvimGorevSilParamsSemasi, TakvimIzinIsteParamsSemasi, TakvimKaynakAyarlaParamsSemasi, TakvimListeParamsSemasi,
  type Metod,
} from '@ofis/contracts';
import { z } from 'zod';
import { GoogleHatasi } from '../../google/oauth.js';
import { GoogleSirHatasi } from '../../google/sirDeposu.js';
import { IpcHatasi, type IpcSunucusu } from '../../ipc/sunucu.js';
import { KasaCozmeHatasi, KasaKilitli } from '../kasa.js';
import { TakvimHatasi } from './depo.js';
import { takvimKayitGorunumu } from './gorunum.js';
import { TakvimKapali, type TakvimServisi } from './servis.js';

const BosParams = z.union([z.strictObject({}), z.undefined(), z.null()]);

function hataCevir(hata: unknown): never {
  if (hata instanceof IpcHatasi) throw hata;
  if (hata instanceof KasaKilitli || hata instanceof KasaCozmeHatasi) throw new IpcHatasi('kasa_kilitli', 'Kişisel kasa kilitli');
  if (hata instanceof TakvimKapali) {
    throw new IpcHatasi('takvim_kapali', 'Takvim kullanılamıyor');
  }
  if (hata instanceof TakvimHatasi) throw new IpcHatasi(hata.kod, hata.message);
  if (hata instanceof GoogleHatasi) throw new IpcHatasi(`google_${hata.kod}`, hata.message);
  if (hata instanceof GoogleSirHatasi) throw new IpcHatasi('google_keychain', 'Google sırrı Keychain’de işlenemedi');
  throw hata;
}

export function takvimMetotlariKaydet(sunucu: IpcSunucusu, servis: TakvimServisi | null): void {
  function kaydet<T>(metod: Metod, sema: z.ZodType<T>, islem: (s: TakvimServisi, p: T) => unknown, kayitModundaKapali = false) {
    sunucu.metotKaydet(metod, async (params) => {
      if (kayitModundaKapali && sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda kullanılamaz');
      const dogru = sema.safeParse(params);
      if (!dogru.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      if (servis === null) throw new IpcHatasi('takvim_kapali', 'Takvim kullanılamıyor');
      try {
        return await islem(servis, dogru.data);
      } catch (hata) {
        return hataCevir(hata);
      }
    }, { roller: ['ui'] });
  }

  // Kayıt modunda `is` dışı kaynağın satırı hiç dönmez (D9 gorunum.ts:85).
  kaydet('takvim.liste', TakvimListeParamsSemasi.optional(), (s, p) => {
    const sonuc = s.liste(p?.gun);
    return sunucu.kayitModu.acik ? takvimKayitGorunumu(sonuc) : sonuc;
  });
  kaydet('takvim.yenile', BosParams, async s => {
    const sonuc = await s.yenile();
    if (!sunucu.kayitModu.acik) return sonuc;
    const isKaynaklari = new Set(takvimKayitGorunumu(s.liste()).kaynaklar.map(k => k.id));
    return { ...sonuc, kaynaklar: sonuc.kaynaklar.filter(k => isKaynaklari.has(k.id)) };
  });
  kaydet('takvim.kaynakAyarla', TakvimKaynakAyarlaParamsSemasi, (s, p) => {
    s.kaynakAyarla(p);
    return { id: p.id, sinif: p.sinif };
  }, true);
  kaydet('takvim.izinIste', TakvimIzinIsteParamsSemasi, async (s, p) => ({ tur: p.tur, durum: await s.izinIste(p.tur) }));
  // Onay sayfası hesap e-postasını gösterir: kayıt modunda açılmaz.
  kaydet('google.baglan', GoogleBaglanParamsSemasi, (s, p) => s.googleBaglan(p?.baglantiId), true);
  kaydet('google.kaldir', GoogleKaldirParamsSemasi, (s, p) => ({ id: p.id, kaldirildi: s.googleKaldir(p.id) }));
  // Google Tasks yazımı: kayıt modunda kapalı (ayar yazımı gibi); 403 → google_yazma_izni.
  kaydet('takvim.gorevEkle', TakvimGorevEkleParamsSemasi, (s, p) => s.gorevEkle(p), true);
  kaydet('takvim.gorevGuncelle', TakvimGorevGuncelleParamsSemasi, (s, p) => s.gorevGuncelle(p), true);
  kaydet('takvim.gorevSil', TakvimGorevSilParamsSemasi, (s, p) => s.gorevSil(p), true);
}
