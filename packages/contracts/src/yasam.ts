import { z } from 'zod';
import { ProjeDurumuSemasi } from './ofisYaml.js';
import { CoolifySaglikSemasi, CoolifyUygulamasiSemasi, GozlemZamaniSemasi } from './ortamlar.js';
import type { SahneSunumAraclari } from './sahne.js';

const Kimlik = z.string().min(1);
const Zaman = z.int().nonnegative();
export const ProjeGecisKaynagiSemasi = z.enum(['kullanici', 'oneri', 'yaml', 'icealim']);
export const IpucuKuraliSemasi = z.enum(['salona', 'arsive', 'cagir', 'gecici_bitti']);
export const PanoKlasorDurumuSemasi = z.enum(['var', 'yok', 'dizin_degil']);

export const ProjePanoParamsSemasi = z.strictObject({});
export const ProjeDurumDegistirParamsSemasi = z.strictObject({
  projeId: Kimlik,
  durum: ProjeDurumuSemasi,
  oncekiDurum: ProjeDurumuSemasi.optional(),
});
export const ProjeDurumDegistirSonucuSemasi = z.strictObject({
  degisti: z.boolean(),
  durum: ProjeDurumuSemasi,
});

export const ProjeYolAyarlaParamsSemasi = z.strictObject({
  projeId: Kimlik,
  yol: z.string().trim().min(1).max(2048),
  olustur: z.boolean().optional(),
});
export const ProjeYolAyarlaSonucuSemasi = z.strictObject({
  projeId: Kimlik,
  yol: z.string().max(2048).nullable(),
  klasorDurumu: PanoKlasorDurumuSemasi,
  olusturuldu: z.boolean(),
});

/** Kayıt modunda `proje.yolAyarla` yanıtı proje yolunu gizler, proje kimliğini takma ada indirger. */
export function projeYolAyarlaSunumu(sonuc: unknown, araclar: SahneSunumAraclari): ProjeYolAyarlaSonucu {
  const v = ProjeYolAyarlaSonucuSemasi.parse(sonuc);
  return {
    ...v,
    projeId: araclar.tamTakma(v.projeId) ?? araclar.opak('proje', v.projeId),
    yol: null,
  };
}

export const IpucuYanitlaParamsSemasi = z.discriminatedUnion('yanit', [
  z.strictObject({ ipucuId: z.int().positive(), yanit: z.literal('kabul'), durum: ProjeDurumuSemasi }),
  z.strictObject({ ipucuId: z.int().positive(), yanit: z.enum(['ertele', 'sorma']) }),
]);
export const IpucuYanitlaSonucuSemasi = z.strictObject({ yanitlandi: z.boolean() });

/** Son etkinliğin kaynağı; durum geçişleri etkinlik sayılmaz. */
export const YasamEtkinlikKaynagiSemasi = z.enum(['commit', 'push', 'gorev', 'defter', 'deploy']);
/** Öneri kartının kanıtı: son etkinlik, kaç gün önce, kaynağı ve Coolify'da canlı olup olmadığı (bilinmiyorsa null). */
export const YasamKanitiSemasi = z.strictObject({
  sonEtkinlik: Zaman.nullable(),
  gun: z.int().nonnegative().nullable(),
  kaynak: YasamEtkinlikKaynagiSemasi.nullable(),
  canli: z.boolean().nullable(),
});

export const YasamIpucuSemasi = z.strictObject({
  id: z.int().positive(),
  projeId: Kimlik,
  kural: IpucuKuraliSemasi,
  olusturuldu: Zaman,
  hedefler: z.array(ProjeDurumuSemasi).min(1).max(3),
  // Eski host yanıtı taşımayabilir.
  kanit: YasamKanitiSemasi.optional(),
});

/**
 * Proje kartının canlı karşılığı (plan §5.4): adresler yalnız onaylı `projeler.<id>.canli` yapılandırmasından,
 * sağlık host'un mevcut Coolify gözleminden gelir (yeni yoklama yok). Kayıt modunda adres ve uygulama adı null.
 */
export const PanoBaglantiTuruSemasi = z.enum(['canli', 'demo', 'coolify']);
/** `engel` null ise bağlantı açılabilir; değilse kart nedenini yazar ve düğme göstermez. */
export const PanoBaglantiEngeliSemasi = z.enum([
  'kayit_modu', 'https_degil', 'panel_yok', 'gozlenmedi', 'bulunamadi', 'belirsiz',
]);
export const PanoBaglantiSemasi = z.strictObject({
  tur: PanoBaglantiTuruSemasi,
  url: z.string().max(2048).nullable(),
  engel: PanoBaglantiEngeliSemasi.nullable(),
});
export const PanoCoolifyEslemesiSemasi = z.enum(['eslesti', 'belirsiz', 'bulunamadi', 'gozlenmedi', 'panel_yok']);
export const PanoCoolifySemasi = z.strictObject({
  esleme: PanoCoolifyEslemesiSemasi,
  uygulamaAd: z.string().max(160).nullable(),
  durum: CoolifyUygulamasiSemasi.shape.durum.nullable(),
  saglik: CoolifySaglikSemasi.nullable(),
  observedAt: GozlemZamaniSemasi.nullable(),
  stale: z.boolean(),
});
export const PanoCanliSemasi = z.strictObject({
  baglantilar: z.array(PanoBaglantiSemasi).max(3),
  coolify: PanoCoolifySemasi.nullable(),
});

export const PanoProjesiSemasi = z.strictObject({
  id: Kimlik,
  ad: Kimlik,
  kurumId: Kimlik,
  durum: ProjeDurumuSemasi,
  yerel: z.boolean(),
  repo: Kimlik.nullable(),
  hassas: z.boolean(),
  geciciBitis: z.string().nullable(),
  gitYok: z.boolean(),
  sonCommit: Zaman.nullable(),
  // Eski host yanıtı alan taşımayabilir; yoksa kart canlı satırı çizmez.
  canli: PanoCanliSemasi.nullable().optional(),
  /** Çözümlenmiş proje klasörü yolu; kayıt modunda null. */
  yol: z.string().max(2048).nullable().optional(),
  klasorDurumu: PanoKlasorDurumuSemasi.optional(),
  /** `canli.coolify.panel`; kayıt modunda null. */
  coolifyPanel: Kimlik.nullable().optional(),
  /** Projenin kurumuna ait `ortamlar.coolify[]` kimlikleri; kayıt modunda boş. */
  coolifySecenekleri: z.array(Kimlik).max(50).optional(),
  /** Projede bağlı Coolify uygulaması (uuid/ad) tanımlı mı; sırsız bayrak, kayıt modunda false. */
  coolifyUygulamaVar: z.boolean().optional(),
  coolifyUygulamaAd: z.string().max(160).nullable().optional(),
});

export const PanoKurumuSemasi = z.strictObject({
  id: Kimlik, ad: Kimlik, renk: z.string().regex(/^#[\da-fA-F]{6}$/).nullable(),
});

export const ProjePanoSonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  projeler: z.array(PanoProjesiSemasi),
  kurumlar: z.array(PanoKurumuSemasi),
  ipuclari: z.array(YasamIpucuSemasi),
});

export type ProjeGecisKaynagi = z.infer<typeof ProjeGecisKaynagiSemasi>;
export type IpucuKurali = z.infer<typeof IpucuKuraliSemasi>;
export type PanoKlasorDurumu = z.infer<typeof PanoKlasorDurumuSemasi>;
export type IpucuYanitlaParams = z.infer<typeof IpucuYanitlaParamsSemasi>;
export type ProjeDurumDegistirParams = z.infer<typeof ProjeDurumDegistirParamsSemasi>;
export type ProjeDurumDegistirSonucu = z.infer<typeof ProjeDurumDegistirSonucuSemasi>;
export type ProjeYolAyarlaParams = z.infer<typeof ProjeYolAyarlaParamsSemasi>;
export type ProjeYolAyarlaSonucu = z.infer<typeof ProjeYolAyarlaSonucuSemasi>;
export type YasamIpucu = z.infer<typeof YasamIpucuSemasi>;
export type YasamEtkinlikKaynagi = z.infer<typeof YasamEtkinlikKaynagiSemasi>;
export type YasamKaniti = z.infer<typeof YasamKanitiSemasi>;
export type PanoBaglantiTuru = z.infer<typeof PanoBaglantiTuruSemasi>;
export type PanoBaglantiEngeli = z.infer<typeof PanoBaglantiEngeliSemasi>;
export type PanoBaglanti = z.infer<typeof PanoBaglantiSemasi>;
export type PanoCoolify = z.infer<typeof PanoCoolifySemasi>;
export type PanoCanli = z.infer<typeof PanoCanliSemasi>;
export type PanoProjesi = z.infer<typeof PanoProjesiSemasi>;
export type ProjePanoSonucu = z.infer<typeof ProjePanoSonucuSemasi>;
