// Orkestrasyon servis kaydı (plan §11, §3.2 madde 6): kurulumda senkron kurtarma (yarım koşular
// interrupted), `baslat`ta doğrulanmış yetim grupları sonlandırma + kuyruk. Boş ofiste sıfır iş:
// görev gelmedikçe hiçbir sağlayıcı süreci başlamaz, kota yoklaması yalnız `hesap.yokla` ile.
import { join } from 'node:path';
import type { OfisYaml } from '@ofis/contracts';
import type { RuntimeBinleri } from '../adapters/ortak/saglayiciTipi.js';
import type { Db } from '../db.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { KaynakKoruma } from '../kaynak/izleyici.js';
import type { OlayYazici } from '../olayYazici.js';
import { OrkestraServisi, type KosuKancalari } from '../orkestrasyon/index.js';
import { gmMetotlariKaydet, routerKur, type GmRouter } from '../orkestrasyon/router.js';
import type { OfisYamlBagi } from '../showcase/bag.js';
import type { SabitProfil } from '../orkestrasyon/profil.js';
import type { YetenekKosulu } from '../orkestrasyon/yetenekKapisi.js';
import type { YetenekServisi } from '../yetenek/servis.js';
import type { OfisYollari } from '../yollar.js';
import type { AdaptorKaydi } from './adaptorler.js';

export interface OrkestraKurulumu {
  db: Db;
  yazici: OlayYazici;
  yollar: OfisYollari;
  etkin: () => OfisYaml | null;
  adaptorler: AdaptorKaydi;
  bag: OfisYamlBagi;
  runtime: RuntimeBinleri | null;
  configOzeti: () => string | null;
  log: (satir: string) => void;
  saat?: () => number;
  /** Kalkan (ekTalimat), git (once/sonra), artefakt (sonra): baslat/m3.ts. */
  kancalar?: KosuKancalari;
  /** Açık yetenek kapısı (plan §23); yoksa yetenekli görev başlamaz. */
  yetenekOnKosulu?: (yetenekId: string, profil: SabitProfil) => Promise<YetenekKosulu>;
  /** Blender profilli çalışan kapısı (baslat/blenderProfili.ts durumu). */
  blenderKapisi?: (profil: SabitProfil) => YetenekKosulu;
  /** Disk/bellek koruması (yoksa testlerde devre dışı). */
  kaynak?: KaynakKoruma;
}

export function orkestraKur(k: OrkestraKurulumu): OrkestraServisi {
  const servis = new OrkestraServisi({
    db: k.db, olayYaz: (o) => k.yazici.yaz(o), etkin: k.etkin, adaptorler: k.adaptorler,
    veriDizini: k.yollar.veri, ofisYamlYolu: k.yollar.ofisYaml, bag: k.bag, runtime: k.runtime,
    configOzeti: k.configOzeti, log: k.log,
    ...(k.saat === undefined ? {} : { saat: k.saat }),
    ...(k.kancalar === undefined ? {} : { kancalar: k.kancalar }),
    ...(k.yetenekOnKosulu === undefined ? {} : { yetenekOnKosulu: k.yetenekOnKosulu }),
    ...(k.blenderKapisi === undefined ? {} : { blenderKapisi: k.blenderKapisi }),
    ...(k.kaynak === undefined ? {} : { kaynak: k.kaynak }),
  });
  if (servis.kesilenSayisi > 0) k.log(`orkestrasyon: ${servis.kesilenSayisi} yarım koşu interrupted işaretlendi`);
  return servis;
}

export interface GmKurulumu {
  sunucu: IpcSunucusu;
  servis: OrkestraServisi;
  db: Db;
  yazici: OlayYazici;
  yollar: Pick<OfisYollari, 'veri'>;
  etkin: () => OfisYaml | null;
  adaptorler: AdaptorKaydi;
  yetenek: Pick<YetenekServisi, 'liste'>;
  log: (satir: string) => void;
  saat?: () => number;
}

/**
 * GM (plan §11.1, M6): router + zincir + `gm.planla|planOnayla`. Kime seçiliyse router çağrısı 0;
 * yalnız belirsiz iş araçsız Haiku planı ister (kullanıcı eylemiyle). Kurulum süreç/ağ başlatmaz.
 */
export function gmKur(k: GmKurulumu): GmRouter {
  const { router } = routerKur({
    servis: k.servis, db: k.db, olayYaz: (o) => k.yazici.yaz(o), etkin: k.etkin, adaptorler: k.adaptorler,
    yetenekListe: () => k.yetenek.liste(), calismaDizini: join(k.yollar.veri, 'gm-bos'), log: k.log,
    ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  gmMetotlariKaydet(k.sunucu, router);
  return router;
}
