// Çözülmüş odalardan kat girdisi (kare düzen, 22 Kas 2026): patron süiti (kuzeybatı) → çekirdek (GM başta)
// → Prestij Galerisi (temsil odaları) → kurumların diğer odaları → Proje Odaları.
import type { CozulmusOda, OdaTaslagi } from './cozum.js';
import { CEKIRDEK_KANAT, KISISEL_KURUM, PATRON_KANAT, PROJE_KANAT, sentetikOdaId } from './kimlikler.js';
import { prestijliMi } from './odaSecimi.js';
import { patronOdasi, toplantiOdasi } from './patron.js';
import { PATRON_ODA_GENISLIK, PRESTIJ_ODA_GENISLIK, odaGenisligi } from './sabitler.js';
import type { KurumGirdisi } from './tipler.js';

export interface KanatModu {
  /** En az bir kurum prestijli: yalnız prestijliler + `kisisel` oda alır. */
  readonly prestijModu: boolean;
  readonly kayitModu: boolean;
  /** Nötr süit ölçüsü: kişisel oda başına oturan sayısı (host süzgeçten önce ölçer). */
  readonly suitOdaDolulugu: readonly number[];
}

/** Kanat sahibi: odanın hangi kanat dizisine (kurum, çekirdek, süit, proje) ait olduğu. */
export interface KanatSahibi {
  readonly id: string;
  readonly kurumId: string | null;
  readonly ad: string;
  readonly renk: string | null;
  readonly prestijli: boolean;
  readonly amblem: string | null;
}

export interface PlanOdasi {
  readonly oda: CozulmusOda;
  readonly sahip: KanatSahibi;
}

export interface PatronSuiti {
  readonly sahip: KanatSahibi;
  readonly patron: CozulmusOda;
  /** Güney cephesi: kişisel asistan odaları; yoksa (kayıt modu) tek Toplantı Odası. */
  readonly guney: readonly CozulmusOda[];
  /** Ayak izinin doğal genişliği; iki modda aynı (kişisel odalar kayıt modunda da ölçülür). */
  readonly genislik: number;
}

export interface KatGirdisi {
  readonly suit: PatronSuiti;
  /** Çekirdek odalar; GM varsa ilk sırada (kuzey cephesi, patronun hemen doğusu). */
  readonly cekirdek: readonly PlanOdasi[];
  /** Prestij Galerisi: prestijli kurumların temsil odaları (kurum sırası). */
  readonly galeri: readonly PlanOdasi[];
  /** Kurumların diğer odaları (kurum sırası, GM önce). */
  readonly diger: readonly PlanOdasi[];
  /** Ortak proje odaları (satır sonlarında, ortak alan bloğuna bitişik). */
  readonly proje: readonly PlanOdasi[];
}

const gmOnce = (l: readonly OdaTaslagi[]): OdaTaslagi[] => [...l.filter((t) => t.gm), ...l.filter((t) => !t.gm)];

/** Oda genişlik formülü (oturan) ile en az genişliğin büyüğü. */
export function dogalGenislik(o: CozulmusOda): number {
  return Math.max(odaGenisligi(o.oturanlar.length), o.enAzGenislik);
}

export function katGirdisiKur(
  kurumlar: readonly KurumGirdisi[],
  kurumHaritasi: Map<string, KurumGirdisi>,
  taslaklar: Map<string, OdaTaslagi>,
  mod: KanatModu,
  uyarilar: string[],
): KatGirdisi {
  const odaya = (t: OdaTaslagi, prestijli = false): CozulmusOda => ({
    id: t.tanim.id,
    ad: t.tanim.ad,
    kurumId: t.tanim.kurum ?? null,
    renk: t.tanim.renk ?? (t.tanim.kurum !== undefined ? (kurumHaritasi.get(t.tanim.kurum)?.renk ?? null) : null),
    gm: t.gm,
    sentetik: t.sentetik,
    patron: false,
    prestijli,
    ortakProje: t.ortakProje,
    enAzGenislik: prestijli ? PRESTIJ_ODA_GENISLIK : 0,
    oturanlar: [...t.oturanlar],
  });
  // Kayıt modunda amblem hiç çıkmaz (host göndermese de çift koruma).
  const kurumSahibi = (k: KurumGirdisi): KanatSahibi => ({
    id: k.id, kurumId: k.id, ad: k.ad, renk: k.renk ?? null, prestijli: prestijliMi(k),
    amblem: mod.kayitModu ? null : (k.amblem ?? null),
  });
  const ortakSahip = (id: string, ad: string): KanatSahibi => ({ id, kurumId: null, ad, renk: null, prestijli: false, amblem: null });
  const planla = (l: readonly OdaTaslagi[], sahip: KanatSahibi): PlanOdasi[] => l.map((t) => ({ oda: odaya(t), sahip }));

  const oturanli = [...taslaklar.values()].filter((t) => t.oturanlar.length > 0);
  const cekirdekTaslak = gmOnce(oturanli.filter((t) => t.tanim.kurum === undefined && !t.ortakProje));
  const cekirdek = planla(cekirdekTaslak, ortakSahip(CEKIRDEK_KANAT, 'Ortak çekirdek'));

  // Patron süiti: ayak izi kişisel odalardan ya da nötr ölçüden (kayıt modunda da), böylece plan iki modda aynı kalır.
  const kisiselKurum = kurumHaritasi.get(KISISEL_KURUM);
  const kisiselTaslak = kisiselKurum ? gmOnce(oturanli.filter((t) => t.tanim.kurum === KISISEL_KURUM)) : [];
  const kisiselOdalar = kisiselTaslak.map((t) => odaya(t));
  const gmGenislik = cekirdek[0]?.oda.gm === true ? dogalGenislik(cekirdek[0].oda) : 0;
  // Girdiden süzülmüş kişisel odalar (host kayıt modu) nötr ölçüyle sayılır; geçersiz değer yok sayılır.
  const olcuGenislik = mod.suitOdaDolulugu
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .reduce((t, n) => t + odaGenisligi(n), 0);
  const genislik = Math.max(
    PATRON_ODA_GENISLIK, 2 * gmGenislik, kisiselOdalar.reduce((t, o) => t + dogalGenislik(o), 0), olcuGenislik,
  );
  const kisiselVar = !mod.kayitModu && kisiselKurum !== undefined && kisiselOdalar.length > 0;
  const suit: PatronSuiti = {
    sahip: kisiselVar && kisiselKurum ? kurumSahibi(kisiselKurum) : ortakSahip(PATRON_KANAT, 'Patron Süiti'),
    patron: patronOdasi(genislik),
    guney: kisiselVar ? kisiselOdalar : [toplantiOdasi(genislik)],
    genislik,
  };

  const galeri: PlanOdasi[] = [];
  const diger: PlanOdasi[] = [];
  for (const k of kurumlar) {
    if (!kurumHaritasi.has(k.id) || k.id === KISISEL_KURUM) continue;
    const odalari = oturanli.filter((t) => t.tanim.kurum === k.id);
    if (!mod.prestijModu) {
      diger.push(...planla(gmOnce(odalari), kurumSahibi(k)));
      continue;
    }
    if (!prestijliMi(k)) {
      for (const t of odalari) uyarilar.push(`Oda "${t.tanim.id}" prestijsiz kurumda; kanat açılmadı`);
      continue;
    }
    // Temsil odası: YAML'da açıkça işaretli oda; yoksa sentetik `kanat:<kurum>` (boş olabilir).
    const temsil = [...taslaklar.values()].find((t) => t.tanim.kurum === k.id && t.tanim.temsil === true)
      ?? taslaklar.get(sentetikOdaId(k.id));
    if (!temsil) continue;
    const sahip = kurumSahibi(k);
    galeri.push({ oda: odaya(temsil, true), sahip });
    diger.push(...planla(gmOnce(odalari.filter((t) => t !== temsil)), sahip));
  }

  const proje = planla(oturanli.filter((t) => t.ortakProje), ortakSahip(PROJE_KANAT, 'Proje Odaları'));
  return { suit, cekirdek, galeri, diger, proje };
}
