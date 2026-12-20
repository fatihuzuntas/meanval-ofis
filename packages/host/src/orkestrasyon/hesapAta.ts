// calisan.hesapAta (plan §9.2): Kullanıcının elle, kalıcı hesap ataması. Yalnız aynı sağlayıcının hesabı
// atanır (sağlayıcı değişimi yeni çalışan tanımıdır). Limit tetiklemez; koşan/bekleyen koşular kendi
// sabit profilleriyle (eski hesap) biter. Yazım onaylı özete bağlıdır (dış düzenleme varsa reddedilir).
import { GOREV_HATA_KODLARI as K, type CalisanHesapAtaParams, type CalisanHesapAtaSonucu } from '@ofis/contracts';
import { dugumuGuncelle } from '../config/belgeMaskesi.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OfisYamlBagi } from '../showcase/bag.js';

export async function calisanHesapAta(bag: OfisYamlBagi | null, p: CalisanHesapAtaParams): Promise<CalisanHesapAtaSonucu> {
  const veri = bag?.etkinYapilandirma() ?? null;
  const ozet = bag?.onayliOzetAl() ?? null;
  if (bag === null || veri === null || ozet === null) throw new IpcHatasi(K.configYok, 'Onaylı yapılandırma yok');
  const hesap = veri.hesaplar?.find((h) => h.id === p.hesapId);
  if (hesap === undefined) throw new IpcHatasi(K.hesapYok, 'Hesap bulunamadı');

  const sorumlu = veri.projeler?.[p.calisanId]?.sorumlu;
  const sira = veri.calisanlar?.findIndex((c) => c.id === p.calisanId) ?? -1;
  const saglayici = sorumlu?.saglayici ?? (sira >= 0 ? veri.calisanlar?.[sira]?.saglayici : undefined);
  if (saglayici === undefined) throw new IpcHatasi(K.calisanYok, 'Çalışan bulunamadı');
  if (hesap.saglayici !== saglayici) {
    throw new IpcHatasi(K.hesapYok, 'Hesap çalışanın sağlayıcısına ait değil');
  }
  const yol = sorumlu !== undefined ? ['projeler', p.calisanId, 'sorumlu', 'hesap'] : ['calisanlar', sira, 'hesap'];
  try {
    await bag.yazici.belgeGuncelle(bag.dosyaYolu, (doc) => dugumuGuncelle(doc, yol, p.hesapId), { beklenenOzet: ozet });
  } catch (e) {
    if (e instanceof IpcHatasi) throw e;
    throw new IpcHatasi(K.yamlYazilamadi, 'Hesap ataması kaydedilemedi');
  }
  return { calisanId: p.calisanId, hesapId: p.hesapId, saglayici };
}
