// Sözleşme verisinden layout girdisi: ofis.yaml (v4) ve GitHub envanter kartları (plan §22.4).
import type { OfisYaml, RepoKarti } from '@ofis/contracts';
import { MUSTERI_FINANSI_KURUMU } from '@ofis/contracts';
import type { CalisanGirdisi, KurumGirdisi, OdaGirdisi, ProjeDurumu, ProjeGirdisi } from './tipler.js';

export interface LayoutGirdisi {
  readonly kurumlar: KurumGirdisi[];
  readonly odalar: OdaGirdisi[];
  readonly calisanlar: CalisanGirdisi[];
  readonly projeler: ProjeGirdisi[];
  /** Host'un süzgeçten önce ölçtüğü nötr süit doluluğu (`YerlesimSecenekleri.suitOdaDolulugu` olarak geçilir). */
  readonly suitOdaDolulugu?: number[] | undefined;
}

/** `durum` yazılmamış proje host yaşam döngüsündeki gibi beklemede sayılır (host yasam/kurallar.ts). */
export const VARSAYILAN_PROJE_DURUMU: ProjeDurumu = 'beklemede';

export function ofisYamlGirdisi(yaml: OfisYaml): LayoutGirdisi {
  return {
    kurumlar: Object.entries(yaml.kurumlar).map(([id, k]) => ({
      id, ad: k.ad, renk: k.renk, arsiv: k.arsiv, prestijli: k.prestijli, amblem: k.amblem,
    })),
    odalar: (yaml.odalar ?? []).map((o) => ({ id: o.id, ad: o.ad, kurum: o.kurum, renk: o.renk, tur: o.tur })),
    calisanlar: (yaml.calisanlar ?? []).map((c) => ({ id: c.id, oda: c.oda, tur: c.tur })),
    projeler: Object.entries(yaml.projeler ?? {}).map(([id, p]) => ({
      id, kurum: p.kurum, durum: p.durum ?? VARSAYILAN_PROJE_DURUMU, oda: p.oda,
    })),
  };
}

export type UzakKaynak = Pick<RepoKarti, 'id' | 'projeId' | 'effectiveState' | 'kurumId'>;

/**
 * Ofis projesine bağlı olmayan envanter kayıtları uzak proje olur. Ofis projesine bağlı olan zaten
 * YAML'dan gelir (çift sayılmaz); `haric` 3B dışında kalır. Kurumu atanmamış kart varsayılan kurumun
 * rengini alır (yalnız renk; kurum ataması host'tadır).
 */
export function envanterdenUzakProjeler(
  kartlar: readonly UzakKaynak[],
  varsayilanKurum: string = MUSTERI_FINANSI_KURUMU,
): ProjeGirdisi[] {
  return kartlar
    .filter((k) => k.projeId === null && k.effectiveState !== 'haric')
    .map((k) => ({ id: k.id, kurum: k.kurumId ?? varsayilanKurum, durum: k.effectiveState, uzak: true }));
}
