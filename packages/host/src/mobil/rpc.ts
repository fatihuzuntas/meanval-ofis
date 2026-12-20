// Masaüstü Telefon kartı RPC'leri (mobil-uygulama §14): yalnız `ui` rolü; sonuç sözleşmesi MOBIL_SEMALARI
// (serbest ad yok, adIcermez). Kayıt modunda yalnız `mobil.durum` ve `mobil.cihazIptal` açıktır. Köprü
// kapalıyken de metotlar kayıtlıdır; eşleme metotları `mobil_kapali` döner.
import {
  MOBIL_KAYIT_MODUNDA_ACIK, MOBIL_SEMALARI, type Metod, type MobilMetodu, type SonucSozlesmesi,
} from '@ofis/contracts';
import type { z } from 'zod';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { MobilAnahtarHatasi } from './anahtarlar.js';
import { MobilHatasi } from './esleme.js';

export interface MobilKayitSunucusu {
  metotKaydet(ad: Metod, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof MOBIL_SEMALARI;
type Params<M extends MobilMetodu> = z.infer<Semalar[M]['params']>;
type Sonuc<M extends MobilMetodu> = z.infer<Semalar[M]['sonuc']>;
export type MobilRpcServisi = { [M in MobilMetodu]: (p: Params<M>) => Sonuc<M> | Promise<Sonuc<M>> };

const MESAJ: Record<string, string> = {
  mobil_kapali: 'Telefon uygulaması (Meanval) kapalı (ofis.yaml mobil.etkin)',
  anahtar_yok: 'Mac mobil anahtarı yok',
  role_bagli_degil: 'Röleye bağlı değil',
  esleme_suruyor: 'Süren bir eşleme onay bekliyor',
  esleme_yok: 'Eşleme bulunamadı',
  sas_uyusmuyor: 'Doğrulama kodu uyuşmuyor',
  keychain_yazilamadi: 'Anahtar Keychain’e yazılamadı',
  kayit_modu: 'Telefon ayarları kayıt modunda kapalı',
  cihaz_yok: 'Eşlenmiş telefon yok',
};

export function mobilSonucSozlesmesi(ad: MobilMetodu): SonucSozlesmesi {
  return { sema: MOBIL_SEMALARI[ad].sonuc, adIcermez: true };
}

function ipcHatasi(hata: unknown): unknown {
  // Özel açıklamalı MobilHatasi (ör. "yerelde iptal edildi") genel metnin yerine geçer.
  if (hata instanceof MobilHatasi && hata.message !== hata.kod) return new IpcHatasi(hata.kod, hata.message);
  if (hata instanceof MobilHatasi || hata instanceof MobilAnahtarHatasi) return new IpcHatasi(hata.kod, MESAJ[hata.kod] ?? hata.kod);
  return hata;
}

export function mobilMetotlariKaydet(sunucu: MobilKayitSunucusu, servis: MobilRpcServisi, kayitModuAcik: () => boolean): void {
  for (const ad of Object.keys(MOBIL_SEMALARI) as MobilMetodu[]) {
    const sema: z.ZodType = MOBIL_SEMALARI[ad].params;
    const isle = servis[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, async (params) => {
      if (kayitModuAcik() && !MOBIL_KAYIT_MODUNDA_ACIK.has(ad)) throw new IpcHatasi('kayit_modu', MESAJ.kayit_modu ?? 'kayit_modu');
      const s = sema.safeParse(params ?? {});
      if (!s.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return await isle(s.data);
      } catch (hata) {
        throw ipcHatasi(hata);
      }
    }, { roller: ['ui'], sonuc: mobilSonucSozlesmesi(ad) });
  }
}
