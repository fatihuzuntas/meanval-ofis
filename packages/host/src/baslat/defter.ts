// Proje defteri: servis + `defter.*` RPC kaydı. Arka plan işi yok (boş ofis sıfır süreç).
import type { OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { defterMetotlariKaydet, type DefterKayitSunucusu } from '../defter/rpc.js';
import { DefterServisi } from '../defter/servis.js';

export interface DefterKurulumu {
  sunucu: DefterKayitSunucusu;
  db: Db;
  etkin: () => OfisYaml | null;
  ofisYamlYolu: string;
  saat?: () => number;
}

export function defterKur(k: DefterKurulumu): DefterServisi {
  const servis = new DefterServisi({
    db: k.db, etkin: k.etkin, ofisYamlYolu: k.ofisYamlYolu, ...(k.saat === undefined ? {} : { simdi: k.saat }),
  });
  defterMetotlariKaydet(k.sunucu, servis);
  return servis;
}
