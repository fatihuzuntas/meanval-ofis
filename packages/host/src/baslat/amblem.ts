// `sahne.amblem`: paketli olmayan kurum amblemi `<ofis.yaml dizini>/amblemler/<anahtar>.png` dosyasından okunur.
// Anahtar şemayla sınırlıdır (yol geçişi yok); dizin ya da dosya sembolik bağsa, dosya büyükse ya da PNG değilse
// ve kayıt modunda `png: null` döner. Dosya `O_NOFOLLOW` ile açılır, boyut açık tanıtıcıdan denetlenir.
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SAHNE_AMBLEM_EN_BUYUK, SahneAmblemParamsSemasi, type SahneAmblemSonucu } from '@ofis/contracts';
import { IpcHatasi } from '../ipc/tipler.js';

const PNG_IMZASI = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BOS: SahneAmblemSonucu = { png: null };

/** Amblem dosyasını güvenli okur; uygun değilse null. */
export async function amblemOku(ofisYamlYolu: string, anahtar: string): Promise<string | null> {
  const dizin = join(dirname(ofisYamlYolu), 'amblemler');
  const dizinBilgisi = await lstat(dizin).catch(() => null);
  if (dizinBilgisi === null || !dizinBilgisi.isDirectory()) return null;
  const yol = join(dizin, `${anahtar}.png`);
  const dosyaBilgisi = await lstat(yol).catch(() => null);
  if (dosyaBilgisi === null || !dosyaBilgisi.isFile() || dosyaBilgisi.size > SAHNE_AMBLEM_EN_BUYUK) return null;
  const tanitici = await open(yol, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (tanitici === null) return null;
  try {
    const bilgi = await tanitici.stat();
    if (!bilgi.isFile() || bilgi.size > SAHNE_AMBLEM_EN_BUYUK || bilgi.size < PNG_IMZASI.length) return null;
    const icerik = await tanitici.readFile();
    if (icerik.length > SAHNE_AMBLEM_EN_BUYUK || !icerik.subarray(0, PNG_IMZASI.length).equals(PNG_IMZASI)) return null;
    return icerik.toString('base64');
  } catch {
    return null;
  } finally {
    await tanitici.close();
  }
}

export interface AmblemKurulumu {
  sunucu: { readonly kayitModu: { readonly acik: boolean } };
  ofisYamlYolu: string;
}

export async function sahneAmblemi(k: AmblemKurulumu, params: unknown): Promise<SahneAmblemSonucu> {
  const p = SahneAmblemParamsSemasi.safeParse(params ?? {});
  if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
  if (k.sunucu.kayitModu.acik) return BOS;
  const png = await amblemOku(k.ofisYamlYolu, p.data.anahtar);
  // Okuma sürerken kayıt modu açıldıysa görüntü gönderilmez.
  return k.sunucu.kayitModu.acik || png === null ? BOS : { png };
}
