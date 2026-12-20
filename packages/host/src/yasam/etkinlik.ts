// Yaşam döngüsü kanıtı: yerel commit, GitHub push'u, görev, elle defter kaydı ve deploy'dan son etkinlik;
// Coolify gözleminden canlılık. Durum geçişleri etkinlik sayılmaz. Ağ çağrısı yok.
import type { CoolifyPaneli, OfisYaml, ProjeTanimi, YasamEtkinlikKaynagi, YasamKaniti } from '@ofis/contracts';
import type { Db } from '../db.js';
import { sonTasZamani } from '../defter/depo.js';
import { EnvanterDeposu } from '../github/depo.js';
import type { GitRemoteOkuyucu } from '../github/eslestir.js';
import { envanterKartlariniOku } from '../github/kartlar.js';
import { coolifyUygulamasiEsle } from '../simdi/coolifyEsleme.js';
import {
  acikGorevVar, oncekiCalismaDurumu, sonGecisZamani, sonGorevBitisi, sonYurutulenEylem,
} from './depo.js';
import type { GitGozlemi } from './git.js';
import {
  GUN_MS, projeDurumu, yasamEsikleri, yasamOnerisi, type EtkinlikOzeti, type Oneri,
} from './kurallar.js';

/** Rutin ödeme ve alan adı yenilemesi geliştirme sayılmaz. */
const ETKINLIK_SAYILMAYAN_TASLAR = ['odeme', 'domain'] as const;
const CALISIYOR = new Set(['running', 'degraded', 'restarting', 'starting']);
const DURMUS = new Set(['exited', 'stopped']);

export interface EtkinlikGirdisi {
  git: GitGozlemi | null;
  pushedAt: number | null;
  sonGorev: number | null;
  sonDefter: number | null;
  eylem: { zaman: number; tur: 'push' | 'deploy' } | null;
  coolifyDeploy: number | null;
}

export function etkinlikTopla(g: EtkinlikGirdisi): EtkinlikOzeti {
  const adaylar: Array<[number | null | undefined, YasamEtkinlikKaynagi | null]> = [
    [g.git?.sonCommit, 'commit'], [g.pushedAt, 'push'], [g.eylem?.tur === 'push' ? g.eylem.zaman : null, 'push'],
    [g.sonGorev, 'gorev'], [g.sonDefter, 'defter'], [g.eylem?.tur === 'deploy' ? g.eylem.zaman : null, 'deploy'],
    [g.coolifyDeploy, 'deploy'],
    // Git'siz klasörün değişim zamanı: kaynak adı yok.
    [g.git?.degisim, null],
  ];
  let sonEtkinlik: number | null = null;
  let kaynak: YasamEtkinlikKaynagi | null = null;
  for (const [zaman, k] of adaylar) {
    if (zaman == null || (sonEtkinlik !== null && zaman <= sonEtkinlik)) continue;
    sonEtkinlik = zaman;
    kaynak = k;
  }
  const kodlar = [g.git?.sonCommit, g.pushedAt, g.eylem?.tur === 'push' ? g.eylem.zaman : null]
    .filter((z): z is number => z != null);
  const sonKod = kodlar.length === 0 ? null : Math.max(...kodlar);
  return { sonEtkinlik, kaynak, sonKod, belirsiz: sonKod === null && g.git?.gitYok !== true };
}

export interface CanliKaniti {
  canli: boolean | null;
  belirsiz: boolean;
  /** Coolify'da biten son deploy. */
  deploy: number | null;
}

/**
 * Coolify eşlemesi yoksa canlılık bilinmez; yalnız canlı adresi olan proje başka yerde yayında olabilir, belirsiz sayılır.
 * Panel gözlenmediyse, bayatsa ya da ad belirsizse arşiv önerilmez.
 */
export function canliKaniti(
  proje: ProjeTanimi, ayar: OfisYaml | null, paneller: readonly CoolifyPaneli[] | null,
): CanliKaniti {
  const hedef = proje.canli?.coolify;
  if (hedef === undefined) return { canli: null, belirsiz: proje.canli?.url !== undefined, deploy: null };
  const panelAyari = ayar?.ortamlar?.coolify?.find(p => p.id === hedef.panel && p.kurum === proje.kurum);
  if (panelAyari === undefined || paneller === null) return { canli: null, belirsiz: true, deploy: null };
  const e = coolifyUygulamasiEsle(paneller, proje.kurum, hedef);
  if (e.esleme === 'bulunamadi') return { canli: false, belirsiz: e.panel.stale, deploy: null };
  if (e.esleme !== 'eslesti') return { canli: null, belirsiz: true, deploy: null };
  const d = e.uygulama.sonDeploy;
  const deploy = d?.deploymentStatus === 'finished' ? d.deploymentFinishedAt : null;
  const canli = CALISIYOR.has(e.uygulama.durum) ? true : DURMUS.has(e.uygulama.durum) ? false : null;
  return { canli, belirsiz: canli === null || e.panel.stale, deploy };
}

/** Envanterde doğrulanmış origin (ya da YAML repoId) eşlemesiyle projeye bağlı GitHub push zamanları. */
export async function githubPushlari(
  db: Db, ayar: OfisYaml | null, remoteOku: GitRemoteOkuyucu,
): Promise<Map<string, number>> {
  const sonuc = new Map<string, number>();
  try {
    const depo = new EnvanterDeposu(db);
    if (depo.tumRepolar().length === 0) return sonuc;
    const { kartlar } = await envanterKartlariniOku(depo, ayar, remoteOku);
    for (const k of kartlar) {
      const zaman = k.pushedAt === null ? NaN : Date.parse(k.pushedAt);
      if (k.projeId !== null && Number.isFinite(zaman)) sonuc.set(k.projeId, Math.max(zaman, sonuc.get(k.projeId) ?? 0));
    }
  } catch {
    // envanter tablosu yoksa push sinyali yok sayılır
  }
  return sonuc;
}

export interface Degerlendirme {
  db: Db;
  projeId: string;
  proje: ProjeTanimi;
  ayar: OfisYaml | null;
  git: GitGozlemi | null;
  pushedAt: number | null;
  paneller: readonly CoolifyPaneli[] | null;
  simdi: number;
}

export function projeyiDegerlendir(d: Degerlendirme): { oneri: Oneri | null; kanit: YasamKaniti } {
  const { db, projeId, proje, simdi } = d;
  const canli = canliKaniti(proje, d.ayar, d.paneller);
  const etkinlik = etkinlikTopla({
    git: d.git, pushedAt: d.pushedAt, sonGorev: sonGorevBitisi(db, projeId),
    sonDefter: sonTasZamani(db, projeId, simdi, ETKINLIK_SAYILMAYAN_TASLAR),
    eylem: sonYurutulenEylem(db, projeId), coolifyDeploy: canli.deploy,
  });
  const bitis = proje.geciciBitis === undefined ? NaN : Date.parse(proje.geciciBitis);
  const oneri = yasamOnerisi({
    durum: projeDurumu(proje),
    geciciBitis: Number.isFinite(bitis) ? bitis : null,
    onceGeciciydi: oncekiCalismaDurumu(db, projeId) === 'gecici',
    etkinlik, sonGecis: sonGecisZamani(db, projeId), acikGorev: acikGorevVar(db, projeId),
    canli: canli.canli, canliBelirsiz: canli.belirsiz, simdi, esikler: yasamEsikleri(d.ayar?.yasamDongusu),
  });
  const gun = etkinlik.sonEtkinlik === null ? null : Math.max(0, Math.floor((simdi - etkinlik.sonEtkinlik) / GUN_MS));
  return { oneri, kanit: { sonEtkinlik: etkinlik.sonEtkinlik, gun, kaynak: etkinlik.kaynak, canli: canli.canli } };
}
