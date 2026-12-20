// Kayıt modunda sahne girdisi (astra bulgu 4): kişisel kurumun odaları, o odalardaki çalışanlar ve kanattaki projeler
// yerleşim ile sahne modelinin ORTAK girişinden çıkarılır; tohum/demo yolunda da kişisel asistan olayla sahneye dönemez.
// Ortak alandaki (geçici, beklemede, arşiv) kişisel proje kalır, odası düşer (host `kisiselSuz` ile aynı kural). Three'siz.
import { KISISEL_KURUM, suitOdaDolulugu } from '@ofis/yerlesim';
import type { LayoutGirdisi } from '@ofis/yerlesim';

const ORTAK_ALAN: ReadonlySet<string> = new Set(['gecici', 'beklemede', 'arsiv']);

export function kayitGirdisi(g: LayoutGirdisi, kayitModu: boolean): LayoutGirdisi {
  if (!kayitModu) return g;
  const kisiselOdalar = new Set(g.odalar.filter((o) => o.kurum === KISISEL_KURUM).map((o) => o.id));
  // Proje adı (bulgu 18) kayıt modunda hiç taşınmaz; host zaten göndermez, tohum/demo yolu için de düşer.
  const projeler = g.projeler.flatMap(({ ad, ...adsiz }) => {
    const p = ad === undefined ? adsiz : { ...adsiz, ad: undefined };
    const kisiselKanat = p.kurum === KISISEL_KURUM || (p.oda !== undefined && kisiselOdalar.has(p.oda));
    if (!kisiselKanat) return [p];
    if (!ORTAK_ALAN.has(p.durum)) return [];
    if (p.oda === undefined || !kisiselOdalar.has(p.oda)) return [p];
    return [{ ...p, oda: undefined }];
  });
  const kisiselKalir = projeler.some((p) => p.kurum === KISISEL_KURUM);
  // Süit ölçüsü süzgeçten önce alınır (bulgu 7); host ölçtüyse onunki geçerli.
  const olcu = g.suitOdaDolulugu ?? suitOdaDolulugu(g);
  return {
    kurumlar: g.kurumlar.filter((k) => k.id !== KISISEL_KURUM || kisiselKalir),
    odalar: g.odalar.filter((o) => !kisiselOdalar.has(o.id)),
    calisanlar: g.calisanlar.filter((c) => !kisiselOdalar.has(c.oda)),
    projeler,
    ...(olcu.length > 0 ? { suitOdaDolulugu: olcu } : {}),
  };
}
