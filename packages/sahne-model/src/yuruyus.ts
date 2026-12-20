// Yerleşimden yürüyüş süresi (plan §12.2 navGraph, §12.4: yürüyüş 1,8 m/s, taşınma 3 m/s).
import { komsulukKur, yolBul, yurumeSuresiMs } from '@ofis/yerlesim';
import type { Yerlesim } from '@ofis/yerlesim';
import type { YuruHedefi } from './cikti.js';
import type { YurumeSuresi } from './yonetmen.js';
import { VARSAYILAN_YURUME_MS } from './yonetmen.js';

const YURUYUS_HIZI = 1.8;
const TASINMA_HIZI = 3;
/** Salon kapısından tezgâh önüne düz yürüyüş (navGraph dışında; salon açık plan). */
function kahveEkMs(y: Yerlesim): number {
  const kapi = y.yanBina.bolgeler.find((r) => r.id === 'salon')?.kapiDugumu;
  const d = y.navGraph.dugumler.find((n) => n.id === kapi);
  const kk = y.yanBina.kahveKosesi;
  return d === undefined ? 0 : (Math.hypot(kk.x - d.x, kk.z + 1.2 - d.z) / YURUYUS_HIZI) * 1000;
}

/** Hedef düğüm: teslimde hedefin oda kapısı önü, taşınmada yeni bölgenin girişi. */
function hedefDugumu(y: Yerlesim, karakterId: string, hedef: YuruHedefi): string | undefined {
  const bolgeKapisi = (id: 'gecici' | 'salon' | 'arsiv') => y.yanBina.bolgeler.find((b) => b.id === id)?.kapiDugumu;
  switch (hedef.tur) {
    case 'teslim': {
      const yer = y.yerler.find((r) => r.sahip === hedef.calisanId);
      if (!yer) return undefined;
      const oda = y.odalar.find((o) => o.id === yer.bolge);
      return oda ? oda.teslimDugumu : yer.dugum;
    }
    case 'arsiv-kapisi':
      return bolgeKapisi('arsiv');
    case 'kahve':
      return bolgeKapisi('salon');
    case 'koltuk': {
      const yer = y.yerler.find((r) => r.sahip === karakterId);
      return yer?.dugum;
    }
    case 'yer': {
      if (hedef.yasam === 'gecici') return bolgeKapisi('gecici');
      if (hedef.yasam === 'beklemede') return bolgeKapisi('salon');
      if (hedef.yasam === 'arsiv') return bolgeKapisi('arsiv');
      const kurum = y.yerler.find((r) => r.projeId === hedef.projeId)?.kurumId;
      return y.kanatlar.find((k) => k.kurumId === kurum)?.girisDugumu ?? y.kanatlar[0]?.girisDugumu;
    }
  }
}

/** Karakterin bulunduğu düğüm: kendi yeri; yeri yoksa (arşiv kutusu) arşiv kapısı. */
function baslangicDugumu(y: Yerlesim, karakterId: string): string | undefined {
  const yer = y.yerler.find((r) => r.sahip === karakterId) ?? y.yerler.find((r) => r.projeId === karakterId);
  return yer?.dugum;
}

export function yerlesimdenYurumeSuresi(y: Yerlesim): YurumeSuresi {
  const komsuluk = komsulukKur(y.navGraph);
  return (karakterId, hedef) => {
    // Kahve köşesinden dönüş salon kapısından başlar.
    const a = hedef.tur === 'koltuk' ? y.yanBina.bolgeler.find((r) => r.id === 'salon')?.kapiDugumu : baslangicDugumu(y, karakterId);
    const b = hedefDugumu(y, karakterId, hedef);
    if (a === undefined || b === undefined) return VARSAYILAN_YURUME_MS;
    const yol = yolBul(y.navGraph, a, b, komsuluk);
    if (!yol) return VARSAYILAN_YURUME_MS;
    const kahve = hedef.tur === 'kahve' || hedef.tur === 'koltuk';
    return yurumeSuresiMs(yol, hedef.tur === 'teslim' || kahve ? YURUYUS_HIZI : TASINMA_HIZI) + (kahve ? kahveEkMs(y) : 0);
  };
}
