// Arka plan zamanlayıcı denetimi ve yapılandırma değişimi tepkisi (baslat/index.ts yardımcısı).
import type { OfisYaml } from '@ofis/contracts';
import type { ConfigYukleyici } from '../config/yukleyici.js';
import type { OlayYazici } from '../olayYazici.js';
import type { YasamServisi } from '../yasam/servis.js';
import type { IzlenenEnvanter } from './izlenen.js';
import type { HatirlatmaKatmani, KasaTutucu } from './kisisel.js';
import type { KisiselMkKatmani } from './kisiselMk.js';
import type { ShowcaseKatmani } from './showcase.js';

export interface ArkaPlanBagimliliklari {
  etkin: () => OfisYaml | null;
  yukleyici: ConfigYukleyici | null;
  configOzeti: () => string | null;
  yazici: OlayYazici;
  agYenile: () => void;
  kasa: KasaTutucu;
  showcase: ShowcaseKatmani;
  envanter: IzlenenEnvanter;
  hatirlatma: HatirlatmaKatmani;
  yasam: YasamServisi | null;
  kisiselKatman: KisiselMkKatmani;
  basladiMi: () => boolean;
  log: (satir: string) => void;
}

export interface ArkaPlanYoneticisi {
  arkaPlanDenetle(): Promise<void>;
  degisti(): void;
}

export function arkaPlanYoneticisiKur(b: ArkaPlanBagimliliklari): ArkaPlanYoneticisi {
  const arkaPlanDenetle = async (): Promise<void> => {
    await b.showcase.arkaPlanDenetle(b.log);
    const github = b.etkin()?.github !== undefined;
    if (github && !b.envanter.calisiyor) {
      void b.envanter.baslat().catch(() => b.log('envanter senkronu başarısız'));
      b.log('envanter zamanlayıcısı: açık');
    } else if (!github && b.envanter.calisiyor) {
      b.envanter.durdur();
      b.log('envanter zamanlayıcısı: kapandı');
    }
    await b.hatirlatma.gelenDenetle().catch(() => b.log('telegram gelen denetlenemedi'));
  };

  let sonOzet = b.configOzeti();
  let sonBekleyen = b.yukleyici?.bekleyenOnay()?.ozet ?? null;

  const degisti = (): void => {
    // Bekleyen onay değişince içeriksiz olay: açık penceredeki onay kartı kendini yeniler (D8).
    const bekleyen = b.yukleyici?.bekleyenOnay()?.ozet ?? null;
    if (bekleyen !== sonBekleyen) {
      sonBekleyen = bekleyen;
      try { b.yazici.yaz({ type: 'config.onayBekliyor', ts: Date.now(), bekliyor: bekleyen !== null }); } catch { b.log('onay olayı yazılamadı'); }
    }
    const ozet = b.configOzeti();
    if (ozet === sonOzet) return;
    sonOzet = ozet;
    // İçeriksiz: açık sahne yerleşimi yeniden çeker (bulgu 11).
    try { b.yazici.yaz({ type: 'config.degisti', ts: Date.now() }); } catch { b.log('yapılandırma olayı yazılamadı'); }
    b.agYenile();
    b.kasa.denetle(b.etkin());
    b.log('yapılandırma değişti: ağ hedefleri ve kasa yenilendi');
    void b.yasam?.ayarDegisti().catch(() => b.log('yaşam ayarı uygulanamadı'));
    try { b.kisiselKatman.ayarDegisti(); } catch { b.log('kişisel ayar uygulanamadı'); }
    if (b.basladiMi()) void arkaPlanDenetle();
  };

  return { arkaPlanDenetle, degisti };
}
