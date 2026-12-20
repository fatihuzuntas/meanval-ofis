import type { IpucuKurali, OfisYaml, ProjeDurumu, ProjeTanimi, YasamEtkinlikKaynagi } from '@ofis/contracts';

export const GUN_MS = 86_400_000;
export const TARAMA_ARALIGI_MS = 6 * 60 * 60 * 1000;

export function yasamEsikleri(ayar: OfisYaml['yasamDongusu']) {
  return {
    salon: ayar?.salonaOner?.etkinlikYokGun ?? 14,
    arsiv: ayar?.arsiveOner?.etkinlikYokGun ?? 90,
    cagir: ayar?.cagirOner?.pencereGun ?? 3,
    gecici: ayar?.geciciVarsayilanGun ?? 14,
    erteleme: ayar?.ertelemeGun ?? 14,
  };
}

export interface Etkinlik {
  gitYok: boolean;
  sonCommit: number | null;
  degisim: number | null;
  sonGorev: number | null;
}

/** Kaynakların birleşimi (yasam/etkinlik.ts). Durum geçişi etkinlik sayılmaz. */
export interface EtkinlikOzeti {
  sonEtkinlik: number | null;
  kaynak: YasamEtkinlikKaynagi | null;
  /** Son commit ya da push; geri çağırma yalnız buna bakar. */
  sonKod: number | null;
  /** Kod geçmişi okunamadı (git ve GitHub yok): arşiv önerilmez. */
  belirsiz: boolean;
}

export interface Oneri {
  kural: IpucuKurali;
  hedefler: ProjeDurumu[];
}

export interface KuralGirdisi {
  durum: ProjeDurumu;
  geciciBitis: number | null;
  onceGeciciydi: boolean;
  etkinlik: EtkinlikOzeti | null;
  /** Yalnız geri çağırma tekrarını ve yeni etkinleştirilen projeyi korur; hareketsizlik yaşını sıfırlamaz. */
  sonGecis?: number | null;
  acikGorev?: boolean;
  /** Coolify'da çalışıyor: en çok salona. */
  canli?: boolean | null;
  /** Coolify eşlemesi belirsiz ya da gözlenmedi: arşiv önerilmez. */
  canliBelirsiz?: boolean;
  simdi: number;
  esikler: ReturnType<typeof yasamEsikleri>;
}

export function yasamOnerisi(g: KuralGirdisi): Oneri | null {
  const { durum, geciciBitis, onceGeciciydi, etkinlik, simdi, esikler } = g;
  const sonKod = etkinlik?.sonKod ?? null;
  const son = etkinlik?.sonEtkinlik ?? null;
  const gun = son === null ? null : (simdi - son) / GUN_MS;

  if ((durum === 'beklemede' || durum === 'arsiv') && sonKod !== null &&
      sonKod > (g.sonGecis ?? 0) && sonKod <= simdi && simdi - sonKod <= esikler.cagir * GUN_MS) {
    return { kural: 'cagir', hedefler: [onceGeciciydi ? 'gecici' : 'aktif'] };
  }
  if (g.acikGorev === true) return null;
  // Bilinmeyen etkinlik, canlı ya da belirsiz eşleme arşivi kapatır.
  const arsivSerbest = etkinlik !== null && !etkinlik.belirsiz && g.canli !== true && g.canliBelirsiz !== true;
  if (durum === 'gecici' && ((geciciBitis !== null && geciciBitis <= simdi) || (gun !== null && gun >= esikler.gecici))) {
    return { kural: 'gecici_bitti', hedefler: arsivSerbest ? ['arsiv', 'beklemede', 'aktif'] : ['beklemede', 'aktif'] };
  }
  if (gun === null || etkinlik === null) return null;
  if (durum === 'aktif') {
    // Elle yeniden etkinleştirilen proje salon eşiği kadar rahat bırakılır.
    if (g.sonGecis != null && simdi - g.sonGecis < esikler.salon * GUN_MS) return null;
    if (gun >= esikler.arsiv && arsivSerbest) return { kural: 'arsive', hedefler: ['arsiv', 'beklemede'] };
    if (gun >= esikler.salon) return { kural: 'salona', hedefler: ['beklemede'] };
  }
  if (durum === 'beklemede' && gun >= esikler.arsiv && arsivSerbest) return { kural: 'arsive', hedefler: ['arsiv'] };
  return null;
}

export function projeDurumu(proje: ProjeTanimi): ProjeDurumu {
  return proje.durum ?? 'beklemede';
}
