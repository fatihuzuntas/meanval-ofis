// Proje ↔ Coolify uygulaması eşlemesi (plan §5.4): yalnız mevcut gözlemi okur, ağ çağrısı yapmaz.
// Önce `uuid`; yoksa ad ile ve yalnız ad panelde tekse. Aynı adlı iki uygulamada tahmin yapılmaz.
import type { CoolifyPaneli, CoolifyUygulamasi, ProjeTanimi } from '@ofis/contracts';

export type ProjeCoolifyHedefi = NonNullable<NonNullable<ProjeTanimi['canli']>['coolify']>;

export type CoolifyEslemesi =
  | { esleme: 'eslesti'; panel: CoolifyPaneli; uygulama: CoolifyUygulamasi }
  | { esleme: 'belirsiz' | 'bulunamadi'; panel: CoolifyPaneli }
  | { esleme: 'gozlenmedi'; panel: CoolifyPaneli | null }
  | { esleme: 'panel_yok' };

/** Panel içinde hedefe uyan uygulamalar; ad belirsizse boş döner (Şu An süzgeciyle aynı kural). */
export function eslesenUygulamalar(panel: CoolifyPaneli, hedef: ProjeCoolifyHedefi | undefined): CoolifyUygulamasi[] {
  return panel.uygulamalar.filter(u => hedef?.uuid
    ? u.uuid === hedef.uuid
    : u.ad !== null && u.ad === hedef?.uygulama && panel.uygulamalar.filter(a => a.ad === u.ad).length === 1);
}

/** Projenin Coolify hedefini gözlenmiş paneller içinde çözer; kurum uyuşmazsa panel yok sayılır. */
export function coolifyUygulamasiEsle(
  paneller: readonly CoolifyPaneli[], kurumId: string, hedef: ProjeCoolifyHedefi,
): CoolifyEslemesi {
  const panel = paneller.find(p => p.panelId === hedef.panel && p.kurumId === kurumId);
  if (panel === undefined) return { esleme: 'panel_yok' };
  if (panel.durum !== 'incelendi' || panel.observedAt === null) return { esleme: 'gozlenmedi', panel };
  const [uygulama] = eslesenUygulamalar(panel, hedef);
  if (uygulama !== undefined) return { esleme: 'eslesti', panel, uygulama };
  const ayniAd = !hedef.uuid && hedef.uygulama !== undefined
    && panel.uygulamalar.filter(u => u.ad === hedef.uygulama).length > 1;
  return { esleme: ayniAd ? 'belirsiz' : 'bulunamadi', panel };
}
