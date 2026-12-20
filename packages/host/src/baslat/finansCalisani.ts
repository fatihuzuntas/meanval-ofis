// Finans çalışanı kompozisyonu (spike S15): adaptörler müşteri/öneri servislerinden önce kurulur, bu yüzden çözücü
// geç bağlanır. `bagla` öncesi, çalışan `mcpProfili: finans` değilse, görev `'is'` hassasiyetindeyse, kayıt modu açıksa
// ya da etkin Showcase hedefi yansımanın kaynağı değilse çözücü null döner. Salt okunur koşu yalnız okuma araçlarını
// alır. Doğrudan yazım yalnız UI `gorev.olustur` kökenli (`gorev_kokeni`) tek adımlı görevde. SDK tembel yüklenir.
import type { OfisYaml } from '@ofis/contracts';
import type { FinansMcpCozucu } from '../adapters/claude/sdk.js';
import type { BakimServisi } from '../bakim/servis.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import { gitIlkOku, gitIlkYaz } from '../defter/depo.js';
import { ilkCommitZamani } from '../defter/servis.js';
import { SiteIsiServisi } from '../ekis/siteServis.js';
import { EksikIslemServisi } from '../eksik/islemKartAc.js';
import { acikEksikKartlari, EksikKartServisi } from '../eksik/kartAc.js';
import { EksikServisi } from '../eksik/servis.js';
import type { FaturaServisi } from '../fatura/servis.js';
import type { M5Katmani } from './m5.js';
import { FINANS_DOGRUDAN_YAZIM, finansAraclari, finansMcpKur, YazimKuyrugu, type SdkMcpKurucu } from '../finansCalisani/index.js';
import type { HizSaati } from '../finansCalisani/hiz.js';
import type { FinansKosu, FinansServisleri, MusteriKapisi, UygulayiciKapisi } from '../finansCalisani/tipler.js';
import { FiyatDepo } from '../fiyat/depo.js';
import type { BagDepo } from '../musteri/bagDepo.js';
import type { OneriKancalari } from '../oneri/rpc.js';
import type { OneriServisi } from '../oneri/servis.js';
import { projeKoku } from '../yasam/git.js';

export interface FinansCalisaniKurulumu {
  db: Db;
  etkin: () => OfisYaml | null;
  kayitModu: Pick<KayitModu, 'acik'>;
  ofisYamlYolu: string;
  log?: (s: string) => void;
  saat?: () => number;
  /** Test: SDK sunucu kurucusu (varsayılan tembel `import('@anthropic-ai/claude-agent-sdk')`). */
  sdkKurucu?: () => Promise<SdkMcpKurucu>;
  /** Test: yazım kuyruğunun saati. */
  hizSaati?: HizSaati;
  /** Test: ilk commit okuyucu (varsayılan sertleştirilmiş yerel git). */
  ilkCommit?: (yol: string) => Promise<number | null>;
}

/** `m5Kur` sonrası bağlanan servisler (Onay kutusu katmanı ve müşteri yansıması). */
export interface FinansBaglari {
  musteri: MusteriKapisi;
  oneri: OneriServisi;
  uygulayici: UygulayiciKapisi;
  bag: Pick<BagDepo, 'liste'>;
  bakim: () => BakimServisi | null;
  fatura: () => FaturaServisi | null;
  /** `oneri.*` RPC kancaları (kur önbelleği, elle kur izi); verilirse yazımda da çalışır. */
  kancalar?: OneriKancalari;
}

export interface FinansCalisani {
  finansMcp: FinansMcpCozucu;
  bagla(bag: FinansBaglari): void;
}

interface GorevBilgisi {
  task_id: string; sensitivity: string; source: string; plan_json: string | null; idx: number; rutin: number; ui: number;
}

const ETKIN_KOSU = "('basliyor', 'calisiyor', 'onay_bekliyor')";

function gorevBilgisi(db: Db, runId: string): GorevBilgisi | null {
  return db.get<GorevBilgisi>(`SELECT t.id AS task_id, t.sensitivity, t.source, t.plan_json, s.idx,
      EXISTS (SELECT 1 FROM routine_fire f WHERE f.task_id = t.id) AS rutin,
      EXISTS (SELECT 1 FROM env_snapshot e WHERE e.kind = 'gorev_kokeni' AND e.target = t.id
        AND json_extract(e.data_json, '$.kokeni') = 'ui') AS ui
    FROM run r JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id WHERE r.id = ?`, runId) ?? null;
}

/** UI `gorev.olustur` ile açılmış tek adımlı görev; GM kısayolu, rutin, not ataması ve zincir adımı değil. */
export function kullaniciGorevi(g: GorevBilgisi): boolean {
  return g.ui === 1 && g.source === 'kullanici' && g.plan_json === null && g.rutin === 0 && g.idx === 0;
}

/** Yansımanın kaynak hedefi etkin `crm.url` ile aynı köken mi (https). */
export function hedefEslesir(yansimaHedefi: string | null, crmUrl: string | undefined): boolean {
  if (yansimaHedefi === null || crmUrl === undefined) return false;
  try {
    const a = new URL(crmUrl);
    return a.protocol === 'https:' && new URL(yansimaHedefi).origin === a.origin;
  } catch {
    return false;
  }
}

function projeYollariKur(k: FinansCalisaniKurulumu, bag: FinansBaglari['bag']): FinansServisleri['projeYollari'] {
  return (musteriId) => {
    const projeler = k.etkin()?.projeler ?? {};
    const yollar = new Map<string, string | null>();
    const ekle = (projeId: string | null, yol: string | undefined): void => {
      if (yol !== undefined && !yollar.has(projeKoku(yol, k.ofisYamlYolu))) yollar.set(projeKoku(yol, k.ofisYamlYolu), projeId);
    };
    for (const b of bag.liste(musteriId)) {
      if (b.durum !== 'onayli') continue;
      if (b.tur === 'proje' && Object.hasOwn(projeler, b.deger)) ekle(b.deger, projeler[b.deger]?.yol);
      if (b.tur === 'repo') for (const [id, p] of Object.entries(projeler)) if (p.repoId === b.deger) ekle(id, p.yol);
      if (b.tur === 'klasor') ekle(null, b.deger);
    }
    return [...yollar].map(([yol, projeId]) => ({ projeId, yol }));
  };
}

export function finansServisleriKur(k: FinansCalisaniKurulumu, b: FinansBaglari): FinansServisleri {
  const saat = k.saat ?? Date.now;
  const fiyatDepo = new FiyatDepo(k.db);
  const eksikKart = new EksikKartServisi(k.db, b.oneri, saat);
  const eksikIslem = new EksikIslemServisi(k.db, b.oneri, saat);
  const eksik = new EksikServisi({ depo: b.musteri.depo, simdi: saat, acikKartlar: () => acikEksikKartlari(k.db) });
  const site = new SiteIsiServisi(b.musteri.depo, { depo: fiyatDepo }, b.oneri, saat);
  const gitOku = k.ilkCommit ?? ((yol: string) => ilkCommitZamani(yol));
  return {
    db: k.db, musteri: b.musteri, uygulayici: b.uygulayici, saat,
    hedefGecerli: () => hedefEslesir(b.musteri.depo.durum().hedef, k.etkin()?.crm?.url),
    oneriListe: (p) => b.oneri.liste(p),
    ...(b.kancalar?.onizlemeOncesi === undefined ? {} : { onizlemeOncesi: b.kancalar.onizlemeOncesi }),
    ...(b.kancalar?.uygulamaSonrasi === undefined ? {} : { uygulamaSonrasi: b.kancalar.uygulamaSonrasi }),
    eksikler: () => eksik.eksikler(),
    kayitKartAc: (p) => eksikKart.kartAc(p),
    islemAc: (p) => eksikIslem.islemAc(p),
    siteKartAc: (p) => site.kartAc(p),
    bakim: b.bakim,
    tarife: () => fiyatDepo.etkin()?.katalog.bakimTarifesi ?? null,
    fatura: b.fatura,
    projeYollari: projeYollariKur(k, b.bag),
    ilkCommit: async (yol, projeId) => {
      const onbellek = projeId === null ? null : gitIlkOku(k.db, projeId);
      if (onbellek !== null && onbellek.yol === yol) return onbellek.zaman;
      const zaman = await gitOku(yol);
      if (zaman !== null && projeId !== null) gitIlkYaz(k.db, projeId, { yol, zaman }, saat());
      return zaman;
    },
  };
}

export function finansCalisaniKur(k: FinansCalisaniKurulumu): FinansCalisani {
  let servisler: FinansServisleri | null = null;
  const kuyruk = new YazimKuyrugu(k.hizSaati);
  let yukleme: Promise<SdkMcpKurucu> | null = null;
  const kurucu = (): Promise<SdkMcpKurucu> => {
    yukleme ??= (k.sdkKurucu?.() ?? import('@anthropic-ai/claude-agent-sdk').then((m) => m.createSdkMcpServer))
      .catch((hata: unknown) => {
        yukleme = null;
        throw hata;
      });
    return yukleme;
  };
  return {
    bagla(b) {
      servisler = finansServisleriKur(k, b);
    },
    finansMcp: async (t) => {
      const s = servisler;
      if (s === null || k.kayitModu.acik || !s.hedefGecerli()) return null;
      if (k.etkin()?.calisanlar?.find((c) => c.id === t.calisanId)?.mcpProfili !== 'finans') return null;
      const g = gorevBilgisi(k.db, t.runId);
      if (g === null || g.sensitivity === 'is') return null;
      const kosu: FinansKosu = {
        runId: t.runId, gorevId: g.task_id, yazabilir: t.erisim === 'tam', yazimSayisi: 0, okunanMusteriler: new Set(),
        dogrudan: FINANS_DOGRUDAN_YAZIM && t.erisim === 'tam' && kullaniciGorevi(g),
        kayitModuAcik: () => k.kayitModu.acik,
        surer: () => k.db.get(`SELECT 1 AS v FROM run WHERE id = ? AND status IN ${ETKIN_KOSU}`, t.runId) !== undefined,
      };
      const sunucu = finansMcpKur(await kurucu(), finansAraclari(s, kosu, kuyruk));
      k.log?.(`finans: ofis-finans koşuya bağlandı (${!kosu.yazabilir ? 'salt okuma' : kosu.dogrudan ? 'doğrudan yazım' : 'yalnız kart'})`);
      return sunucu;
    },
  };
}

/** Açılışta m5 kurulduktan sonra: Onay kutusu yoksa (Showcase bağı yok) çalışan araçsız kalır. */
export function finansCalisaniniBagla(f: FinansCalisani, m5: Pick<M5Katmani, 'oneri' | 'bakim' | 'fatura'>, musteri: MusteriKapisi): void {
  if (m5.oneri === null) return;
  f.bagla({
    musteri, oneri: m5.oneri.servis, uygulayici: m5.oneri.uygulayici, bag: m5.oneri.bag.depo,
    bakim: m5.bakim, fatura: m5.fatura, kancalar: m5.oneri.kancalar,
  });
}
