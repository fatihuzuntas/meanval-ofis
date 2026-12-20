// Bakım kapsamı kontrolü (saf, modelsiz): müşterinin bakım rozeti `tamam` ise ve kalem katalogdaki bakım kapsamı
// satırına (karmaşıklık ve adet sınırı içinde) uyuyorsa satır fiyatlanmaz. Kapsam listesi boşsa hiçbir kalem
// kapsamda sayılmaz. Kalem yalnız daha düşük karmaşıklıkta kapsama giriyorsa sabit şablonlu soru üretilir.
import type { EkIsBakimMaddesi, FiyatGirdisi, Karmasiklik, Katalog, KalemKodu } from '@ofis/contracts';

type Kalem = FiyatGirdisi['kalemler'][number];
type KapsamSatiri = Katalog['bakimKapsami'][number];

const KARMASIKLIK_SIRASI: Readonly<Record<Karmasiklik, number>> = { basit: 0, orta: 1, yuksek: 2 };

export type BakimKarari =
  | { tur: 'kapsamda' }
  | { tur: 'soru'; kalem: KalemKodu; azamiKarmasiklik: Karmasiklik }
  | { tur: 'disinda' };

export function bakimKarari(k: Pick<Kalem, 'kalem' | 'adet' | 'karmasiklik'>, kapsam: readonly KapsamSatiri[], bakimTamam: boolean): BakimKarari {
  if (!bakimTamam) return { tur: 'disinda' };
  const adaylar = kapsam.filter((r) => r.kalem === k.kalem && k.adet <= r.azamiAdet);
  if (adaylar.some((r) => KARMASIKLIK_SIRASI[k.karmasiklik] <= KARMASIKLIK_SIRASI[r.azamiKarmasiklik])) return { tur: 'kapsamda' };
  const ust = adaylar.reduce<KapsamSatiri | null>((en, r) => (en === null
    || KARMASIKLIK_SIRASI[r.azamiKarmasiklik] > KARMASIKLIK_SIRASI[en.azamiKarmasiklik] ? r : en), null);
  return ust === null ? { tur: 'disinda' } : { tur: 'soru', kalem: k.kalem, azamiKarmasiklik: ust.azamiKarmasiklik };
}

export interface BakimAyrimi {
  /** Fiyatlanmayan satırlar (istekteki sıra). */
  kapsamda: EkIsBakimMaddesi[];
  /** Fiyatlanacak satırlar ve istekteki sıraları. */
  fiyatlanacak: { sira: number; kalem: Kalem }[];
}

export function bakimdanAyir(kalemler: readonly Kalem[], kapsam: readonly KapsamSatiri[], bakimTamam: boolean): BakimAyrimi {
  const sonuc: BakimAyrimi = { kapsamda: [], fiyatlanacak: [] };
  kalemler.forEach((kalem, sira) => {
    if (bakimKarari(kalem, kapsam, bakimTamam).tur === 'kapsamda') {
      sonuc.kapsamda.push({ sira, kalem: kalem.kalem, adet: kalem.adet, karmasiklik: kalem.karmasiklik });
    } else {
      sonuc.fiyatlanacak.push({ sira, kalem });
    }
  });
  return sonuc;
}
