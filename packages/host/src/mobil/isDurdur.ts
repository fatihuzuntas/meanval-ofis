// Telefondan görev durdurma (`is.durdur`, Faz 5): telefon işi ya da telefonun gördüğü masaüstü görevi. Metinsiz
// durdurma orkestra `gorev.iptal` (PIN istemez); metinli "durdur ve yönlendir" `gorev.yonlendir` ister ve açık PIN
// oturumu, hassas olmayan görev, kapalı kayıt modu ve süren koşu şarttır. Bayat istek (sonra başlamış ya da bitmiş
// koşu) reddedilir.
// Kurtarılmaz (gelen.ts KURTARILABILIR'de yok): yarım kalırsa `belirsiz`.
import type { GorevIptalParams, GorevIptalSonucu, GorevYonlendirParams, GorevYonlendirSonucu } from '@ofis/contracts';
import type { IsDurdurYuku } from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import type { MobilDepo } from './depo.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';
import { sonKosuDegisimi } from './isYaniti.js';

const SUREN_KOSU = `SELECT 1 FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ?
  AND r.status IN ('kuyrukta', 'basliyor', 'calisiyor', 'onay_bekliyor', 'limit_bekliyor')`;

export interface DurdurOrkestrasi {
  iptal?: (p: GorevIptalParams) => GorevIptalSonucu | Promise<GorevIptalSonucu>;
  yonlendir?: (p: GorevYonlendirParams) => Promise<GorevYonlendirSonucu>;
}

export interface IsDurdurSecenekleri {
  db: Db;
  depo: Pick<MobilDepo, 'is'>;
  /** Telefonun gördüğü masaüstü görevi (bayrak açık ve görünür); yoksa null. */
  masa: (gorevId: string) => { gizli: boolean } | null;
  kayitModu: Pick<KayitModu, 'acik'>;
  orkestra: () => DurdurOrkestrasi | null;
  log: (satir: string) => void;
}

/** Orkestra hatası: kodlu (kapı reddi) sabit Türkçe metinle `surdurulemez`, kodsuz `belirsiz`. */
function hataEsle(hata: unknown, log: (satir: string) => void): IslemSonucu {
  const { kod, message } = hata as { kod?: unknown; message?: unknown };
  if (kod === 'gorev_yok') return { durum: 'ret', kod: 'gorev_yok' };
  if (typeof kod === 'string') {
    return { durum: 'ret', kod: 'surdurulemez', ...(typeof message === 'string' ? { mesaj: message.slice(0, 300) } : {}) };
  }
  log('mobil köprü: görev durdurulamadı');
  return { durum: 'belirsiz', kod: 'belirsiz' };
}

export async function isDurdur(s: IsDurdurSecenekleri, yuk: IsDurdurYuku, b: IslemBaglami): Promise<IslemSonucu> {
  const telefonIsi = s.depo.is(yuk.gorevId) !== null;
  const masa = telefonIsi ? null : s.masa(yuk.gorevId);
  if (!telefonIsi && masa === null) return { durum: 'ret', kod: 'gorev_yok' };
  // Bayat istek: sen gönderdikten sonra bir koşu başladı ya da bittiyse (ardından kuyruğa giren koşu dahil) durdurulmaz.
  const son = sonKosuDegisimi(s.db, yuk.gorevId);
  if (son !== null && son > b.zaman) {
    return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Sen gönderdikten sonra görev değişti; son duruma bakıp yeniden dene.' };
  }
  const o = s.orkestra();
  if (yuk.metin === undefined) {
    if (o?.iptal === undefined) return { durum: 'ret', kod: 'desteklenmiyor' };
    try {
      const r = await o.iptal({ gorevId: yuk.gorevId });
      if (!r.iptal) return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Görev sürmüyor' };
    } catch (hata) {
      return hataEsle(hata, s.log);
    }
    return { durum: 'tamam', gorevId: yuk.gorevId };
  }
  if (o?.yonlendir === undefined) return { durum: 'ret', kod: 'desteklenmiyor' };
  // PIN oturumu istenmez (Kullanıcı, 4 Ara); hassas görev ve kayıt modu kuralları sürer.
  if (s.kayitModu.acik) return { durum: 'ret', kod: 'kayit_modu' };
  const hassas = masa?.gizli ?? s.db.get<{ s: string }>('SELECT sensitivity AS s FROM task WHERE id = ?', yuk.gorevId)?.s !== 'is';
  if (hassas) return { durum: 'ret', kod: 'desteklenmiyor', mesaj: 'Hassas görev telefondan yönlendirilemez; yalnız durdurulabilir.' };
  // Biten göreve "durdur ve yönlendir" yeni koşu açardı (orkestra bitmiş göreve yanıt yolu): yanıt değil, ret.
  if (s.db.get(SUREN_KOSU, yuk.gorevId) === undefined) {
    return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Görev sürmüyor' };
  }
  try {
    await o.yonlendir({ gorevId: yuk.gorevId, mesaj: yuk.metin });
  } catch (hata) {
    return hataEsle(hata, s.log);
  }
  return { durum: 'tamam', gorevId: yuk.gorevId };
}
