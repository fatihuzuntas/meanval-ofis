// Netleştirme kompozisyonu (`m5Kur` içinden): tüm kaynakları (GitHub envanteri, keşif, Coolify,
// müşteri yansıması, bağlar, yerel klasörler) ağsız okur; yazım `DefterYazmaIstemcisi` + `showcaseBagiAl`
// ile onaylı gider. Açılışta sıfır iş (boş ofis sıfır ağ/disk taraması).
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { istanbulGunu } from '../finans/tarih.js';
import type { EnvanterDeposu } from '../github/depo.js';
import type { KesifServisi } from '../kesif/servis.js';
import type { BagDepo } from '../musteri/bagDepo.js';
import type { MusteriServisi } from '../musteri/servis.js';
import { klasorleriTara } from '../netlestirme/klasorTara.js';
import type { KumeleCoolifyGirdisi, KumeleKesifGirdisi } from '../netlestirme/kumele.js';
import { netlestirmeMetotlariKaydet, type NetlestirmeKayitSunucusu } from '../netlestirme/rpc.js';
import { NetlestirmeServisi } from '../netlestirme/servis.js';
import { NetlestirmeYazici } from '../netlestirme/yazim.js';
import type { OlayYazici } from '../olayYazici.js';
import type { CoolifyEnvanteri } from '../ortamlar/coolify/envanter.js';
import type { OrtamlarServisi } from '../ortamlar/coolify/servis.js';
import { showcaseBagiAl, type OfisYamlBagi } from '../showcase/bag.js';
import type { DefterYazmaIstemcisi } from '../showcase/defterYazma.js';
import { projeKoku } from '../yasam/git.js';
import { kasaFqdnleri, type OneriDisBaglari } from './oneri.js';

export interface NetlestirmeKurulumu {
  sunucu: NetlestirmeKayitSunucusu;
  db: Db;
  etkin: () => OfisYaml | null;
  ofisYamlYolu: string;
  yazici: Pick<OlayYazici, 'yaz'>;
  musteri: Pick<MusteriServisi, 'depo' | 'esitle'>;
  bagDepo: BagDepo;
  defter: Pick<DefterYazmaIstemcisi, 'hedef' | 'changeset'>;
  kesif: KesifServisi;
  ortamlar: Pick<OrtamlarServisi, 'coolifyDurumu'>;
  coolifyEnvanter: CoolifyEnvanteri;
  envanterDepo?: Pick<EnvanterDeposu, 'tumRepolar'>;
  yamlBagi?: OfisYamlBagi;
  faturalar?: OneriDisBaglari['faturalar'];
  saat?: () => number;
}

export interface NetlestirmeKatmani {
  servis: NetlestirmeServisi;
  yazici: NetlestirmeYazici;
}

function jsonListe(ham: string | undefined): string[] {
  try {
    const d: unknown = JSON.parse(ham ?? '[]');
    return Array.isArray(d) ? d.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function coolifyTopla(
  ortamlar: Pick<OrtamlarServisi, 'coolifyDurumu'>,
  envanter: CoolifyEnvanteri,
): { ipler: ReadonlySet<string>; uygulamalar: KumeleCoolifyGirdisi[] } {
  const canliDurum = new Map<string, boolean>();
  for (const panel of ortamlar.coolifyDurumu()) {
    for (const u of panel.uygulamalar) {
      canliDurum.set(`${panel.panelId}:${u.uuid}`, u.durum === 'running');
    }
  }
  const map = new Map<string, KumeleCoolifyGirdisi>();
  for (const e of envanter.oku()) {
    for (const u of e.uygulamalar) {
      const anahtar = `${e.panelId}:${u.uuid}`;
      map.set(anahtar, {
        panelId: e.panelId, uuid: u.uuid, ad: u.ad, fqdnler: u.fqdnler, repo: u.repo,
        canli: canliDurum.get(anahtar) ?? true,
      });
    }
  }
  for (const panel of ortamlar.coolifyDurumu()) {
    for (const u of panel.uygulamalar) {
      const anahtar = `${panel.panelId}:${u.uuid}`;
      if (map.has(anahtar)) continue;
      map.set(anahtar, {
        panelId: panel.panelId, uuid: u.uuid, ad: u.ad,
        fqdnler: u.fqdn, repo: null, canli: u.durum === 'running',
      });
    }
  }
  return { ipler: envanter.bizimIpler(), uygulamalar: [...map.values()] };
}

function kesifTopla(kesif: KesifServisi): KumeleKesifGirdisi[] {
  return kesif.adaylar().map((aday) => {
    const ozet = kesif.depo.sicilOzeti(aday.alan);
    const dg = ozet.dogrulanmis;
    const ms = dg?.bitis == null ? Number.NaN : Date.parse(dg.bitis);
    const bitisGun = Number.isFinite(ms) ? istanbulGunu(ms) : null;
    const dns = kesif.depo.dnsSon(aday.alan);
    return {
      alan: aday.alan,
      fqdnler: aday.fqdnler,
      bitisGun,
      bitisKaynagi: dg?.kaynak ?? null,
      bitisDogrulamaAt: dg?.gozlem_at ?? null,
      kayitSirketi: dg?.kayit_sirketi ?? null,
      aKayitlari: dns?.durum === 'tamam' ? jsonListe(dns.a_json) : [],
      cname: dns?.durum === 'tamam' ? dns.cname : null,
    };
  });
}

export function netlestirmeKur(k: NetlestirmeKurulumu): NetlestirmeKatmani {
  const saat = k.saat ?? Date.now;
  const yolCoz = (yol: string): string => projeKoku(yol, k.ofisYamlYolu);
  const klasorKoku = (): string | null => {
    const veri = k.etkin();
    if (veri === null) return null;
    const ham = veri.ofis.projeKoku ?? veri.github?.klonKoku ?? join(homedir(), 'Documents', 'Projelerim');
    return yolCoz(ham);
  };
  const servis = new NetlestirmeServisi({
    db: k.db, musteriDepo: k.musteri.depo, bagDepo: k.bagDepo, yazici: k.yazici, saat,
    kaynaklar: {
      repolar: () => (k.envanterDepo?.tumRepolar() ?? []).map((r) => ({
        normalizedFullName: r.normalizedFullName, owner: r.owner, roles: r.roles,
        localPath: r.localPath, isArchived: r.metadata.isArchived,
      })),
      coolify: () => coolifyTopla(k.ortamlar, k.coolifyEnvanter),
      kesif: () => kesifTopla(k.kesif),
      klasorler: () => { const kok = klasorKoku(); return kok === null ? [] : klasorleriTara(kok); },
      etkin: k.etkin,
      yolCoz,
      kasaFqdnleri: () => kasaFqdnleri(k.faturalar),
    },
  });
  const yazici = new NetlestirmeYazici({
    db: k.db, depo: servis.depo, musteriDepo: k.musteri.depo, defter: k.defter,
    configOzeti: (hedef) => (k.yamlBagi === undefined ? hedef : showcaseBagiAl(k.yamlBagi, hedef)),
    kartGorunumu: (kume) => servis.kartDetay(kume),
    esitle: () => { void k.musteri.esitle().catch(() => undefined); },
    olay: () => { servis.olay(); },
    saat,
  });
  netlestirmeMetotlariKaydet(k.sunucu, servis, yazici);
  return { servis, yazici };
}
