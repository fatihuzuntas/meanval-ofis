// Kayıt modu envanter görünümü (M2 kabul 11, plan §22.3, §8.5).
// Gerçek repo/sahip/org/yol/kurum adlarını ve özel erişim/katkı ayrıntılarını gizler.
import {
  ATANMAMIS_KURUM_ROZETI,
  type EnvanterListeSonucu,
  type EnvanterSenkronSonucu,
  type OfisYaml,
  type RepoKarti,
  type SenkronOzeti,
} from '@ofis/contracts';

interface TakmaTablo {
  sahip: Map<string, string>;
  kurum: Map<string, { id: string; ad: string }>;
  repo: Map<string, string>;
  org: Map<string, string>;
}

function tabloKur(kurumlar: OfisYaml['kurumlar'] = {}): TakmaTablo {
  let sira = 0;
  const kurum = new Map(Object.entries(kurumlar).map(([id, k], i) =>
    [id, { id: `kurum-pano-${i + 1}`, ad: k.takmaAd ?? `Kurum ${++sira}` }]));
  return { sahip: new Map(), kurum, repo: new Map(), org: new Map() };
}

function takmaAl(harita: Map<string, string>, anahtar: string, onek: string): string {
  const k = anahtar.toLowerCase();
  const varOlan = harita.get(k);
  if (varOlan !== undefined) return varOlan;
  const yeni = `${onek} ${harita.size + 1}`;
  harita.set(k, yeni);
  return yeni;
}

function senkronMaskele(ozet: SenkronOzeti, tablo: TakmaTablo): SenkronOzeti {
  return {
    ...ozet,
    kisitliOrgler: ozet.kisitliOrgler.map((o) => takmaAl(tablo.org, o, 'Org')),
    bosOrgler: ozet.bosOrgler.map((o) => takmaAl(tablo.org, o, 'Org')),
    hatalar: ozet.hatalar.map((h) => ({
      ...h,
      kapsam: h.kapsam.startsWith('orgs/') ? 'orgs/<gizli>/repos'
        : h.kapsam.startsWith('repos/') ? 'repos/<gizli>' : h.kapsam,
      mesaj: `Senkron hatası (${h.kod})`,
    })),
  };
}

function kartMaskele(kart: RepoKarti, sira: number, tablo: TakmaTablo): RepoKarti {
  const sahipTakma = takmaAl(tablo.sahip, kart.owner, 'Sahip');
  const repoTakma = takmaAl(tablo.repo, kart.normalizedFullName, 'Repo');
  const tamAd = `${sahipTakma}/${repoTakma}`;
  const kurumTakma = kart.kurumId ? tablo.kurum.get(kart.kurumId) ?? null : null;
  const kurumEtiketi =
    kurumTakma === null
      ? ATANMAMIS_KURUM_ROZETI
      : kart.kurumKaynagi === 'oneri'
        ? `${kurumTakma.ad} (öneri)`
        : kurumTakma.ad;

  // Plan §22.3: Özel erişim verisi kayıt modunda gizlenir.
  const ozelGizli = kart.isPrivate;
  const katkilar = ozelGizli
    ? []
    : kart.katkilar.map((k) => ({
        ...k,
        actor: 'hesap',
        etiket: `${k.windowStart.slice(0, 10)}..${k.windowEnd.slice(0, 10)}: ${k.count} ${k.kind}`,
      }));

  return {
    ...kart,
    id: `repo-${sira}`,
    nodeId: null,
    fullName: tamAd,
    normalizedFullName: tamAd.toLowerCase(),
    owner: sahipTakma,
    viewerPermission: ozelGizli ? null : kart.viewerPermission,
    parentRepo: kart.parentRepo ? 'ust-repo' : null,
    localPath: kart.localPath ? `/yerel/proje-${sira}` : null,
    projeId: kart.projeId ? `proje-${sira}` : null,
    kurumId: kurumTakma?.id ?? null,
    aliases: kart.aliases.map((_, i) => `eski-ad-${i + 1}`),
    sourceScopes: kart.sourceScopes.map((s) => (s.startsWith('orgs/') ? 'orgs/<gizli>/repos' : s)),
    katkilar,
    rozetler: {
      ...kart.rozetler,
      sahiplik: `${sahipTakma} / ${kart.rozetler.rolEtiketi}`,
      kurumEtiketi,
      katkiEtiketi: ozelGizli ? null : kart.rozetler.katkiEtiketi,
    },
  };
}

export function envanterListeKayitGorunumu(sonuc: EnvanterListeSonucu, kurumlar?: OfisYaml['kurumlar']): EnvanterListeSonucu {
  const tablo = tabloKur(kurumlar);
  return {
    ...sonuc,
    ogeler: sonuc.ogeler.map((k, i) => kartMaskele(k, i + 1, tablo)),
    sonSenkron: sonuc.sonSenkron ? senkronMaskele(sonuc.sonSenkron, tablo) : null,
  };
}

export function envanterSenkronKayitGorunumu(sonuc: EnvanterSenkronSonucu): EnvanterSenkronSonucu {
  const tablo = tabloKur();
  return {
    ...sonuc,
    senkron: senkronMaskele(sonuc.senkron, tablo),
  };
}
