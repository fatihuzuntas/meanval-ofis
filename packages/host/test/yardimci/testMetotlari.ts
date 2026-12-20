// Test-yalnız yer tutucu metotlar. Sunucu testleri gerçek metot adlarını (ör. `simdi.durum`) yer
// tutucu olarak kullanınca, o metoda contracts'ta sonuç sözleşmesi eklendiğinde kırılıyordu.
// Çözüm: test dosyası `@ofis/contracts`'ı vi.mock ile `test.*` adlarıyla genişletir. Üretim
// sözleşmesi, `MetodSemasi` ve sunucu yüzeyi değişmez; `test.*` yalnız bu dosyayı mock'layan
// testte vardır. Kullanım (test dosyasının başında):
//   vi.mock('@ofis/contracts', async (asil) =>
//     (await import('./yardimci/testMetotlari.js')).contractsGenislet(await asil()));
import { z } from 'zod';
import type { Metod } from '@ofis/contracts';

/** Sözleşmesi hiçbir zaman olmayacak yer tutucu adlar. */
export const TEST_METOTLARI = [
  'test.merhaba',
  'test.olustur',
  'test.hata',
  'test.icHata',
  'test.kayitsiz',
  'test.sozlesmesiz',
  'test.gec',
  'test.kisisel',
  'test.modAyarla',
  'test.tutar',
] as const;

/** Kişisel sayılan (ama sözleşmesi olmayan) yer tutucu: kayıt reddedilmeli. */
const TEST_KISISEL = ['test.kisisel'] as const;

export type TestMetodu = (typeof TEST_METOTLARI)[number];

/** Yer tutucu adı `Metod` tipine taşır (çalışma anında mock'lu şema onu tanır). */
export function tm(ad: TestMetodu): Metod {
  return ad as string as Metod;
}

type Contracts = typeof import('@ofis/contracts');

/** Asıl contracts modülünü `test.*` adlarıyla genişletir; geri kalan her şey aynı nesnedir. */
export function contractsGenislet(asil: Contracts): Contracts {
  const MetodSemasi = z.enum([...asil.MetodSemasi.options, ...TEST_METOTLARI]);
  const IstekSemasi = z.strictObject({ ...asil.IstekSemasi.shape, method: MetodSemasi });
  const KISISEL_METOTLAR = new Set<string>([...asil.KISISEL_METOTLAR, ...TEST_KISISEL]);
  return { ...asil, MetodSemasi, IstekSemasi, KISISEL_METOTLAR } as unknown as Contracts;
}
