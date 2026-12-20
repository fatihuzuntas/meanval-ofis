// Etiketlerde görünen adlar. Kayıt modunda proje ve kurum adı yerine takma ad (plan §8.5, v4 §28.4):
// demo tohumu renderer'da üretildiği için süzme burada yapılır; host verisi zaten süzülmüş gelir.
import type { Yerlesim } from '@ofis/yerlesim';
import { CEKIRDEK_KANAT } from '@ofis/yerlesim';
import { ziyaretciMi } from '@ofis/sahne-model';

const ROL_ADLARI: Readonly<Record<string, string>> = {
  'genel-mudur': 'Genel Müdür',
  planlayici: 'Planlayıcı',
  inceleyici: 'İnceleyici',
  'guvenlik-denetcisi': 'Güvenlik Denetçisi',
  'ikinci-gorus': 'İkinci Görüş',
  'seo-geo': 'SEO/GEO Denetçisi',
  'icerik-guncelleyici': 'İçerik Güncelleyici',
  'operasyon-nobetcisi': 'Operasyon Nöbetçisi',
  'bagimlilik-bakicisi': 'Bağımlılık Bakıcısı',
  'hata-avcisi': 'Hata Avcısı',
  'is-kabul': 'İş Kabul',
  'gorsel-uretici': 'Görsel Üretici',
  'gorsel-alternatif': 'Görsel Alternatif',
  'vektor-ui': 'Vektör / UI',
  'uc-b-uretici': '3B Üretici',
  // Tohumdaki kişisel kanat (kimlikler ASCII; kayıt modunda bu karakterler sahneye hiç girmez).
  'kisisel-asistan': 'Kişisel Asistan',
  'cv-duzenleme': 'CV Düzenleme',
  'is-bulma': 'İş Bulma',
  'hayat-planlama': 'Hayat Planlama',
};

/** Host'un kayıt modu opak takma adlarının (`calisan-2`, host OpakAdlar) Türkçe görünümü (canlı tur bulgu 12). */
const OPAK_TUR_ADI: Readonly<Record<string, string>> = {
  calisan: 'Çalışan', kurum: 'Kurum', oda: 'Oda', proje: 'Proje', hesap: 'Hesap', rutin: 'Rutin', mcp: 'MCP',
};

/** `seo-geo` → `Seo geo`: bilinmeyen rol kimliği için okunur biçim. */
export function okunurKimlik(id: string): string {
  const opak = /^([a-z]+)-(\d+)$/.exec(id);
  const tur = opak?.[1] === undefined ? undefined : OPAK_TUR_ADI[opak[1]];
  if (tur !== undefined) return `${tur} ${opak?.[2] ?? ''}`;
  const d = id.replace(/[-_]+/g, ' ').trim();
  return d.length === 0 ? id : d.charAt(0).toLocaleUpperCase('tr-TR') + d.slice(1);
}

export interface Adlar {
  karakter(id: string): string;
  kanat(kanatId: string): string;
  /** Kurum kanadındaki oda adı kayıt modunda gösterilmez (null). */
  oda(odaId: string): string | null;
  /** Proje sorumlusunun ikinci satırı: kurum adı (takma). */
  projeKurumu(projeId: string): string | null;
}

/** Proje kimliği ya da kimlik + görünen ad (ofis.yaml `ad`; canlı tur bulgu 18). */
export type ProjeAdKaydi = string | { readonly id: string; readonly ad?: string | undefined };

export function adlarKur(y: Yerlesim, projeKayitlari: readonly ProjeAdKaydi[], kayitModu: boolean): Adlar {
  const kayitlar = projeKayitlari.map((p) => (typeof p === 'string' ? { id: p, ad: undefined } : p));
  const projeler = new Set(kayitlar.map((p) => p.id));
  // Gerçek proje adı yalnız normal modda tutulur; kayıt modunda haritaya hiç girmez.
  const projeAdi = new Map(kayitModu ? [] : kayitlar.flatMap((p) => (p.ad?.trim() ? [[p.id, p.ad.trim()] as const] : [])));
  const takma = new Map([...projeler].sort().map((id, i) => [id, `Proje ${i + 1}`] as const));
  const kanatAdi = new Map<string, string>();
  // Aynı kurumun cephelere bölünmüş kanatları aynı takma harfi alır; kurumsuz kanatların adı yerleşimin nötr adıdır
  // (Ortak çekirdek, Patron Süiti, proje odaları).
  const kurumHarfi = new Map<string, string>();
  for (const k of y.kanatlar) {
    if (k.id === CEKIRDEK_KANAT || k.id.startsWith(`${CEKIRDEK_KANAT}:`)) kanatAdi.set(k.id, 'Ortak çekirdek');
    else if (k.kurumId === null || !kayitModu) kanatAdi.set(k.id, k.ad);
    else {
      const harf = kurumHarfi.get(k.kurumId) ?? `Kurum ${String.fromCharCode(65 + (kurumHarfi.size % 26))}`;
      kurumHarfi.set(k.kurumId, harf);
      kanatAdi.set(k.id, harf);
    }
  }
  const projeKanadi = new Map<string, string>();
  for (const r of y.yerler) {
    if (r.projeId === null || projeKanadi.has(r.projeId)) continue;
    const kanat = r.kanatId ?? y.kanatlar.find((k) => k.kurumId === r.kurumId)?.id;
    if (kanat !== undefined) projeKanadi.set(r.projeId, kanat);
  }
  return {
    karakter: (id) => {
      // Dış CLI ziyaretçisi kimliksizdir (M7): yalnız "Ziyaretçi", sağlayıcı rozette.
      if (ziyaretciMi(id)) return 'Ziyaretçi';
      if (projeler.has(id)) return kayitModu ? (takma.get(id) ?? 'Proje') : (projeAdi.get(id) ?? id);
      return ROL_ADLARI[id] ?? okunurKimlik(id);
    },
    kanat: (id) => kanatAdi.get(id) ?? (kayitModu ? 'Kurum' : id),
    oda: (id) => {
      const o = y.odalar.find((r) => r.id === id);
      if (!o) return null;
      return kayitModu && o.kurumId !== null ? null : o.ad;
    },
    projeKurumu: (projeId) => {
      const kanat = projeKanadi.get(projeId);
      return kanat === undefined ? null : (kanatAdi.get(kanat) ?? null);
    },
  };
}
