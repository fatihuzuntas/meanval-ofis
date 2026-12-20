// Vadeler tablosunu host'un ilişkili grupları (vade/birlestir.ts) ile parçalara böler; yalnız sunum.
// Toplamlar ve bildirimler host'ta hesaplanır; burada sıra ve kalem sayısı değişmez.
import type { VadeKalemi } from '@ofis/contracts';
import type { GrupBagDurumu } from './vadeGosterim.js';

export type VadeParcasi =
  | { tur: 'tekil'; kalemler: VadeKalemi[] }
  | { tur: 'grup'; grup: string; sira: number; kalemler: VadeKalemi[] };

/** Aynı `grup`taki iki ve daha çok kalem ilk üyesinin yerinde tek parça olur; tekiller sırasını korur. */
export function vadeParcalari(kalemler: readonly VadeKalemi[]): VadeParcasi[] {
  const sayilar = new Map<string, number>();
  for (const k of kalemler) if (k.grup !== undefined) sayilar.set(k.grup, (sayilar.get(k.grup) ?? 0) + 1);
  const parcalar: VadeParcasi[] = [];
  const gruplar = new Map<string, VadeKalemi[]>();
  for (const k of kalemler) {
    if (k.grup !== undefined && (sayilar.get(k.grup) ?? 0) > 1) {
      const mevcut = gruplar.get(k.grup);
      if (mevcut !== undefined) { mevcut.push(k); continue; }
      const yeni = [k];
      gruplar.set(k.grup, yeni);
      parcalar.push({ tur: 'grup', grup: k.grup, sira: gruplar.size, kalemler: yeni });
      continue;
    }
    const son = parcalar.at(-1);
    if (son?.tur === 'tekil') son.kalemler.push(k);
    else parcalar.push({ tur: 'tekil', kalemler: [k] });
  }
  return parcalar;
}

/** Bağ durumu taşımayan grup (ör. aynı hizmetin taksitleri) için null döner. */
export function grupBagDurumu(kalemler: readonly VadeKalemi[]): GrupBagDurumu | null {
  const durumlar = new Set(kalemler.flatMap((k) => (k.bagDurumu === undefined ? [] : [k.bagDurumu])));
  if (durumlar.size === 0) return null;
  if (durumlar.size > 1) return 'karma';
  return durumlar.has('onayli') ? 'onayli' : 'oneri';
}

/** Kart başlığı: ortak alan adı, yoksa ilk kalemin etiketi. Kayıt modunda yalnız sıra numarası. */
export function grupBasligi(kalemler: readonly VadeKalemi[], sira: number, kayitModu: boolean): string {
  if (kayitModu) return `İlişkili vadeler ${sira}`;
  const alanlar = new Set(kalemler.flatMap((k) => (k.alanAdi === undefined ? [] : [k.alanAdi])));
  if (alanlar.size === 1) return [...alanlar][0] ?? 'İlişkili vadeler';
  return kalemler[0]?.etiket ?? 'İlişkili vadeler';
}
