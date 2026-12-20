// Kişisel kasa açılışı (v4 §28): yalnız bir kişisel modül ya da abonelik modülü etkinse açılır (iş
// kurumu abonelikleri de kasadadır, v4 §27.2 `bill.org_id`). Hiçbiri etkin değilse kasa KAPALI
// kalır; Keychain'e de kisisel.db'ye de dokunulmaz.
import type { OfisYaml } from '@ofis/contracts';
import { KeychainAnahtarSaglayici } from '../kisisel/anahtar.js';
import { kasaAc, type Kasa } from '../kisisel/kasa.js';
import type { OfisYollari } from '../yollar.js';
import type { ServisDikisleri } from './tipler.js';

export function kisiselModulEtkinMi(veri: OfisYaml | null): boolean {
  const k = veri?.kisisel;
  return k?.ilac?.etkin === true || k?.takvim?.etkin === true || k?.finans?.etkin === true
    || k?.notlar?.etkin === true || k?.ilan?.etkin === true;
}

/** Kasa gerekli mi: kişisel modül ya da `abonelik.etkin` (lead kararı b). */
export function kasaGerekliMi(veri: OfisYaml | null): boolean {
  return kisiselModulEtkinMi(veri) || veri?.abonelik?.etkin === true;
}

export function kasaKur(veri: OfisYaml | null, yollar: OfisYollari, dikis: ServisDikisleri, log: (s: string) => void): Kasa | null {
  if (!kasaGerekliMi(veri)) return null;
  try {
    return kasaAc({
      yollar: { veri: yollar.veri, gelistirme: yollar.gelistirme },
      anahtarSaglayici: dikis.kasaAnahtari ?? new KeychainAnahtarSaglayici({ gelistirme: yollar.gelistirme }),
      logger: (olay) => log(olay),
    });
  } catch {
    log('kasa açılamadı; kişisel modüller kapalı');
    return null;
  }
}
