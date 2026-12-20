// Proje servisleri (plan §5, §22): GitHub envanteri ve ÇALIŞTIR. Envanter arka planı yalnız
// `github` yapılandırması varsa kurulur; ÇALIŞTIR açılışta yalnız mevcut `proc` satırlarını sahiplenir.
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { CalistirProfiliSemasi, type CalistirProfili, type OfisYaml } from '@ofis/contracts';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import { composeCagrisiBul } from '../calistir/compose.js';
import { portTabani, portTabanlariDagit } from '../calistir/port.js';
import { fetchYoklayici } from '../calistir/saglik.js';
import { CalistirServisi, type ProjeBilgisi } from '../calistir/servis.js';
import type { Db } from '../db.js';
import type { EslemeAdayi } from '../kurum/esleme.js';
import type { OlayYazici } from '../olayYazici.js';
import { varsayilanGhCalistirici } from '../github/ghIstemci.js';
import { projeKoku } from '../yasam/git.js';
import { envanterYerelYolu, klonKokuDizini } from '../yasam/yol.js';
import { iptalliGh, IzlenenEnvanter, SurenIsler } from './izlenen.js';
import type { ServisDikisleri } from './tipler.js';

function yolAc(yol: string | undefined): string | null {
  if (yol === undefined) return null;
  const acik = yol === '~' ? homedir() : yol.startsWith('~/') ? join(homedir(), yol.slice(2)) : yol;
  return isAbsolute(acik) ? acik : null;
}

type YamlProfil = NonNullable<NonNullable<NonNullable<OfisYaml['projeler']>[string]['calistir']>[number]>;

/** ofis.yaml elle profilini ÇALIŞTIR sözleşmesine çevirir; uymayan profil atlanır. */
export function elleProfil(p: YamlProfil): CalistirProfili | null {
  const port = p.port === undefined ? undefined : typeof p.port === 'number' ? { tercih: p.port } : p.port;
  const hazir = p.hazir === undefined ? undefined : {
    ...(p.hazir.http === undefined ? {} : { http: p.hazir.http }),
    ...(p.hazir.log === undefined ? {} : { log: p.hazir.log }),
    ...(p.hazir.zamanAsimiSn === undefined ? {} : { zamanAsimiSn: p.hazir.zamanAsimiSn }),
  };
  const sonuc = CalistirProfiliSemasi.safeParse({
    id: p.id, ad: p.ad, komut: p.komut, kaynak: 'elle', tur: 'elle',
    ...(p.cwd === undefined ? {} : { cwd: p.cwd }),
    ...(port === undefined ? {} : { port }),
    ...(hazir === undefined ? {} : { hazir }),
    ...(p.onkosul === undefined ? {} : { onkosul: p.onkosul }),
    ...(p.ac === undefined ? {} : { ac: p.ac }),
    ...(composeCagrisiBul(p.komut)?.ayrik === true
      ? { not: 'Ayrık compose (up -d): süreç hemen biter, konteynerler sürer; Durdur yine compose stop çalıştırır' } : {}),
  });
  return sonuc.success ? sonuc.data : null;
}

/**
 * ÇALIŞTIR proje çözücüsü. `ofisYamlYolu` verilirse göreli `yol` yaşam döngüsü ve panoyla aynı
 * kuralla (`projeKoku`: YAML dosyasının konumuna göre) çözülür (D7 projeler.ts:19).
 */
export function projeCozucu(
  etkin: () => OfisYaml | null,
  ofisYamlYolu?: string,
  envanterYolu?: (repoId: string) => string | null,
): (projeId: string) => ProjeBilgisi | null {
  return (projeId) => {
    const projeler = etkin()?.projeler ?? {};
    const proje = Object.hasOwn(projeler, projeId) ? projeler[projeId] : undefined;
    if (proje === undefined) return null;
    const kok = proje.yol !== undefined
      ? (ofisYamlYolu !== undefined ? projeKoku(proje.yol, ofisYamlYolu) : yolAc(proje.yol))
      : (proje.repoId ? (envanterYolu?.(proje.repoId) ?? null) : null);
    if (kok === null) return null;
    return {
      kok,
      // Kalıcı taban: YAML `port` ya da açık blokları ayırdıktan sonra sıradan ilk boş blok (bulgu 13;
      // başlatma sırasından bağımsız; 5000 AirPlay değil).
      portTabani: portTabanlariDagit(Object.entries(projeler).map(([id, p]) => [id, p.port] as const)).get(projeId)
        ?? portTabani(proje.port, Object.keys(projeler).indexOf(projeId)),
      elleProfiller: (proje.calistir ?? []).flatMap((p) => elleProfil(p) ?? []),
    };
  };
}

export interface ProjeKurulumu {
  db: Db;
  veriDizini: string;
  ag: FetchSarmal;
  etkin: () => OfisYaml | null;
  yazici: OlayYazici;
  dikis: ServisDikisleri;
  /** ofis.yaml yolu: göreli proje yolları buna göre çözülür. */
  ofisYamlYolu?: string;
}

export function envanterKur(k: ProjeKurulumu): IzlenenEnvanter {
  const hesap = k.etkin()?.github?.hesap;
  // Kapanış iptali gh çağrısına bağlanır; varsayılan çalıştırıcı kurulumda süreç başlatmaz.
  const suren = new SurenIsler();
  return new IzlenenEnvanter({
    db: k.db, yapilandirmaAl: k.etkin, yayinci: k.yazici,
    ghCalistirici: iptalliGh(k.dikis.ghCalistirici ?? varsayilanGhCalistirici(), suren.sinyal),
    ...(hesap === undefined ? {} : { hesap }),
    ...(k.dikis.saat === undefined ? {} : { saat: k.dikis.saat }),
  }, suren);
}

export function calistirKur(k: ProjeKurulumu): CalistirServisi {
  return new CalistirServisi({
    db: k.db, veriDizini: k.veriDizini,
    yokla: fetchYoklayici(k.ag),
    projeCoz: projeCozucu(k.etkin, k.ofisYamlYolu, (repoId) => envanterYerelYolu(k.db, repoId)),
    klonKoku: () => {
      const veri = k.etkin();
      return veri === null ? null : klonKokuDizini(veri);
    },
    olayYaz: (o) => k.yazici.yaz(o),
  });
}

/** Kurum eşleme adayları: yerelde klonu olan, YAML'da henüz olmayan envanter repoları. */
export function eslemeAdaylari(envanter: Pick<IzlenenEnvanter, 'depo'>): () => readonly EslemeAdayi[] {
  return () => envanter.depo.tumRepolar().flatMap((r) => {
    if (r.localPath === null || r.cloneState !== 'local') return [];
    const projeId = basename(r.localPath);
    return [{ projeId, proje: { yol: r.localPath, repoId: r.fullName } }];
  });
}
