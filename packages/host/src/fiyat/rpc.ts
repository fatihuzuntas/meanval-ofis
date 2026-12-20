// `fiyat.*` yöntemleri (yalnız `ui`). Kayıt modunda okuyanlar `gizli: true` boş döner; yazan ve tutar üreten
// yöntemler (`kalibrasyonKaydet`, `katalogOner`, `katalogOnayla`, `hesapla`) `kayit_modu`. Sonuçlar serbest metin taşımaz.
import { FIYAT_SEMALARI, type FiyatMetodu, type KalibrasyonTaslagi, type SonucSozlesmesi } from '@ofis/contracts';
import type { z } from 'zod';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi, type Isleyici, type MetotSecenekleri } from '../ipc/tipler.js';
import { FiyatHatasi, type FiyatServisi } from './servis.js';

interface FiyatKayitSunucusu {
  readonly kayitModu: Pick<KayitModu, 'acik'>;
  metotKaydet(ad: FiyatMetodu, isleyici: Isleyici, secenekler?: MetotSecenekleri): void;
}

type Semalar = typeof FIYAT_SEMALARI;
type Isleyiciler = { [M in FiyatMetodu]: (p: z.infer<Semalar[M]['params']>) => z.infer<Semalar[M]['sonuc']> };

export const GIZLI_FIYAT_DURUMU = { gizli: true, kalibrasyon: 'yok', etkinSurum: null, katalog: null } as const;

/** Sonuçlar serbest metin taşımaz ama tutar ve müşteri kimliği taşır: mod geçişindeki geç yanıt reddedilir. */
export function fiyatSonucSozlesmesi(ad: FiyatMetodu): SonucSozlesmesi {
  return { sema: FIYAT_SEMALARI[ad].sonuc, adIcermez: true, modGecisindeRet: true };
}

/**
 * `katalogOnaylandi`: etkin katalog değişti (bakım tarifesi); hatası onayı geri almaz.
 * `onDolgu`: ofis.yaml `fiyat.kalibrasyonOnDolgu` (formun ön dolgusu; kayıt modunda gönderilmez).
 */
export function fiyatMetotlariKaydet(
  sunucu: FiyatKayitSunucusu, servis: FiyatServisi, katalogOnaylandi: () => void = () => undefined,
  onDolgu: () => KalibrasyonTaslagi | undefined = () => undefined,
): void {
  const yazmaz = (ad: string): void => {
    if (sunucu.kayitModu.acik) throw new IpcHatasi('kayit_modu', `Kayıt modunda ${ad} çalışmaz`);
  };
  const isleyiciler: Isleyiciler = {
    'fiyat.durum': () => (sunucu.kayitModu.acik ? GIZLI_FIYAT_DURUMU : servis.durum()),
    'fiyat.kalibrasyonAl': () => {
      if (sunucu.kayitModu.acik) return { girdi: null };
      const dolgu = onDolgu();
      return { ...servis.kalibrasyonAl(), ...(dolgu === undefined ? {} : { onDolgu: dolgu }) };
    },
    'fiyat.kalibrasyonKaydet': (p) => {
      yazmaz('kalibrasyon kaydı');
      return servis.kalibrasyonKaydet(p.girdi);
    },
    'fiyat.katalogOner': () => {
      yazmaz('katalog önerisi');
      return servis.katalogOner();
    },
    'fiyat.katalogOnayla': (p) => {
      yazmaz('katalog onayı');
      const sonuc = servis.katalogOnayla(p);
      try {
        katalogOnaylandi();
      } catch {
        // Bakım taraması sonraki tikte yine olur.
      }
      return sonuc;
    },
    'fiyat.hesapla': (p) => {
      yazmaz('fiyat hesabı');
      return servis.hesapla(p);
    },
    'fiyat.kararlar': (p) => (sunucu.kayitModu.acik ? { gizli: true, kararlar: [] } : servis.kararlar(p)),
  };
  for (const ad of Object.keys(isleyiciler) as FiyatMetodu[]) {
    const isle = isleyiciler[ad] as (p: unknown) => unknown;
    sunucu.metotKaydet(ad, (params) => {
      const p = FIYAT_SEMALARI[ad].params.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      try {
        return isle(p.data);
      } catch (hata) {
        if (hata instanceof FiyatHatasi) throw new IpcHatasi(hata.kod, hata.message);
        throw hata;
      }
    }, { roller: ['ui'], sonuc: fiyatSonucSozlesmesi(ad) });
  }
}
