// M10 ek hesaplar + M11 rutinler (plan §9.1, §11.4). Boş ofis sıfır iş: hesap yoklaması yalnız
// `hesap.ekle` sonrası, rutin tiki yalnız `etkin: true` rutin varken görev açar (spawn 0).
// Rutin görevi orkestranın kapılarından geçer (ofisDur, günlük tavan); otomatik hesap değişimi yok.
import { homedir } from 'node:os';
import type { EkHesapSaglayicisi, OfisYaml, RutinKarti, RutinListeSonucu } from '@ofis/contracts';
import type { OpakTur } from '../cikis/opakAd.js';
import { agyYokla } from '../adapters/agy/yokla.js';
import type { RuntimeBinleri } from '../adapters/ortak/saglayiciTipi.js';
import type { Db } from '../db.js';
import { hesapMetotlariKaydet, hesapServisiKur, type HesapServisi } from '../hesaplar/index.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OrkestraServisi } from '../orkestrasyon/index.js';
import { brifingMetotlariKaydet } from '../ozet/brifingRpc.js';
import { haftalikMetotlariKaydet } from '../ozet/haftalikRpc.js';
import { orkestraRutinBaslaticisi, rutinMetotlariKaydet, rutinServisiKur, type RutinServisi } from '../rutinler/index.js';
import { SAGLAYICILAR } from '../saglayicilar.js';
import type { OfisYamlBagi } from '../showcase/bag.js';
import { zamanlayiciBaslat } from '../zamanlayici/tik.js';

export interface HesapRutinKurulumu {
  sunucu: IpcSunucusu;
  db: Db;
  yazici: OlayYazici;
  veriDizini: string;
  bag: OfisYamlBagi | null;
  runtime: RuntimeBinleri | null;
  etkin: () => OfisYaml | null;
  orkestra: Pick<OrkestraServisi, 'olustur'>;
  log: (satir: string) => void;
  saat?: () => number;
}

export interface HesapRutinKatmani {
  hesap: HesapServisi;
  rutin: RutinServisi;
  /** Rutin tik zamanlayıcısı (60 sn); durdurucu döndürür. */
  rutinTikBaslat(): () => Promise<void>;
}

/**
 * Kayıt modu rutin listesi (W10a, D9 Rutinler.tsx:90): kullanıcı tanımlı rutin ve çalışan kimliği hostta
 * kararlı opak takma ada iner; ad renderer'a hiç ulaşmaz. Serbest metin (kabul ölçütü) tamamen düşer. Karar RPC'leri kayıt modunda arayüzde kapalıdır.
 */
/** Serbest metin alanını (kabul ölçütü) düşürür. */
function rutinSerbestsiz(r: RutinKarti): RutinKarti {
  const kopya = { ...r };
  delete kopya.kabulOlcutu;
  return kopya;
}

export function rutinKayitGorunumu(l: RutinListeSonucu, opak: (tur: OpakTur, gercek: string) => string): RutinListeSonucu {
  return { rutinler: l.rutinler.map((r) => ({
    ...rutinSerbestsiz(r), rutinId: opak('rutin', r.rutinId), calisanId: opak('calisan', r.calisanId),
    ...(r.projeId === undefined ? {} : { projeId: opak('proje', r.projeId) }),
  })) };
}

/** RPC'ye verilen rutin servisi: yalnız `liste` kayıt modunda opaklaşır; tik ve kararlar gerçek servistedir. */
function rutinRpcGorunumu(rutin: RutinServisi, sunucu: IpcSunucusu): RutinServisi {
  return new Proxy(rutin, {
    get(hedef, ad) {
      if (ad === 'liste') {
        return () => {
          const l = hedef.liste();
          return sunucu.kayitModu.acik ? rutinKayitGorunumu(l, (t, g) => sunucu.kayitModu.opakAd(t, g)) : l;
        };
      }
      const deger: unknown = Reflect.get(hedef, ad, hedef);
      return typeof deger === 'function' ? (deger as (...a: unknown[]) => unknown).bind(hedef) : deger;
    },
  });
}

function ikiliCoz(runtime: RuntimeBinleri | null, saglayici: EkHesapSaglayicisi): string | null {
  if (runtime === null) return null;
  try {
    return SAGLAYICILAR[saglayici].bin(runtime);
  } catch {
    return null;
  }
}

export function hesapRutinKur(k: HesapRutinKurulumu): HesapRutinKatmani {
  const saat = k.saat === undefined ? {} : { saat: k.saat };
  const runtime = k.runtime;
  const hesap = hesapServisiKur({
    veriDizini: k.veriDizini, ev: homedir(), bag: k.bag, ikili: (s) => ikiliCoz(k.runtime, s),
    olayYaz: (o) => k.yazici.yaz(o), ...saat,
    // Bağlantı testi: AgyAdaptor ile aynı tokensız `agy models` yoklaması (ek ortam yok).
    ...(runtime === null ? {} : { agyYokla: (hesapId: string) => agyYokla({ runtime, hesapId }) }),
    // Silinen hesabın dizinine sabitlenmiş bekleyen koşu kalmasın (D7 hesaplar/servis.ts:59).
    kosudaMi: (hesapId) => k.db.get(`SELECT 1 AS var FROM run WHERE account_id = ?
      AND status IN ('kuyrukta', 'basliyor', 'calisiyor', 'onay_bekliyor', 'limit_bekliyor') LIMIT 1`, hesapId) !== undefined,
  });
  hesapMetotlariKaydet(k.sunucu, hesap);
  const rutin = rutinServisiKur({
    db: k.db, etkin: k.etkin, olayYaz: (o) => k.yazici.yaz(o), log: k.log,
    baslat: orkestraRutinBaslaticisi(k.orkestra, k.db), ...saat,
  });
  rutinMetotlariKaydet(k.sunucu, rutinRpcGorunumu(rutin, k.sunucu));
  haftalikMetotlariKaydet(k.sunucu, { db: k.db, ...saat });
  brifingMetotlariKaydet(k.sunucu, { db: k.db, etkin: k.etkin, ...saat });
  return {
    hesap, rutin,
    rutinTikBaslat: () => zamanlayiciBaslat({
      ...saat, tik: (d) => rutin.tik(d), hata: () => k.log('rutin tiki hata verdi'),
    }),
  };
}
