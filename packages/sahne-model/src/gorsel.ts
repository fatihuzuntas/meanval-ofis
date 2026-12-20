// Görsel durum → poz/ekran/nokta tablosu (plan §12.7). Three'siz; renderer yalnız bu değerleri çizer.

export const GORSEL_DURUMLAR = [
  'bosta', 'kuyrukta', 'dagitim', 'basladi', 'okuyor', 'dusunuyor', 'yaziyor', 'komut', 'ariyor',
  'onay_bekliyor', 'limit', 'devir', 'bitti', 'hata', 'kesildi',
  'salonda', 'salonda_calisiyor', 'tasiniyor', 'arsivden_cikis', 'arsive_giris',
  // İş Kabul'den proje sorumlusuna dosya teslimi (M7).
  'dosya_teslim',
] as const;
export type GorselDurum = (typeof GORSEL_DURUMLAR)[number];

export type Poz =
  | 'oturur-nefes' | 'oturur' | 'yuruyor' | 'ekrana-egilir' | 'ekran-tarar' | 'klavye-hizli'
  | 'klavye-duraklamali' | 'el-cenede' | 'el-havada' | 'yaslanir' | 'yari-kalkar' | 'gerinir'
  | 'bas-egik' | 'kanepe-kahve' | 'kanepe-laptop' | 'kutu-tasir' | 'ayakta-kahve' | 'ayakta-klavye';

export type Ekran =
  | 'kapali' | 'los' | 'acik' | 'sakin-mavi' | 'parlak-turkuaz' | 'terminal-yesili' | 'mor-nabiz'
  | 'sari-cerceve' | 'karanlik' | 'yesil-parilti' | 'kirmizi-cerceve' | 'isik-izi';

export type NoktaRengi = 'gri' | 'sari' | 'mavi' | 'yesil' | 'turuncu' | 'kirmizi' | 'soluk-gri' | 'yok';

/**
 * Karakterin sahnedeki yeri: masa/pod koltuğu, kanepe, arşiv okuma masası, kahve köşesi (limit), girişteki
 * ziyaretçi terminali (dış CLI, M7), yolda ya da çizilmez.
 */
export type Konum = 'masa' | 'kanepe' | 'okuma' | 'kahve' | 'giris' | 'yolda' | 'gizli';

export interface DurumGorseli {
  readonly poz: Poz;
  readonly ekran: Ekran;
  readonly nokta: NoktaRengi;
}

export const DURUM_TABLOSU: Readonly<Record<GorselDurum, DurumGorseli>> = {
  bosta: { poz: 'oturur-nefes', ekran: 'los', nokta: 'gri' },
  kuyrukta: { poz: 'oturur', ekran: 'los', nokta: 'sari' },
  dagitim: { poz: 'yuruyor', ekran: 'los', nokta: 'mavi' },
  basladi: { poz: 'ekrana-egilir', ekran: 'acik', nokta: 'yesil' },
  okuyor: { poz: 'ekran-tarar', ekran: 'sakin-mavi', nokta: 'yesil' },
  dusunuyor: { poz: 'ekran-tarar', ekran: 'sakin-mavi', nokta: 'yesil' },
  yaziyor: { poz: 'klavye-hizli', ekran: 'parlak-turkuaz', nokta: 'yesil' },
  komut: { poz: 'klavye-duraklamali', ekran: 'terminal-yesili', nokta: 'yesil' },
  ariyor: { poz: 'el-cenede', ekran: 'mor-nabiz', nokta: 'yesil' },
  onay_bekliyor: { poz: 'el-havada', ekran: 'sari-cerceve', nokta: 'turuncu' },
  limit: { poz: 'yaslanir', ekran: 'karanlik', nokta: 'turuncu' },
  devir: { poz: 'yari-kalkar', ekran: 'isik-izi', nokta: 'yesil' },
  bitti: { poz: 'gerinir', ekran: 'yesil-parilti', nokta: 'yesil' },
  hata: { poz: 'bas-egik', ekran: 'kirmizi-cerceve', nokta: 'kirmizi' },
  kesildi: { poz: 'bas-egik', ekran: 'kirmizi-cerceve', nokta: 'kirmizi' },
  salonda: { poz: 'kanepe-kahve', ekran: 'kapali', nokta: 'soluk-gri' },
  // Ekran rengi alttaki etkinlikten gelir (Gosterim.etkinlik).
  salonda_calisiyor: { poz: 'kanepe-laptop', ekran: 'acik', nokta: 'yesil' },
  tasiniyor: { poz: 'kutu-tasir', ekran: 'kapali', nokta: 'mavi' },
  arsivden_cikis: { poz: 'kutu-tasir', ekran: 'kapali', nokta: 'mavi' },
  arsive_giris: { poz: 'kutu-tasir', ekran: 'kapali', nokta: 'yok' },
  dosya_teslim: { poz: 'kutu-tasir', ekran: 'los', nokta: 'mavi' },
};

/** Koşu etkinliği sayılan durumlar (salon/arşivde `salonda_calisiyor` altında gösterilir). */
export const ETKINLIK_DURUMLARI: ReadonlySet<GorselDurum> = new Set([
  'kuyrukta', 'basladi', 'okuyor', 'dusunuyor', 'yaziyor', 'komut', 'ariyor', 'onay_bekliyor', 'limit', 'devir', 'bitti', 'hata', 'kesildi',
]);

/** Renderer'ın çizdiği tek karakter görünümü. */
export interface Gosterim {
  readonly durum: GorselDurum;
  /** `salonda_calisiyor` iken ekran rengini veren alt etkinlik; diğerlerinde durumla aynı. */
  readonly etkinlik: GorselDurum;
  readonly poz: Poz;
  readonly ekran: Ekran;
  readonly nokta: NoktaRengi;
  readonly konum: Konum;
  readonly balon: string | null;
  /** Kuyruk sıra numarası (`kuyrukta`). */
  readonly siraNo: number | null;
}

export function gosterim(
  durum: GorselDurum,
  konum: Konum,
  balon: string | null = null,
  siraNo: number | null = null,
): Gosterim {
  // Salon ya da arşivde koşan iş: poz kanepe/okuma masası, ekran alttaki etkinlikten.
  const salonda = (konum === 'kanepe' || konum === 'okuma') && ETKINLIK_DURUMLARI.has(durum);
  const ust: GorselDurum = salonda ? 'salonda_calisiyor' : durum;
  const g = DURUM_TABLOSU[ust];
  // Limitte kahve köşesinde ayakta, elde fincan (M12); ziyaretçi terminalde ayakta yazar (M7).
  const poz = konum === 'kahve' ? 'ayakta-kahve' : konum === 'giris' ? 'ayakta-klavye' : g.poz;
  return {
    durum: ust, etkinlik: durum, poz,
    ekran: salonda ? DURUM_TABLOSU[durum].ekran : g.ekran,
    nokta: salonda ? DURUM_TABLOSU[durum].nokta : g.nokta,
    konum, balon, siraNo,
  };
}
