import type { OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { finansSnapshotDeposuOlustur } from '../finans/depo.js';
import { finansGorunumuHesapla } from '../finans/hesap.js';
import { finansDurumuBelirle } from '../finans/zamanlayici.js';
import { birlestir, type VadeBirlestirGirdisi } from '../vade/birlestir.js';
import { gunEkle, gunlukOzetAni, type GunlukPencere } from '../zamanlayici/gunluk.js';
import { KISISEL_KURUM, type OzetKurumu, type OzetProjesi } from './gorunum.js';

type KurumToplami = Omit<OzetKurumu, 'projeler'> & { projeler: OzetProjesi[] };

interface GorevOzeti {
  id: string;
  projeId: string;
  calisanId: string;
  status: 'planlaniyor' | 'plan_bekliyor' | 'suruyor' | 'bitti';
}

interface OzetKaynagiSecenekleri {
  db: Db;
  etkin: () => OfisYaml | null;
  vadeKasa?: () => Pick<VadeBirlestirGirdisi, 'faturalar' | 'baglar'>;
  /** Kişisel takvim/yapılacaklar blokları (baslat/kisiselMk.ts `ozetBloglari`); kayıt modu dışı. */
  kisiselBloklar?: (gun: string) => readonly string[];
}

export function ozetKaynagiOlustur({ db, etkin, vadeKasa, kisiselBloklar }: OzetKaynagiSecenekleri) {
  const finansDeposu = finansSnapshotDeposuOlustur(db);
  return (pencere: GunlukPencere): OzetKurumu[] | null => {
    const ayar = etkin();
    if (ayar === null) return null;
    // Pencere sınırları kuyruğa alma ile aynı saatte (`telegram.gunlukOzet`, kusur 11).
    const saat = ayar.telegram?.gunlukOzet;
    const bitis = gunlukOzetAni(pencere.sonGun, saat);
    const baslangic = gunlukOzetAni(gunEkle(pencere.ilkGun, -1), saat);
    const kurumlar = new Map<string, KurumToplami>(Object.entries(ayar.kurumlar).filter(([, k]) => !k.arsiv)
      .map(([id, k]) => [id, { id, ad: k.ad, biten: 0, bekleyen: 0, calisan: 0, vade: 0, projeler: [] }]));
    const projeler = new Map(Object.entries(ayar.projeler ?? {}));
    const roller = new Map(ayar.calisanlar?.map((c) => [c.id, c.rol]));
    const islenenProjeler = new Map<string, OzetProjesi>();
    const islenenGorevler = new Set<string>();

    function projeyiKaydet(id: string, calisanId?: string) {
      const proje = projeler.get(id);
      const kurum = proje === undefined ? undefined : kurumlar.get(proje.kurum);
      if (proje === undefined || kurum === undefined || kurum.id === KISISEL_KURUM) return undefined;
      if (!islenenProjeler.has(id)) {
        const satir = {
          id, ...(proje.ad === undefined ? {} : { ad: proje.ad }), hassas: proje.hassas === true,
          durum: proje.durum ?? null, rol: roller.get(calisanId ?? '') ?? 'Sorumlu',
        } satisfies OzetProjesi;
        kurum.projeler.push(satir);
        islenenProjeler.set(id, satir);
      }
      return kurum;
    }

    const gorevler = db.all<GorevOzeti>(`
      SELECT t.id, s.project_id AS projeId, s.employee_id AS calisanId, t.status
      FROM task t JOIN step s ON s.task_id = t.id
      WHERE t.sensitivity = 'is' AND s.project_id IS NOT NULL AND t.created_at <= ? AND (
        t.status IN ('planlaniyor','plan_bekliyor','suruyor') OR (t.status = 'bitti' AND
          COALESCE((SELECT MAX(r.ended_at) FROM run r WHERE r.step_id IN (SELECT id FROM step WHERE task_id = t.id)),
            t.created_at) > ?
          AND COALESCE((SELECT MAX(r.ended_at) FROM run r WHERE r.step_id IN (SELECT id FROM step WHERE task_id = t.id)),
            t.created_at) <= ?)
      ) ORDER BY t.id, s.idx
    `, bitis, baslangic, bitis);
    for (const g of gorevler) {
      const kurum = projeyiKaydet(g.projeId, g.calisanId);
      if (kurum === undefined) continue;
      const anahtar = JSON.stringify([kurum.id, g.id]);
      if (islenenGorevler.has(anahtar)) continue;
      islenenGorevler.add(anahtar);
      if (g.status === 'bitti') kurum.biten++;
      else kurum.bekleyen++;
    }

    const surecler = db.all<{ projeId: string; adet: number }>(`
      SELECT project_id AS projeId, COUNT(*) AS adet FROM proc
      WHERE status IN ('basliyor','hazir','saglikli','yanitsiz') GROUP BY project_id ORDER BY project_id
    `);
    for (const s of surecler) {
      const kurum = projeyiKaydet(s.projeId);
      if (kurum !== undefined) kurum.calisan += s.adet;
    }

    const kayit = finansDeposu.oku();
    const finans = finansDurumuBelirle(kayit, bitis, ayar.finans?.yenilemeDk) === 'guncel' ? finansGorunumuHesapla({
      ozet: kayit?.ozet ?? null, simdiMs: bitis, sonBasariliYenilemeMs: kayit?.sonBasariliYenilemeMs ?? null,
      durum: 'guncel', elleYenileGerekli: false, hatalar: [],
    }) : null;
    for (const v of birlestir({ finans, simdiMs: bitis, ...vadeKasa?.() }).kalemler) {
      const kurum = kurumlar.get(v.kurum);
      if (kurum !== undefined && (v.sinif === 'is' || (v.sinif === 'ozel' && kurum.id === KISISEL_KURUM)) &&
        v.dilim !== 'ileri' && v.dilim !== 'tarih_eksik') kurum.vade++;
    }
    const ekBloklar = kisiselBlokOku(kisiselBloklar, pencere.sonGun);
    if (ekBloklar.length > 0) {
      const kisisel = kurumlar.get(KISISEL_KURUM)
        ?? { id: KISISEL_KURUM, ad: 'Kişisel', biten: 0, bekleyen: 0, calisan: 0, vade: 0, projeler: [] };
      kurumlar.set(KISISEL_KURUM, { ...kisisel, ekBloklar });
    }
    return [...kurumlar.values()];
  };
}

function kisiselBlokOku(kaynak: ((gun: string) => readonly string[]) | undefined, gun: string): readonly string[] {
  try {
    return kaynak?.(gun) ?? [];
  } catch {
    // Kasa kilitli/kapalı: özet kişisel blok olmadan gider.
    return [];
  }
}
