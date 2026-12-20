// `layout(kurumlar, odalar, calisanlar, projeler)` — saf, deterministik tek bina yerleşimi (plan §12.1, v4 §26.5).
// Kare düzen (22 Kas 2026): iki yana yaslı satırlar, Prestij Galerisi, ortak alanlar aynı binanın doğu kenarında.
import { anaBinayiKur } from './anaBina.js';
import { coz } from './cozum.js';
import type { Cozum } from './cozum.js';
import type { LayoutGirdisi } from './girdi.js';
import { dogalGenislik } from './kanatlar.js';
import type { PlanOdasi } from './kanatlar.js';
import { katPlaniSec } from './kat.js';
import { KISISEL_KURUM } from './kimlikler.js';
import type { Birim, KatOlcusu } from './kat.js';
import { BINA_Z0, GENISLETME_UST, GrafKurucu, dikdortgen } from './sabitler.js';
import type {
  Bina, CalisanGirdisi, KurumGirdisi, OdaGirdisi, ProjeGirdisi, Yerlesim, YerlesimSecenekleri,
} from './tipler.js';
import { bolgeOlcusu, yanBinayiKur } from './yanBina.js';

/** Yaslama birimi: GM genişlemez (patron ≥ 2 × GM); patron ve temsil odaları önce genişler. */
function birim(p: PlanOdasi): Birim {
  const dogal = dogalGenislik(p.oda);
  return { dogal, ust: p.oda.gm ? dogal : GENISLETME_UST * dogal, oncelik: p.oda.prestijli || p.oda.patron };
}

/** Çözümün kat ölçüsü (plan seçimi yalnız genişliklere bakar; adlar ve kayıt modu planı değiştirmez). */
export function katOlcusu(cozum: Cozum): KatOlcusu {
  const { kat } = cozum;
  return {
    suit: kat.suit.genislik,
    cekirdek: kat.cekirdek.map(birim),
    gmBas: kat.cekirdek[0]?.oda.gm === true,
    galeri: kat.galeri.map(birim),
    diger: kat.diger.map(birim),
    proje: kat.proje.map(birim),
  };
}

/**
 * Nötr süit ölçüsü (bulgu 7): süzülmemiş girdide kişisel oda başına oturan sayısı (ad/kimlik yok). Kayıt
 * modunda girdiyi süzen çağıran ölçüyü süzgeçten önce alır, `YerlesimSecenekleri.suitOdaDolulugu` ile geçer.
 */
export function suitOdaDolulugu(g: LayoutGirdisi): number[] {
  const { suit } = coz(g.kurumlar, g.odalar, g.calisanlar, g.projeler).kat;
  return suit.guney.filter((o) => o.kurumId === KISISEL_KURUM).map((o) => o.oturanlar.length);
}

export function layout(
  kurumlar: readonly KurumGirdisi[],
  odalar: readonly OdaGirdisi[],
  calisanlar: readonly CalisanGirdisi[],
  projeler: readonly ProjeGirdisi[],
  secenek: YerlesimSecenekleri = {},
): Yerlesim {
  const cozum = coz(kurumlar, odalar, calisanlar, projeler, secenek);
  const plan = katPlaniSec(katOlcusu(cozum), (c) => bolgeOlcusu(cozum, c).toplam);
  const graf = new GrafKurucu();
  const ana = anaBinayiKur(cozum.kat, plan, graf);
  const yan = yanBinayiKur(cozum, {
    xBati: plan.batiOmurga + plan.satirUzunlugu, z0: BINA_Z0, derinlik: plan.derinlik, sutun: plan.bolgeSutun, satirZ: ana.koridorZ,
  }, graf);
  // Her satır koridoru ortak alan omurgasına bağlanır.
  ana.koridorUclari.forEach((uc, r) => {
    const giris = yan.girisler[r];
    if (giris !== undefined) graf.kenar(uc, giris);
  });

  const bina = dikdortgen(0, BINA_Z0, yan.sinir.x1, yan.sinir.z1);
  const binalar: Bina[] = [{ id: 'ana', sinir: bina }];
  return {
    binalar,
    kanatlar: ana.kanatlar,
    odalar: ana.odalar,
    yerler: [...ana.yerler, ...yan.yerler],
    kapilar: [...ana.kapilar, ...yan.kapilar],
    tabelalar: ana.tabelalar,
    yanBina: yan.yanBina,
    navGraph: { dugumler: graf.dugumler, kenarlar: graf.kenarlar },
    sinirlar: { ana: bina, yan: yan.sinir },
    uyarilar: cozum.uyarilar,
  };
}
