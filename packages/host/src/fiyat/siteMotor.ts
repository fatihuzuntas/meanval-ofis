// Yeni site bedeli (saf, modelsiz): kalibrasyondaki panelsiz/panelli bant + isteğe bağlı kalemlerin eforu → bant
// içinde öneri. Kalem yoksa ya da bir satırın eforu çözülemezse bandın ortası; aksi halde Σ adet × efor bandı
// ortası × saatlik, bandın dışındaysa taban ya da tavan. Öneri basamağa yuvarlanır, sonra banda kırpılır. Asgari
// bedel, aciliyet ve emsal uygulanmaz. Etkin katalog yoksa sonuç yok (kalibrasyon gerekli).
import {
  EFOR_BANTLARI, type EforBandi, type FiyatGirdisi, type Katalog, type SiteBackend, type SiteFiyatDayanagi,
  type SiteFiyatSatiri,
} from '@ofis/contracts';
import { eforKurusu, hucreBul } from './bant.js';
import { bolYuvarla, yuvarla } from './sayi.js';

export interface SiteFiyatGirdisi {
  backend: SiteBackend;
  kalemler: FiyatGirdisi['kalemler'];
}

export interface SiteFiyatHesabi {
  katalogSurumu: number;
  paraBirimi: Katalog['paraBirimi'];
  bantAltKurus: number;
  bantUstKurus: number;
  onerilenKurus: number;
  dayanak: SiteFiyatDayanagi;
  saatlikKurus: number;
  eforKurus: number | null;
  eforAltDk: number | null;
  eforUstDk: number | null;
  satirlar: SiteFiyatSatiri[];
  eksikEforSatirlari: number[];
  kdvOraniBp: number | null;
}

/** Satırın efor bandı: girdide seçilen, yoksa katalog hücresininki; `diger` ve boş hücrede null. */
function satirBandi(k: FiyatGirdisi['kalemler'][number], katalog: Katalog): EforBandi | null {
  if (k.eforBandi !== undefined) return k.eforBandi;
  if (k.kalem === 'diger') return null;
  return hucreBul(katalog, k.kalem, k.karmasiklik)?.eforBandi ?? null;
}

export function siteFiyatHesapla(g: SiteFiyatGirdisi, katalog: Katalog | null): SiteFiyatHesabi | null {
  if (katalog === null) return null;
  const bant = g.backend === 'var' ? katalog.siteBantlari.backendli : katalog.siteBantlari.backendsiz;
  const saatlik = katalog.saatlikKurus;
  const eksik: number[] = [];
  let altDk = 0;
  let ustDk = 0;
  let efor = 0;
  const satirlar = g.kalemler.map((k, i): SiteFiyatSatiri => {
    const b = satirBandi(k, katalog);
    if (b === null) {
      eksik.push(i);
      return { kalem: k.kalem, adet: k.adet, karmasiklik: k.karmasiklik, eforBandi: null, eforKurus: null };
    }
    const { altDk: a, ustDk: u } = EFOR_BANTLARI[b];
    const satirKurus = eforKurusu(k.adet, bolYuvarla(a + u, 2), saatlik);
    altDk += k.adet * a;
    ustDk += k.adet * u;
    efor += satirKurus;
    return { kalem: k.kalem, adet: k.adet, karmasiklik: k.karmasiklik, eforBandi: b, eforKurus: satirKurus };
  });
  const eforlu = g.kalemler.length > 0 && eksik.length === 0;
  let ham = bolYuvarla(bant.altKurus + bant.ustKurus, 2);
  let dayanak: SiteFiyatDayanagi = 'bant_ortasi';
  if (eforlu) {
    dayanak = efor < bant.altKurus ? 'bant_tabani' : efor > bant.ustKurus ? 'bant_tavani' : 'efor';
    ham = Math.min(Math.max(efor, bant.altKurus), bant.ustKurus);
  }
  const yuvarli = yuvarla(ham, katalog.yuvarlamaKurus, katalog.yuvarlamaYonu);
  return {
    katalogSurumu: katalog.surum, paraBirimi: katalog.paraBirimi, bantAltKurus: bant.altKurus, bantUstKurus: bant.ustKurus,
    onerilenKurus: Math.min(Math.max(yuvarli, bant.altKurus), bant.ustKurus),
    dayanak, saatlikKurus: saatlik,
    eforKurus: eforlu && efor > 0 ? efor : null,
    eforAltDk: eforlu ? altDk : null, eforUstDk: eforlu ? ustDk : null,
    satirlar, eksikEforSatirlari: eksik, kdvOraniBp: katalog.kdvOraniBp,
  };
}
