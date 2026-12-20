// Telefondan (`/çalıştır`) gelen ama masaüstü onayı gereken çalıştırma istekleri (plan §21.4, M13).
// Host istekleri bellekte süreli tutar; masaüstü kartı listeler ve onaylar ya da reddeder.
import { z } from 'zod';
import type { SahneSunumAraclari } from './sahne.js';

const Kimlik = z.string().min(1).max(160);
const Zaman = z.int().nonnegative();

/** Kartın açılma nedeni (uzaktan yolun neden yürümediği). */
export const UzaktanIstekNedeniSemasi = z.enum([
  'dis_eylem', 'kurulum_gerekli', 'yerelde_degil', 'onkosul', 'onay_gerekli', 'plan_degisti',
]);

export const UzaktanIstekSemasi = z.strictObject({
  istekId: z.uuid(),
  projeId: Kimlik,
  profilId: Kimlik,
  neden: UzaktanIstekNedeniSemasi,
  ts: Zaman,
  /** Bu andan sonra istek düşer (onaylanamaz). */
  sonGecerlilik: Zaman,
  /** Komutun beyaz listeye uymama nedeni (en çok 300 karakter); uyuyorsa ya da kayıt modunda null. */
  guvenlikNedeni: z.string().max(300).nullable(),
  /**
   * Onaylanınca birebir yürüyecek sabit plan; kayıt modunda ya da planı olmayan istekte null.
   * `betikler`: komutun çağırdığı package.json betikleri ve pre/post kancaları (masaüstü onayı beyaz listenin yerine geçer).
   * `eksik`: betikler sınır (sayı, uzunluk, derinlik) yüzünden tam gösterilemedi; istek onaylanamaz.
   */
  plan: z.strictObject({
    cwd: z.string().max(500),
    komut: z.string().max(2000),
    betikler: z.array(z.strictObject({ ad: z.string().min(1).max(200), govde: z.string().max(2000) })).max(10),
    eksik: z.boolean(),
  }).nullable(),
  /** Sabit plan var ve betikleri tam gösteriliyor: masaüstünden onaylanabilir (yoksa yalnız reddedilir). */
  onaylanabilir: z.boolean(),
});

export const UzaktanIstekListeParamsSemasi = z.strictObject({});
export const UzaktanIstekListeSonucuSemasi = z.strictObject({
  istekler: z.array(UzaktanIstekSemasi).max(50),
});

export const UzaktanIstekKararParamsSemasi = z.strictObject({
  istekId: z.uuid(),
  karar: z.enum(['onayla', 'reddet']),
});

/** `kurulum_gerekli` / `yerelde_degil`: istek açık kalır; giderilince yeniden onaylanabilir. */
export const UzaktanIstekKararSonucuSemasi = z.strictObject({
  istekId: z.uuid(),
  durum: z.enum(['baslatildi', 'reddedildi', 'zaten_calisiyor', 'kurulum_gerekli', 'yerelde_degil']),
  procId: z.uuid().nullable(),
});

/**
 * Kayıt modu sunumu (yapı bilen): proje kimliği sahne ile aynı takma adı alır, profil kimliği sözlükte
 * tam eşleşmezse gizlenir, plan (komut/klasör/betik gövdeleri) ve güvenlik nedeni hiç çıkmaz.
 * Alan adları ve enum değerleri korunur. Nesne alan alan kurulur: yeni alan sunuma bilerek eklenmeden çıkmaz.
 */
export function uzaktanIstekListeSunumu(sonuc: unknown, a: SahneSunumAraclari): UzaktanIstekListeSonucu {
  const s = UzaktanIstekListeSonucuSemasi.parse(sonuc);
  return UzaktanIstekListeSonucuSemasi.parse({
    istekler: s.istekler.map((i): UzaktanIstek => ({
      istekId: i.istekId,
      projeId: a.tamTakma(i.projeId) ?? a.opak('proje', i.projeId),
      profilId: a.tamTakma(i.profilId) ?? 'gizli',
      neden: i.neden,
      ts: i.ts,
      sonGecerlilik: i.sonGecerlilik,
      guvenlikNedeni: null,
      plan: null,
      onaylanabilir: i.onaylanabilir,
    })),
  });
}

export type UzaktanIstekNedeni = z.infer<typeof UzaktanIstekNedeniSemasi>;
export type UzaktanIstek = z.infer<typeof UzaktanIstekSemasi>;
export type UzaktanIstekListeSonucu = z.infer<typeof UzaktanIstekListeSonucuSemasi>;
export type UzaktanIstekKararParams = z.infer<typeof UzaktanIstekKararParamsSemasi>;
export type UzaktanIstekKararSonucu = z.infer<typeof UzaktanIstekKararSonucuSemasi>;
