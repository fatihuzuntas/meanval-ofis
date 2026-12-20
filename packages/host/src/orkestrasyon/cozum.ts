// Kime çözümü (plan §11.1, §10.2): doğrudan seçilen çalışanı yapılandırmadan koşu profiline çevirir.
// Rol çalışanı `calisanlar[]`'dan, proje sorumlusu `projeler.<id>.sorumlu`'dan (çalışan id = proje id).
// Hesap yapılandırmada sabittir; burada seçilmez, yalnız okunur (§9.2).
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GOREV_HATA_KODLARI as K, type Effort, type Erisim, type OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { projeDurumu } from '../yasam/kurallar.js';
import { projeYoluCoz } from '../yasam/yol.js';

export type CliSaglayici = 'claude' | 'codex' | 'agy';
export type ModelTanimi = string | { normal: string; tasarruf: string } | undefined;

export interface CalisanCozumu {
  calisanId: string;
  saglayici: CliSaglayici;
  hesapId: string;
  model: ModelTanimi;
  effort: Effort | undefined;
  erisim: Erisim;
  kalkan: boolean;
  zamanAsimiDk: number;
  projeId: string | null;
  kurumId: string | null;
  /** Proje kökü ya da (projesiz rol çalışanında) çalışan klasörü. */
  cwd: string;
  /** Çalışanın kendi klasörü (varsa). */
  ekDizinler: string[];
}

export const VARSAYILAN_ZAMAN_ASIMI_DK = 30;

/** Çalışan klasörü: `ofis.yaml` yanında `calisanlar/<id>` (plan §10.1). */
export function calisanKlasoru(ofisYamlYolu: string, calisanId: string): string {
  return join(dirname(ofisYamlYolu), 'calisanlar', calisanId);
}

function projeKoku(veri: OfisYaml, projeId: string, ofisYamlYolu: string, db?: Db): { cwd: string; kurumId: string } {
  const proje = veri.projeler && Object.hasOwn(veri.projeler, projeId) ? veri.projeler[projeId] : undefined;
  if (proje === undefined) throw new IpcHatasi(K.projeYok, 'Proje bulunamadı');
  const cozum = projeYoluCoz(proje, ofisYamlYolu, db);
  if (cozum.durum !== 'var' || cozum.gercekYol === null) {
    const mesaj = cozum.durum === 'dizin_degil'
      ? 'Proje yolu bir klasör değil'
      : 'Proje klasörü yok ya da yerel değil';
    throw new IpcHatasi(K.projeKlasoruYok, mesaj);
  }
  return { cwd: cozum.gercekYol, kurumId: proje.kurum };
}

/** Rol çalışanının izinli projeleri: `tum-aktif` → aktif/geçici projeler, liste → aynen. */
export function izinliProjeler(veri: OfisYaml, projeler: 'tum-aktif' | string[] | undefined): Set<string> {
  if (projeler === undefined) return new Set();
  if (projeler !== 'tum-aktif') return new Set(projeler);
  return new Set(Object.entries(veri.projeler ?? {})
    .filter(([, p]) => ['aktif', 'gecici'].includes(projeDurumu(p))).map(([id]) => id));
}

export function calisanCoz(
  veri: OfisYaml | null, calisanId: string, projeId: string | undefined, ofisYamlYolu: string, db?: Db,
): CalisanCozumu {
  if (veri === null) throw new IpcHatasi(K.configYok, 'Onaylı yapılandırma yok');
  const kalkanVarsayilan = veri.kalkan?.varsayilan ?? 'acik';
  const klasor = calisanKlasoru(ofisYamlYolu, calisanId);
  const ekDizinler = existsSync(klasor) ? [klasor] : [];

  const sorumlu = veri.projeler?.[calisanId]?.sorumlu;
  if (sorumlu !== undefined) {
    if (projeId !== undefined && projeId !== calisanId) {
      throw new IpcHatasi(K.projeYok, 'Proje sorumlusu yalnız kendi projesinde çalışır');
    }
    const { cwd, kurumId } = projeKoku(veri, calisanId, ofisYamlYolu, db);
    return {
      calisanId, saglayici: sorumlu.saglayici, hesapId: sorumlu.hesap, model: sorumlu.model,
      effort: sorumlu.effort,
      erisim: sorumlu.erisim ?? 'tam', kalkan: (sorumlu.kalkan ?? kalkanVarsayilan) === 'acik',
      zamanAsimiDk: sorumlu.zamanAsimiDk ?? VARSAYILAN_ZAMAN_ASIMI_DK,
      projeId: calisanId, kurumId, cwd, ekDizinler,
    };
  }

  const c = veri.calisanlar?.find((x) => x.id === calisanId);
  if (c === undefined) throw new IpcHatasi(K.calisanYok, 'Çalışan bulunamadı');
  const izinli = izinliProjeler(veri, c.projeler);
  let cwd: string;
  let kurumId: string | null = veri.odalar?.find((o) => o.id === c.oda)?.kurum ?? null;
  if (projeId !== undefined) {
    if (!izinli.has(projeId)) throw new IpcHatasi(K.projeYok, 'Proje bu çalışanın listesinde değil');
    const kok = projeKoku(veri, projeId, ofisYamlYolu, db);
    cwd = kok.cwd;
    kurumId = kok.kurumId;
  } else if (izinli.size > 0) {
    // Plan §10.2: projeli rol çalışanında görevde ProjeId zorunlu.
    throw new IpcHatasi(K.projeGerekli, 'Bu çalışan için proje seçilmeli');
  } else {
    cwd = klasor;
  }
  return {
    calisanId, saglayici: c.saglayici, hesapId: c.hesap, model: c.model,
    effort: c.effort,
    erisim: c.erisim ?? 'tam', kalkan: (c.kalkan ?? kalkanVarsayilan) === 'acik',
    zamanAsimiDk: c.zamanAsimiDk ?? VARSAYILAN_ZAMAN_ASIMI_DK,
    projeId: projeId ?? null, kurumId, cwd, ekDizinler: ekDizinler.filter((d) => d !== cwd),
  };
}

/** Model seçimi (§9.3): elle verilen > tasarruf eşiği üstünde tasarruf > normal. Hesap değişmez. */
export function modelSec(model: ModelTanimi, elle: string | undefined, tasarrufta: boolean): string | null {
  if (elle !== undefined) return elle;
  if (model === undefined) return null;
  if (typeof model === 'string') return model;
  return tasarrufta ? model.tasarruf : model.normal;
}
