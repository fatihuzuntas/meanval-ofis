// `sahne.yerlesim` (plan §12, §22.4; v4 §26.5; lead kararı c): host, onaylı ofis.yaml + GitHub
// envanter kayıtları + canlı koşu durumundan @ofis/yerlesim girdisini üretir. Süreç/ağ yok: envanter
// yalnız yerel depodan okunur; Git remote eşleşmesi (pano/M9 ile aynı kural) `git` çalıştırılmadan
// `.git/config` dosyasından okunur. Kayıt modunda kişisel kanat (odalar, çalışanlar, kanattaki projeler)
// hiç gönderilmez; yan binadaki kişisel proje ve kalan adlar çıkışta takma adla süzülür. Sahne GM'siz kalmaz.
import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  ATANMAMIS_KURUM_ROZETI, SAHNE_AD_EN_UZUN, type OfisYaml, type SahneYerlesimGirdisi, type SahneYerlesimSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { envanterKartlariniOku } from '../github/kartlar.js';
import type { EnvanterDeposu } from '../github/depo.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { projeKoku } from '../yasam/git.js';
import { sahneAmblemi } from './amblem.js';

/** Kayıt modunda sahneden tamamen çıkan kurum (yerlesim KISISEL_KURUM ile aynı). */
export const SAHNE_KISISEL_KURUM = 'kisisel';
const VARSAYILAN_DURUM = 'beklemede';
/** Kurumu belirlenmemiş uzak depo kanadı (D7 sahne.ts:62); YAML kurum kimliğiyle çakışamaz. */
export const SAHNE_ATANMAMIS_KURUM = 'atanmamis:uzak';
const CONFIG_SINIRI = 256 * 1024;

/**
 * `origin` adresini süreç başlatmadan okur (`git remote get-url origin` eşdeğeri, D7 sahne.ts:56):
 * `.git` dizini ya da `gitdir:` dosyası (worktree → commondir). `insteadOf` yeniden yazımı uygulanmaz.
 */
export async function dosyadanRemoteOku(kok: string): Promise<string | null> {
  let gitDizini = join(kok, '.git');
  const st = await lstat(gitDizini).catch(() => null);
  if (st === null) return null;
  if (st.isFile()) {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec((await readFile(gitDizini, 'utf8').catch(() => '')).slice(0, 4096));
    if (!m?.[1]) return null;
    gitDizini = resolve(kok, m[1]);
    const ortak = await readFile(join(gitDizini, 'commondir'), 'utf8').catch(() => null);
    if (ortak !== null) gitDizini = resolve(gitDizini, ortak.trim());
  } else if (!st.isDirectory()) return null;
  const metin = await readFile(join(gitDizini, 'config'), 'utf8').catch(() => null);
  if (metin === null || metin.length > CONFIG_SINIRI) return null;
  let origin = false;
  for (const satir of metin.split(/\r?\n/)) {
    if (/^\s*\[/.test(satir)) {
      origin = /^\s*\[\s*remote\s+"origin"\s*\]\s*$/.test(satir);
      continue;
    }
    const url = origin ? /^\s*url\s*=\s*(.+?)\s*$/.exec(satir) : null;
    if (url?.[1]) return url[1];
  }
  return null;
}

export interface SahneKurulumu {
  sunucu: Pick<IpcSunucusu, 'metotKaydet' | 'kayitModu'>;
  db: Db;
  etkin: () => OfisYaml | null;
  ofisYamlYolu: string;
  envanterDeposu: () => EnvanterDeposu;
  saat?: () => number;
}

const tanimli = <T extends object>(n: T): T =>
  Object.fromEntries(Object.entries(n).filter(([, d]) => d !== undefined)) as T;

/** Ad sahne sınırına kırpılır; sonda yarım vekil çift (emoji) bırakılmaz. */
function adKirp(ad: string | undefined): string | undefined {
  if (ad === undefined || ad.length <= SAHNE_AD_EN_UZUN) return ad;
  const kirpik = ad.slice(0, SAHNE_AD_EN_UZUN);
  return /[\uD800-\uDBFF]$/.test(kirpik) ? kirpik.slice(0, -1) : kirpik;
}

/** YAML'dan yerleşim girdisi; kayıt modunda amblem anahtarları ve proje adları çıkarılır. */
export function yamlGirdisi(yaml: OfisYaml, kayitModu = false): SahneYerlesimGirdisi {
  return {
    kurumlar: Object.entries(yaml.kurumlar).map(([id, k]) => tanimli({
      id, ad: k.ad, renk: k.renk, arsiv: k.arsiv, prestijli: k.prestijli, amblem: kayitModu ? undefined : k.amblem,
    })),
    odalar: (yaml.odalar ?? []).map((o) => tanimli({ id: o.id, ad: o.ad, kurum: o.kurum, renk: o.renk, tur: o.tur })),
    calisanlar: (yaml.calisanlar ?? []).map((c) => tanimli({ id: c.id, oda: c.oda, tur: c.tur })),
    projeler: Object.entries(yaml.projeler ?? {}).map(([id, p]) => tanimli({
      id, kurum: p.kurum, durum: p.durum ?? VARSAYILAN_DURUM, oda: p.oda, ad: kayitModu ? undefined : adKirp(p.ad),
    })),
  };
}

/** Ortak alan durumları (geçici pod, salon, arşiv rafı; ana binanın içinde): ortaktır, kurum kanadına ait değildir (v4 §26.5). */
const YAN_BINA: ReadonlySet<string> = new Set(['gecici', 'beklemede', 'arsiv']);

/**
 * Kişisel kanadı çıkarır (kayıt modu): kişisel kurumun odaları, çalışanları ve kanattaki projeleri gider.
 * Ortak yan binadaki kişisel kuruma bağlı proje (`is` sınıfı) diğerleri gibi kalır ve çıkışta takma ad
 * alır (v4 §26.5, D8 sahne.ts:84); kurum kaydı yalnız böyle bir proje varken renk için kalır.
 */
export function kisiselSuz(g: SahneYerlesimGirdisi): SahneYerlesimGirdisi {
  const kisiselOdalar = new Set(g.odalar.filter((o) => o.kurum === SAHNE_KISISEL_KURUM).map((o) => o.id));
  const projeler = g.projeler.flatMap((p) => {
    const kisiselKanat = p.kurum === SAHNE_KISISEL_KURUM || (p.oda !== undefined && kisiselOdalar.has(p.oda));
    if (!kisiselKanat) return [p];
    if (!YAN_BINA.has(p.durum)) return [];
    if (p.oda === undefined || !kisiselOdalar.has(p.oda)) return [p];
    const odasiz = { ...p };
    delete odasiz.oda;
    return [odasiz];
  });
  const kisiselKalir = projeler.some((p) => p.kurum === SAHNE_KISISEL_KURUM);
  return {
    kurumlar: g.kurumlar.filter((k) => k.id !== SAHNE_KISISEL_KURUM || kisiselKalir),
    odalar: g.odalar.filter((o) => !kisiselOdalar.has(o.id)),
    calisanlar: g.calisanlar.filter((c) => !kisiselOdalar.has(c.oda)),
    projeler,
  };
}

/**
 * Nötr süit ölçüsü (astra bulgu 7): kişisel kurum odası başına oturan sayısı (çalışan + kanattaki aktif proje),
 * YAML sırasıyla (GM odası önce), boş oda hariç. @ofis/yerlesim `coz`/`odaBul` ile aynı kural: ilk görülen oda kimliği geçerli;
 * odası kişisel olmayan ya da yazılmamış aktif kişisel proje ilk kişisel odaya, oda yoksa sentetik kanat odasına.
 * Süzgeçten ÖNCE hesaplanır; ad/kimlik taşımaz. Kişisel kurum yok ya da arşivliyse boş.
 */
export function suitOdaDolulugu(g: SahneYerlesimGirdisi): number[] {
  const kurumlar = new Map(g.kurumlar.filter((k) => k.arsiv !== true).map((k) => [k.id, k]));
  if (!kurumlar.has(SAHNE_KISISEL_KURUM)) return [];
  const sayac = new Map<string, number>();
  const gorulen = new Set<string>();
  for (const o of g.odalar) {
    if (o.kurum !== undefined && !kurumlar.has(o.kurum)) continue;
    if (gorulen.has(o.id)) continue;
    gorulen.add(o.id);
    if (o.kurum === SAHNE_KISISEL_KURUM) sayac.set(o.id, 0);
  }
  const ekle = (id: string): void => void sayac.set(id, (sayac.get(id) ?? 0) + 1);
  const gm = new Set<string>();
  for (const c of g.calisanlar) {
    if (!sayac.has(c.oda)) continue;
    ekle(c.oda);
    if (c.tur === 'yonetim') gm.add(c.oda);
  }
  const ilk = [...sayac.keys()][0];
  for (const p of g.projeler) {
    if (p.kurum !== SAHNE_KISISEL_KURUM || p.durum !== 'aktif' || p.uzak === true) continue;
    ekle(p.oda !== undefined && sayac.has(p.oda) ? p.oda : (ilk ?? `kanat:${SAHNE_KISISEL_KURUM}`));
  }
  // Yerleşim gibi GM odası önce (toplam aynı; sıra ölçüyü kesin eşler).
  const dolu = [...sayac].filter(([, n]) => n > 0);
  return [...dolu.filter(([id]) => gm.has(id)), ...dolu.filter(([id]) => !gm.has(id))].map(([, n]) => n);
}

/** Önerilen ofis tohumundaki yönetim çalışanı (@ofis/yerlesim tohum.ts `GM_ID`; host bağımlılık eklemez). */
export const SAHNE_GM_ID = 'genel-mudur';
const SAHNE_GM_ODASI = { id: 'yonetim', ad: 'Genel Müdür' } as const;

/** Boş/eksik ofis.yaml'da yönetim çalışanı yoksa GM eklenir: sahne asla GM'siz kalmaz (W9a madde 3). */
export function gmTamamla(g: SahneYerlesimGirdisi): SahneYerlesimGirdisi {
  if (g.calisanlar.some((c) => c.tur === 'yonetim')) return g;
  const mevcutOda = g.odalar.find((o) => o.id === SAHNE_GM_ODASI.id);
  const odaId = mevcutOda === undefined || mevcutOda.kurum === undefined ? SAHNE_GM_ODASI.id : 'yonetim-gm';
  const odalar = g.odalar.some((o) => o.id === odaId) ? g.odalar : [{ ...SAHNE_GM_ODASI, id: odaId }, ...g.odalar];
  const kimlikler = new Set([...g.calisanlar.map((c) => c.id), ...g.projeler.map((p) => p.id)]);
  const id = kimlikler.has(SAHNE_GM_ID) ? `${SAHNE_GM_ID}-gm` : SAHNE_GM_ID;
  return { ...g, odalar, calisanlar: [{ id, oda: odaId, tur: 'yonetim' }, ...g.calisanlar] };
}

async function uzakProjeler(k: SahneKurulumu, yaml: OfisYaml): Promise<SahneYerlesimGirdisi['projeler']> {
  // Süreçsiz: açık `repoId`, `.git/config` origin adresi ve yerel klon yolu eşleşmesi bağlı sayılır.
  const { kayitlar, kartlar } = await envanterKartlariniOku(k.envanterDeposu(), yaml,
    (yol) => dosyadanRemoteOku(projeKoku(yol, k.ofisYamlYolu)));
  const yerelKokler = new Set(Object.values(yaml.projeler ?? {}).flatMap((p) => p.yol ? [resolve(projeKoku(p.yol, k.ofisYamlYolu))] : []));
  const kurumlar = new Set(Object.keys(yaml.kurumlar));
  return kartlar.flatMap((kart, i) => {
    const yol = kayitlar[i]?.localPath ?? null;
    if (kart.projeId !== null || kart.effectiveState === 'haric' || (yol !== null && yerelKokler.has(resolve(yol)))) return [];
    // Pano "Atanmamış" gösterirken sahne de varsayılan kuruma yerleştirmez.
    const kurum = kart.kurumId !== null && kurumlar.has(kart.kurumId) ? kart.kurumId : SAHNE_ATANMAMIS_KURUM;
    return [{ id: kart.id, kurum, durum: kart.effectiveState, uzak: true }];
  });
}

/** Etkin koşusu olan çalışanlar; kayıt modunda yalnız `is` görevin koşusu sayılır (D9 sahneGirdisi.ts:52). */
export function calisiyor(db: Db, kayitModu = false): string[] {
  return db.all<{ employee_id: string }>(`
    SELECT DISTINCT s.employee_id FROM run r JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id
    WHERE r.status IN ('basliyor', 'calisiyor', 'onay_bekliyor')${kayitModu ? " AND COALESCE(t.sensitivity, 'is') = 'is'" : ''}
    ORDER BY s.employee_id
  `).map((s) => s.employee_id);
}

export async function sahneYerlesimi(k: SahneKurulumu): Promise<SahneYerlesimSonucu> {
  const yaml = k.etkin();
  const baslangicModu = k.sunucu.kayitModu.acik;
  const uzak = yaml === null ? [] : await uzakProjeler(k, yaml).catch(() => []);
  // İstek sürerken mod açıldıysa da kişisel kanat ve amblem anahtarları süzülür.
  const kayitModu = baslangicModu || k.sunucu.kayitModu.acik;
  const bos: SahneYerlesimGirdisi = { kurumlar: [], odalar: [], calisanlar: [], projeler: [] };
  let girdi = bos;
  if (yaml !== null) {
    const temel = yamlGirdisi(yaml, kayitModu);
    const atanmamis = uzak.some((p) => p.kurum === SAHNE_ATANMAMIS_KURUM)
      ? [{ id: SAHNE_ATANMAMIS_KURUM, ad: ATANMAMIS_KURUM_ROZETI }] : [];
    girdi = { ...temel, kurumlar: [...temel.kurumlar, ...atanmamis], projeler: [...temel.projeler, ...uzak] };
  }
  // Süit ölçüsü süzgeçten önce: kayıt modunda Toplantı Odası kişisel odaların ayak izini korur (bulgu 7).
  const olcu = suitOdaDolulugu(girdi);
  if (kayitModu) girdi = kisiselSuz(girdi);
  if (olcu.length > 0) girdi = { ...girdi, suitOdaDolulugu: olcu };
  girdi = gmTamamla(girdi);
  const calisanIdleri = new Set(girdi.calisanlar.map((c) => c.id));
  // Sahip adı serbest metindir: amblem anahtarları gibi kayıt modunda hiç gönderilmez.
  const sahipAdi = kayitModu ? undefined : adKirp(yaml?.ofis.sahip?.ad);
  return {
    girdi, kayitModu, calisiyor: calisiyor(k.db, kayitModu).filter((id) => calisanIdleri.has(id)),
    observedAt: (k.saat ?? Date.now)(),
    ...(sahipAdi === undefined ? {} : { sahip: { ad: sahipAdi } }),
  };
}

export function sahneMetotlariKaydet(k: SahneKurulumu): void {
  k.sunucu.metotKaydet('sahne.yerlesim', () => sahneYerlesimi(k), { roller: ['ui'] });
  k.sunucu.metotKaydet('sahne.amblem', (params) => sahneAmblemi(k, params), { roller: ['ui'] });
}
