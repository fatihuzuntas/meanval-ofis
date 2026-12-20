// `sahne.yerlesim` (plan §12, v4 §26.5): host, ofis.yaml + envanter + canlı durumdan @ofis/yerlesim
// girdisini üretir. Kayıt modunda kişisel kanat, amblem anahtarları ve sahip adı çıkarılır.
// Kalan adlar çıkışta takma adla süzülür (sonuç `adIcermez: false`).
import { z } from 'zod';
import { AmblemAnahtariSemasi, OdaTuruSemasi } from './ofisYaml.js';

const Id = z.string().min(1).max(200);
/** Sahne ad sınırı (UTF-16 birimi); host uzun YAML/intake proje adını buna kırpar (Fable dalga 6 bulgu 7). */
export const SAHNE_AD_EN_UZUN = 200;
const Ad = z.string().min(1).max(SAHNE_AD_EN_UZUN);
export const SahneProjeDurumuSemasi = z.enum(['aktif', 'gecici', 'beklemede', 'arsiv', 'haric']);

export const SahneYerlesimGirdisiSemasi = z.strictObject({
  kurumlar: z.array(z.strictObject({
    id: Id, ad: Ad, renk: z.string().max(40).optional(), arsiv: z.boolean().optional(),
    prestijli: z.boolean().optional(), amblem: AmblemAnahtariSemasi.optional(),
  })),
  odalar: z.array(z.strictObject({
    id: Id, ad: Ad, kurum: Id.optional(), renk: z.string().max(40).optional(), tur: OdaTuruSemasi.optional(),
  })),
  calisanlar: z.array(z.strictObject({ id: Id, oda: Id, tur: z.enum(['rol', 'yonetim', 'proje']).optional() })),
  projeler: z.array(z.strictObject({
    id: Id, kurum: Id, durum: SahneProjeDurumuSemasi, oda: Id.optional(), uzak: z.boolean().optional(),
    /** ofis.yaml proje adı (etiket; canlı tur bulgu 18). Kayıt modunda host koymaz, sunum düşürür. */
    ad: Ad.optional(),
  })),
  /**
   * Nötr süit ölçüsü (astra bulgu 7): host kişisel kanadı süzmeden önce süit güney odası başına oturan
   * sayısını verir (ad/kimlik yok). Kayıt modunda yerleşim Toplantı Odası'nı bu ölçüyle kurar; plan iki modda aynı.
   */
  suitOdaDolulugu: z.array(z.int().nonnegative().max(10_000)).max(200).optional(),
});

export const SahneYerlesimSonucuSemasi = z.strictObject({
  /** @ofis/yerlesim `layout()` girdisi (LayoutGirdisi ile aynı biçim). */
  girdi: SahneYerlesimGirdisiSemasi,
  kayitModu: z.boolean(),
  /** Canlı durum: etkin koşusu olan çalışanlar (masada çalışıyor). */
  calisiyor: z.array(Id),
  observedAt: z.int().nonnegative(),
  /** ofis.yaml `ofis.sahip` (tabela ve patron hapı); kayıt modunda gönderilmez. */
  sahip: z.strictObject({ ad: Ad }).optional(),
});

export type SahneYerlesimGirdisi = z.infer<typeof SahneYerlesimGirdisiSemasi>;
export type SahneYerlesimSonucu = z.infer<typeof SahneYerlesimSonucuSemasi>;

/** Amblem PNG üst sınırı (bayt); büyük dosya okunmaz. */
export const SAHNE_AMBLEM_EN_BUYUK = 256 * 1024;
/**
 * `sahne.amblem`: paketli olmayan kurum amblemi `<ofis.yaml dizini>/amblemler/<anahtar>.png` dosyasından okunur.
 * Dosya yok, sembolik bağ, büyük ya da PNG değilse ve kayıt modunda `png: null`.
 */
export const SahneAmblemParamsSemasi = z.strictObject({ anahtar: AmblemAnahtariSemasi });
export const SahneAmblemSonucuSemasi = z.strictObject({
  png: z.base64().max(Math.ceil(SAHNE_AMBLEM_EN_BUYUK / 3) * 4).nullable(),
});
export type SahneAmblemParams = z.infer<typeof SahneAmblemParamsSemasi>;
export type SahneAmblemSonucu = z.infer<typeof SahneAmblemSonucuSemasi>;

/** Kayıt modunda sözlük dışı kimliğin nötr takma ad türü (host `OpakAdlar` ile aynı adlandırma). */
export type SahneKimlikTuru = 'kurum' | 'oda' | 'calisan' | 'proje';

/** Kayıt modu sunum araçları: çıkış hattı (host) sözlük ve opak ad deposundan kurar. */
export interface SahneSunumAraclari {
  /** Metnin tamamı sözlükte bir varlığa denk geliyorsa takma adı; kısmi eşleşme ya da eşleşme yoksa undefined. */
  readonly tamTakma: (metin: string) => string | undefined;
  /** Sözlük dışı kimliğin kararlı nötr takma adı (aynı gerçek kimlik → aynı takma ad). */
  readonly opak: (tur: SahneKimlikTuru, gercek: string) => string;
}

/**
 * Kayıt modu sunumu (yapı bilen): kimlik ve ad alanları sözlükte tam eşleşirse takma adını, yoksa nötr
 * opak takma adı alır (kısmi eşleşmede kalan serbest metin sızmasın); referanslar aynı eşlemeden geçer.
 * Alan adları ve enum değerleri korunur. Kayıt modunda kurulmamış gövde (`kayitModu !== true`: mod geçişi
 * sırasında normal modda hazırlanmış, kişisel kanat ve amblem taşıyabilir) ya da şemaya uymayan sonuç
 * fırlatır (çıkış fail-closed).
 */
export function sahneSunumu(sonuc: unknown, a: SahneSunumAraclari): SahneYerlesimSonucu {
  const s = SahneYerlesimSonucuSemasi.parse(sonuc);
  if (s.kayitModu !== true) throw new Error('Kayıt modunda kurulmamış sahne gövdesi');
  if (s.sahip !== undefined) throw new Error('Kayıt modunda sahip adı taşınamaz');
  const g = s.girdi;
  const kimlik = (tur: SahneKimlikTuru, gercek: string): string => a.tamTakma(gercek) ?? a.opak(tur, gercek);
  const ad = (metin: string, yedek: string): string => a.tamTakma(metin) ?? yedek;
  return SahneYerlesimSonucuSemasi.parse({
    ...s,
    girdi: {
      kurumlar: g.kurumlar.map((k) => {
        const id = kimlik('kurum', k.id);
        return { ...k, id, ad: ad(k.ad, id) };
      }),
      odalar: g.odalar.map((o) => {
        const id = kimlik('oda', o.id);
        return { ...o, id, ad: ad(o.ad, id), ...(o.kurum === undefined ? {} : { kurum: kimlik('kurum', o.kurum) }) };
      }),
      calisanlar: g.calisanlar.map((c) => ({ ...c, id: kimlik('calisan', c.id), oda: kimlik('oda', c.oda) })),
      // Proje adı serbest metindir: kayıt modunda hiç taşınmaz (etiket takma adı renderer'da kurulur).
      projeler: g.projeler.map((p) => ({
        id: kimlik('proje', p.id), kurum: kimlik('kurum', p.kurum), durum: p.durum,
        ...(p.oda === undefined ? {} : { oda: kimlik('oda', p.oda) }), ...(p.uzak === undefined ? {} : { uzak: p.uzak }),
      })),
      // Yalnız sayı: takma ad gerekmez.
      ...(g.suitOdaDolulugu === undefined ? {} : { suitOdaDolulugu: g.suitOdaDolulugu }),
    },
    calisiyor: s.calisiyor.map((c) => kimlik('calisan', c)),
  });
}

// M7 sahne olayları (plan §16 M7, §20.5). Yük kimlik/argv/PID taşımaz.
export const IntakeTeslimOlayYukuSemasi = z.strictObject({
  /** Kaynak: İş Kabul çalışanı. */
  calisanId: Id,
  /** Hedef: projenin sorumlusu. */
  hedefCalisanId: Id,
  projeId: Id,
});
export const ZiyaretciOlayYukuSemasi = z.strictObject({
  saglayici: z.enum(['claude', 'codex', 'agy']),
  projeId: Id.optional(),
});
export type IntakeTeslimOlayYuku = z.infer<typeof IntakeTeslimOlayYukuSemasi>;
export type ZiyaretciOlayYuku = z.infer<typeof ZiyaretciOlayYukuSemasi>;
