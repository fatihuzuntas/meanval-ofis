// Finans "Tüm kayıtlar" bölümü: arama süzgeci, ay grupları, para birimi başına toplam (saf; çevirme yok).
import { hizmetTuruEtiketi, type FinansDokumuHizmetSatiri, type FinansDokumuOdemeSatiri, type MusteriFinansDokumuSonucu } from '@ofis/contracts';
import { aramaSuz } from '../../ortak/arama.js';
import { tarihMetni } from '../../ortak/bicim.js';

export interface DokumSuzulmus {
  readonly alacaklar: readonly FinansDokumuOdemeSatiri[];
  readonly yenilemeler: readonly FinansDokumuHizmetSatiri[];
  readonly tahsilatlar: readonly FinansDokumuOdemeSatiri[];
}

// Aranan tarih ekranda yazanla aynı: ISO ve Türkçe biçim (alacakta vade, yenilemede bitiş, tahsilatta ödeme günü).
const tarihAlanlari = (gun: string) => [gun, tarihMetni(gun)];
const odemeAlanlari = (o: FinansDokumuOdemeSatiri, gun: string) => [o.musteriAd, o.aciklama, ...tarihAlanlari(gun), o.tutar?.paraBirimi];

export function dokumSuz(d: MusteriFinansDokumuSonucu, arama: string): DokumSuzulmus {
  return {
    alacaklar: aramaSuz(d.alacaklar, arama, (o) => odemeAlanlari(o, o.vade)),
    yenilemeler: aramaSuz(d.yenilemeler, arama, (h) => [
      h.musteriAd, h.etiket, hizmetTuruEtiketi(h.tur), h.saglayici, ...tarihAlanlari(h.donemBitis), h.tutar?.paraBirimi,
    ]),
    tahsilatlar: aramaSuz(d.tahsilatlar, arama, (o) => odemeAlanlari(o, o.odemeTarihi ?? o.vade)),
  };
}

export interface AyGrubu {
  readonly anahtar: string;
  readonly baslik: string;
  readonly satirlar: readonly FinansDokumuOdemeSatiri[];
}

const ayBicimi = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function ayBasligi(ay: string): string {
  const t = new Date(`${ay}-01T12:00:00Z`);
  return Number.isNaN(t.getTime()) ? ay : ayBicimi.format(t);
}

/** İlk grup vadesi geçmişler; sonra vade ayına göre artan. Giriş sırası (host sıralaması) korunur. */
export function ayGruplari(alacaklar: readonly FinansDokumuOdemeSatiri[]): readonly AyGrubu[] {
  const gruplar: { anahtar: string; baslik: string; satirlar: FinansDokumuOdemeSatiri[] }[] = [];
  const gecikmis = alacaklar.filter((o) => o.gecikmis);
  if (gecikmis.length > 0) gruplar.push({ anahtar: 'gecikmis', baslik: 'Vadesi geçmiş', satirlar: gecikmis });
  const aylar = new Map<string, FinansDokumuOdemeSatiri[]>();
  for (const o of alacaklar.filter((x) => !x.gecikmis)) {
    const ay = o.vade.slice(0, 7);
    aylar.set(ay, [...(aylar.get(ay) ?? []), o]);
  }
  for (const ay of [...aylar.keys()].sort()) gruplar.push({ anahtar: ay, baslik: ayBasligi(ay), satirlar: aylar.get(ay) ?? [] });
  return gruplar;
}

export interface ParaToplamKalemi {
  readonly paraBirimi: string;
  readonly kurus: number;
  readonly adet: number;
}

export interface ParaToplamSonucu {
  readonly kalemler: readonly ParaToplamKalemi[];
  readonly tutarsizAdet: number;
}

/** Para birimleri birbirine eklenmez; kuruş tamsayı toplanır. */
export function paraToplamlari(satirlar: readonly FinansDokumuOdemeSatiri[]): ParaToplamSonucu {
  const harita = new Map<string, { kurus: number; adet: number }>();
  let tutarsizAdet = 0;
  for (const o of satirlar) {
    if (o.tutar === null) { tutarsizAdet += 1; continue; }
    const k = harita.get(o.tutar.paraBirimi) ?? { kurus: 0, adet: 0 };
    harita.set(o.tutar.paraBirimi, { kurus: k.kurus + o.tutar.kurus, adet: k.adet + 1 });
  }
  return { kalemler: [...harita].map(([paraBirimi, k]) => ({ paraBirimi, ...k })), tutarsizAdet };
}
