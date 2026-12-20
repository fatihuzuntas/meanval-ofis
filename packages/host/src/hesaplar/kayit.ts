// ofis.yaml `hesaplar` kaydı (plan §9.1). Yazım onaylı özete bağlıdır (dış düzenleme varsa reddedilir);
// şema doğrulaması ConfigYazici'dadır. Kayıtta kimlik/token yoktur: yalnız id, sağlayıcı, etiket, home.
import { GOREV_HATA_KODLARI as K, type EkHesapSaglayicisi, type OfisYaml } from '@ofis/contracts';
import { isScalar, Scalar, visit, type Document } from 'yaml';
import { dugumuGuncelle } from '../config/belgeMaskesi.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OfisYamlBagi } from '../showcase/bag.js';

export interface HesapKaydi {
  id: string;
  saglayici: EkHesapSaglayicisi;
  etiket: string;
  home: string;
}

export function bagiHazirla(bag: OfisYamlBagi | null): { bag: OfisYamlBagi; veri: OfisYaml; ozet: string } {
  const veri = bag?.etkinYapilandirma() ?? null;
  const ozet = bag?.onayliOzetAl() ?? null;
  if (bag === null || veri === null || ozet === null) throw new IpcHatasi(K.configYok, 'Onaylı yapılandırma yok');
  return { bag, veri, ozet };
}

async function yaz(
  b: { bag: OfisYamlBagi; ozet: string }, duzenle: Parameters<OfisYamlBagi['yazici']['belgeGuncelle']>[1],
  mesaj = 'Hesap kaydı yazılamadı',
): Promise<void> {
  try {
    await b.bag.yazici.belgeGuncelle(b.bag.dosyaYolu, duzenle, { beklenenOzet: b.ozet });
  } catch (e) {
    if (e instanceof IpcHatasi) throw e;
    throw new IpcHatasi(K.yamlYazilamadi, mesaj);
  }
}

export async function hesapKaydiEkle(bag: OfisYamlBagi | null, k: HesapKaydi): Promise<void> {
  const b = bagiHazirla(bag);
  await yaz(b, (doc) => {
    const dugum = doc.createNode({ id: k.id, saglayici: k.saglayici, etiket: k.etiket, home: k.home, veriNotu: 'bilinmiyor' });
    if (doc.hasIn(['hesaplar'])) doc.addIn(['hesaplar'], dugum);
    else doc.setIn(['hesaplar'], doc.createNode([dugum]));
  });
}

export async function hesapKaydiSil(bag: OfisYamlBagi | null, hesapId: string): Promise<void> {
  const b = bagiHazirla(bag);
  const sira = b.veri.hesaplar?.findIndex((h) => h.id === hesapId) ?? -1;
  if (sira < 0) throw new IpcHatasi(K.hesapYok, 'Hesap bulunamadı');
  await yaz(b, (doc) => {
    doc.deleteIn(['hesaplar', sira]);
  });
}

/**
 * Etiketi yazar (null = anahtarı kaldır); varsayılan hesap dahil. Değer aynıysa dosyaya dokunmaz.
 * Var olan skalerin satır içi yorumu korunur. Onay bandı gerekmez (yalnız `home` değişimi onaya bağlı).
 */
export async function hesapEtiketiYaz(bag: OfisYamlBagi | null, hesapId: string, etiket: string | null): Promise<void> {
  const b = bagiHazirla(bag);
  const sira = b.veri.hesaplar?.findIndex((h) => h.id === hesapId) ?? -1;
  if (sira < 0) throw new IpcHatasi(K.hesapYok, 'Hesap bulunamadı');
  if ((b.veri.hesaplar?.[sira]?.etiket ?? null) === etiket) return;
  await yaz(b, (doc) => {
    capayiAyir(doc, ['hesaplar', sira, 'etiket']);
    if (etiket === null) doc.deleteIn(['hesaplar', sira, 'etiket']);
    else dugumuGuncelle(doc, ['hesaplar', sira, 'etiket'], etiket);
  }, 'Etiket kaydedilemedi; onay bekleyen dış düzenleme olabilir');
}

/**
 * Çapalı (`&ad`) skaler yerinde değişirse ona bağlı takma adlar (`*ad`) da değişir. Önce her takma ad
 * eski değerin çapasız kopyasıyla değiştirilir, sonra çapa kaldırılır; yalnız bu hesap etkilenir.
 */
function capayiAyir(doc: Document, yol: readonly (string | number)[]): void {
  const dugum = doc.getIn(yol, true);
  if (!isScalar(dugum) || dugum.anchor === undefined) return;
  visit(doc, {
    Alias: (_anahtar, takma) => {
      if (takma.resolve(doc) !== dugum) return undefined;
      const kopya = new Scalar(dugum.value);
      if (dugum.type !== undefined) kopya.type = dugum.type;
      return kopya;
    },
  });
  delete dugum.anchor;
}

/** Hesabı kullanan çalışan/proje sorumlusu kimlikleri (boşsa serbest). */
export function hesabiKullananlar(veri: OfisYaml, hesapId: string): string[] {
  const kullanan: string[] = [];
  for (const c of veri.calisanlar ?? []) if (c.hesap === hesapId) kullanan.push(c.id);
  for (const [id, p] of Object.entries(veri.projeler ?? {})) if (p.sorumlu?.hesap === hesapId) kullanan.push(id);
  return kullanan;
}
