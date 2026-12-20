// Aktif proje sorumlusunun odası: kendi kurum kanadı ya da (prestij kuralında) ortak proje odası.
import type { OdaTaslagi, YanProje } from './cozum.js';
import {
  KISISEL_KURUM, TASINAN_GM_ODA_ID, TASINAN_ROL_ODA_ID, sentetikEkipOdaId, sentetikOdaId, sentetikProjeOdaId,
} from './kimlikler.js';
import { KURUM_ODASI_KAPASITE, PROJE_ODASI_KAPASITE } from './sabitler.js';
import type { KurumGirdisi, ProjeGirdisi } from './tipler.js';

/** Kendi prestijli kanadı olan kurum; `kisisel` hiçbir zaman prestijli sayılmaz. */
export function prestijliMi(k: KurumGirdisi): boolean {
  return k.prestijli === true && k.id !== KISISEL_KURUM;
}

/** Ortak proje odasındaki proje sorumlusu sayısı PROJE_ODASI_KAPASITE'ye ulaştı mı (çalışanlar sayılmaz). */
function ortakDolu(t: OdaTaslagi): boolean {
  return t.oturanlar.filter((o) => o.projeId !== null).length >= PROJE_ODASI_KAPASITE;
}

/** Kurum odasındaki proje sorumlusu sayısı KURUM_ODASI_KAPASITE'ye ulaştı mı (çalışanlar sayılmaz). */
function kurumDolu(t: OdaTaslagi): boolean {
  return t.oturanlar.filter((o) => o.projeId !== null).length >= KURUM_ODASI_KAPASITE;
}

/**
 * Proje sorumlusu kendi kurum kanadında oturur: YAML odası başka kanattaysa yok sayılır. Açıkça seçilmiş
 * ortak proje odası her kurum için geçerlidir. Açık seçim sınırsızdır; örtük yerleşim (Kişisel hariç)
 * KURUM_ODASI_KAPASITE'si dolmamış ilk odayı alır: YAML odaları, `kanat:<kurum>`, sonra "Ekip N" taşma odaları.
 */
export function odaBul(
  p: ProjeGirdisi,
  taslaklar: Map<string, OdaTaslagi>,
  kurumHaritasi: Map<string, KurumGirdisi>,
  uyarilar: string[],
): OdaTaslagi {
  if (p.oda !== undefined) {
    const istenen = taslaklar.get(p.oda);
    if (istenen && (istenen.tanim.kurum === p.kurum || (istenen.ortakProje && !ortakDolu(istenen)))) return istenen;
    uyarilar.push(istenen?.ortakProje === true
      ? `Proje "${p.id}" için seçilen ortak oda "${p.oda}" dolu; kanat odasına alındı`
      : `Proje "${p.id}" odası "${p.oda}" kendi kurum kanadında değil; kanat odasına alındı`);
  }
  const yaml = [...taslaklar.values()].filter((t) => t.tanim.kurum === p.kurum && !t.sentetik);
  // Kişisel kapasitesiz kalır: host `suitOdaDolulugu` kayıt modu ayak izini bu kuralla ölçer.
  if (p.kurum === KISISEL_KURUM) return yaml[0] ?? sentetikKurumOdasi(p.kurum, taslaklar, kurumHaritasi);
  const bos = yaml.find((t) => !kurumDolu(t));
  if (bos) return bos;
  const kanat = taslaklar.get(sentetikOdaId(p.kurum));
  if (kanat === undefined && yaml.length === 0) return sentetikKurumOdasi(p.kurum, taslaklar, kurumHaritasi);
  if (kanat !== undefined && !kurumDolu(kanat)) return kanat;
  return ekipOdasi(p.kurum, taslaklar, kurumHaritasi);
}

/** Kurumun dolmamış ilk "Ekip N" taşma odası; hepsi doluysa sonraki açılır. */
function ekipOdasi(kurumId: string, taslaklar: Map<string, OdaTaslagi>, kurumHaritasi: Map<string, KurumGirdisi>): OdaTaslagi {
  for (let sira = 1; ; sira++) {
    const id = sentetikEkipOdaId(kurumId, sira);
    const var_ = taslaklar.get(id);
    if (var_ && kurumDolu(var_)) continue;
    if (var_) return var_;
    const kurum = kurumHaritasi.get(kurumId);
    const yeni: OdaTaslagi = {
      tanim: { id, ad: `${kurum?.ad ?? kurumId} · Ekip ${sira}`, kurum: kurumId, renk: kurum?.renk },
      sentetik: true, ortakProje: false, oturanlar: [], gm: false,
    };
    taslaklar.set(id, yeni);
    return yeni;
  }
}

function sentetikKurumOdasi(kurumId: string, taslaklar: Map<string, OdaTaslagi>, kurumHaritasi: Map<string, KurumGirdisi>): OdaTaslagi {
  const id = sentetikOdaId(kurumId);
  let sentetik = taslaklar.get(id);
  if (!sentetik) {
    const kurum = kurumHaritasi.get(kurumId);
    sentetik = {
      tanim: { id, ad: kurum?.ad ?? kurumId, kurum: kurumId, renk: kurum?.renk },
      sentetik: true, ortakProje: false, oturanlar: [], gm: false,
    };
    taslaklar.set(id, sentetik);
  }
  return sentetik;
}

/**
 * Prestijli kurumun temsil odası her zaman vardır: YAML'da açıkça işaretli (`temsil: true`) oda yoksa sentetik
 * `kanat:<kurum>` açılır (boş olabilir). İş Kabul'ün oturduğu sıradan bir kurum odası temsil sayılmaz.
 */
export function temsilOdasiniGaranti(k: KurumGirdisi, taslaklar: Map<string, OdaTaslagi>): void {
  for (const t of taslaklar.values()) if (t.tanim.kurum === k.id && t.tanim.temsil === true) return;
  sentetikKurumOdasi(k.id, taslaklar, new Map([[k.id, k]]));
}

/**
 * Prestijsiz kurumların aktif projeleri: açıkça seçilmiş ortak proje odası; yoksa en az dolu YAML ortak
 * odası (eşitlikte YAML sırası); hepsi doluysa ya da YAML'da hiç yoksa girdi sırasıyla
 * PROJE_ODASI_KAPASITE'lik "Proje Odası N". YAML odaları da PROJE_ODASI_KAPASITE projeyi aşmaz.
 */
export function ortakOdalaraYerlestir(
  bekleyen: readonly YanProje[],
  istek: ReadonlyMap<string, string>,
  taslaklar: Map<string, OdaTaslagi>,
  uyarilar: string[],
): void {
  const yamlOrtak = [...taslaklar.values()].filter((t) => t.ortakProje && !t.sentetik);
  let sentetikSira = 0;
  for (const p of bekleyen) {
    const oturan = { id: p.projeId, projeId: p.projeId, ortak: { kurumId: p.kurumId, renk: p.renk } };
    const istenenId = istek.get(p.projeId);
    const istenen = istenenId === undefined ? undefined : taslaklar.get(istenenId);
    if (istenen?.ortakProje === true && !ortakDolu(istenen)) {
      istenen.oturanlar.push(oturan);
      continue;
    }
    if (istenen?.ortakProje === true) {
      uyarilar.push(`Proje "${p.projeId}" için seçilen ortak oda "${istenenId}" dolu; başka ortak odaya alındı`);
    } else if (istenenId !== undefined) {
      uyarilar.push(`Proje "${p.projeId}" prestijsiz kurumda; "${istenenId}" yerine ortak proje odasına alındı`);
    }
    const enAz = yamlOrtak.filter((t) => !ortakDolu(t)).reduce<OdaTaslagi | undefined>(
      (m, t) => (m === undefined || t.oturanlar.length < m.oturanlar.length ? t : m), undefined,
    );
    if (enAz) {
      enAz.oturanlar.push(oturan);
      continue;
    }
    sentetikProjeOdasi(Math.floor(sentetikSira / PROJE_ODASI_KAPASITE) + 1, taslaklar).oturanlar.push(oturan);
    sentetikSira++;
  }
}

function sentetikProjeOdasi(sira: number, taslaklar: Map<string, OdaTaslagi>): OdaTaslagi {
  let id = sentetikProjeOdaId(sira);
  let var_ = taslaklar.get(id);
  // YAML'da aynı kimlikte başka tür oda varsa kimlik ayrıştırılır.
  while (var_ && !(var_.sentetik && var_.ortakProje)) {
    id = `${id}-s`;
    var_ = taslaklar.get(id);
  }
  if (var_) return var_;
  const yeni: OdaTaslagi = {
    tanim: { id, ad: `Proje Odası ${sira}`, tur: 'ortak-proje' }, sentetik: true, ortakProje: true, oturanlar: [], gm: false,
  };
  taslaklar.set(id, yeni);
  return yeni;
}

/** Prestij düzeninde kanat almayan oda: prestijsiz (Kişisel dışı) kurumun odası. */
export function kanatsizKurumOdasi(t: OdaTaslagi, kurumHaritasi: Map<string, KurumGirdisi>): boolean {
  const k = t.tanim.kurum === undefined ? undefined : kurumHaritasi.get(t.tanim.kurum);
  return k !== undefined && k.id !== KISISEL_KURUM && !prestijliMi(k);
}

export interface TasinanCalisan {
  readonly id: string;
  readonly yonetim: boolean;
}

/**
 * Kanadı açılmayan odalardaki çalışanlar sahneden düşmez: yönetim çalışanı çekirdekteki GM odasına (yoksa
 * çekirdekte açılan GM odasına), diğerleri ortak çekirdekteki taşınan rol odasına oturur (girdi sırası).
 */
export function calisanlariTasi(tasinan: readonly TasinanCalisan[], taslaklar: Map<string, OdaTaslagi>): void {
  const cekirdek = (id: string, ad: string): OdaTaslagi => {
    let t = taslaklar.get(id);
    if (!t) {
      t = { tanim: { id, ad }, sentetik: true, ortakProje: false, oturanlar: [], gm: false };
      taslaklar.set(id, t);
    }
    return t;
  };
  for (const c of tasinan) {
    const oturan = { id: c.id, projeId: null, ortak: null };
    if (!c.yonetim) {
      cekirdek(TASINAN_ROL_ODA_ID, 'Ortak Çalışma Odası').oturanlar.push(oturan);
      continue;
    }
    const gm = [...taslaklar.values()].find((t) => t.gm && t.tanim.kurum === undefined && !t.ortakProje)
      ?? cekirdek(TASINAN_GM_ODA_ID, 'Genel Müdür');
    gm.oturanlar.push(oturan);
    gm.gm = true;
  }
}
