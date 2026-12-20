// Ek iş fiyat motoru (saf, modelsiz): kalemler × etkin katalog → önerilen bedel, alt/üst senaryo ve dayanak.
// Etkin katalog yoksa fiyat üretilmez (`kalibrasyon_gerekli`). Sıra: satır toplamı → aciliyet → asgari bedel →
// basamağa yuvarlama; alt ve üst senaryo aynı sırayı izler. Emsal medyanı fiyatı değiştirmez, yalnız gösterilir.
// Müşteri segmenti çarpanı yok.
import {
  EFOR_BANTLARI, type FiyatDayanagi, type FiyatGirdisi, type FiyatSatiri, type FiyatSonucu, type Katalog,
} from '@ofis/contracts';
import { eforKurusu, hucreBul } from './bant.js';
import type { EmsalOrnegi } from './emsal.js';
import { girdiSirala } from './ozet.js';
import { bolYuvarla, medyan, yuvarla } from './sayi.js';

const DAYANAK_GUCU: Readonly<Record<FiyatDayanagi, number>> = { yalniz_efor: 0, kataloglu: 1, emsalli: 2 };

type Kalem = FiyatGirdisi['kalemler'][number];

function satirHesapla(k: Kalem, katalog: Katalog, emsaller: readonly EmsalOrnegi[]): FiyatSatiri | null {
  const h = k.kalem === 'diger' ? null : hucreBul(katalog, k.kalem, k.karmasiklik);
  const saatlik = katalog.saatlikKurus;
  if (h !== null && h.birimKurus !== null && h.eforBandi !== null) {
    const bant = EFOR_BANTLARI[h.eforBandi];
    const satir = k.adet * h.birimKurus;
    const ornek = emsaller.filter((e) => e.kalem === k.kalem && e.karmasiklik === k.karmasiklik).map((e) => e.birimKurus);
    return {
      kalem: k.kalem, adet: k.adet, karmasiklik: k.karmasiklik, eforBandi: h.eforBandi, birimKurus: h.birimKurus,
      satirKurus: satir,
      // Bant kırpıldığında birim bandın dışında kalabilir: senaryo sırası (alt ≤ öneri ≤ üst) korunur.
      altKurus: Math.min(eforKurusu(k.adet, bant.altDk, saatlik), satir),
      ustKurus: Math.max(eforKurusu(k.adet, bant.ustDk, saatlik), satir),
      dayanak: ornek.length > 0 ? 'emsalli' : 'kataloglu', emsalAdedi: ornek.length, emsalMedyaniKurus: medyan(ornek),
    };
  }
  if (k.eforBandi === undefined) return null;
  const bant = EFOR_BANTLARI[k.eforBandi];
  return {
    kalem: k.kalem, adet: k.adet, karmasiklik: k.karmasiklik, eforBandi: k.eforBandi, birimKurus: null,
    satirKurus: eforKurusu(k.adet, bolYuvarla(bant.altDk + bant.ustDk, 2), saatlik),
    altKurus: eforKurusu(k.adet, bant.altDk, saatlik), ustKurus: eforKurusu(k.adet, bant.ustDk, saatlik),
    dayanak: 'yalniz_efor', emsalAdedi: 0, emsalMedyaniKurus: null,
  };
}

export function fiyatHesapla(girdi: FiyatGirdisi, katalog: Katalog | null, emsaller: readonly EmsalOrnegi[]): FiyatSonucu {
  if (katalog === null) return { tur: 'kalibrasyon_gerekli' };
  const eksik = girdi.kalemler.flatMap((k, i) => (satirHesapla(k, katalog, []) === null ? [i] : []));
  if (eksik.length > 0) return { tur: 'hata', kod: 'efor_gerekli', satirlar: eksik };
  const aciliyetBp = katalog.aciliyetBp;
  if (girdi.acil && aciliyetBp === null) return { tur: 'hata', kod: 'aciliyet_tanimsiz' };

  const satirlar = girdiSirala(girdi).kalemler.flatMap((k) => satirHesapla(k, katalog, emsaller) ?? []);
  const toplam = (sec: (s: FiyatSatiri) => number): number => satirlar.reduce((t, s) => t + sec(s), 0);
  const aciliyet = (x: number): number => (girdi.acil && aciliyetBp !== null ? bolYuvarla(x * (aciliyetBp - 10_000), 10_000) : 0);
  const asgari = katalog.asgariEkIsKurus;
  const son = (x: number): { kurus: number; asgari: boolean } => {
    const ham = x + aciliyet(x);
    // Asgari tanımsızsa (null) taban uygulanmaz; en yakına yuvarlama sıfıra düşürürse bir basamağa çıkar (tutar > 0).
    if (asgari === null) {
      const y = yuvarla(ham, katalog.yuvarlamaKurus, katalog.yuvarlamaYonu);
      return { kurus: y > 0 ? y : yuvarla(ham, katalog.yuvarlamaKurus, 'yukari'), asgari: false };
    }
    const tabanli = Math.max(ham, asgari);
    const yuvarli = yuvarla(tabanli, katalog.yuvarlamaKurus, katalog.yuvarlamaYonu);
    return {
      kurus: yuvarli < asgari ? yuvarla(asgari, katalog.yuvarlamaKurus, 'yukari') : yuvarli,
      // Asgari, yuvarlamadan sonra tutarı üst basamağa taşıdıysa da uygulanmış sayılır.
      asgari: ham < asgari || yuvarli < asgari,
    };
  };
  const satirToplami = toplam((s) => s.satirKurus);
  const oneri = son(satirToplami);
  const dayanak = satirlar.reduce<FiyatDayanagi>((d, s) => (DAYANAK_GUCU[s.dayanak] < DAYANAK_GUCU[d] ? s.dayanak : d), 'emsalli');
  return {
    tur: 'fiyat', katalogSurumu: katalog.surum, paraBirimi: katalog.paraBirimi, satirlar,
    aciliyetKurus: girdi.acil ? aciliyet(satirToplami) : null,
    asgariUygulandi: oneri.asgari,
    onerilenKurus: oneri.kurus,
    altKurus: son(toplam((s) => s.altKurus)).kurus,
    ustKurus: son(toplam((s) => s.ustKurus)).kurus,
    emsalAdedi: toplam((s) => s.emsalAdedi),
    dayanak,
  };
}
