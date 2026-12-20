// İş ilanı takibi: `kisisel.ilan` ayarı, `ilan.*` RPC'leri ve `ilan.guncellendi` olayı.
// rpc.ts / olaylar.ts'i içe aktarmaz (döngü yok). İlan metinleri `ozel` sınıflı alan taşır.
import { z } from 'zod';

export const ILAN_METOTLARI = ['ilan.durum', 'ilan.liste', 'ilan.baslat', 'ilan.ertele', 'ilan.isaretle'] as const;
export type IlanMetodu = (typeof ILAN_METOTLARI)[number];

export const ILAN_HATA_KODLARI = {
  kapali: 'ilan_kapali',
  chromeYok: 'chrome_yok',
  chromeMesgul: 'chrome_mesgul',
  taramaSuruyor: 'tarama_suruyor',
} as const;

const Kimlik = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(200);
const SirketKimligi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/);
const Uuid = z.uuid();
const Zaman = z.int().nonnegative();
const Adet = z.int().nonnegative();
const Terim = z.string().trim().min(1).max(100);

export const IlanKonuSemasi = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
// 4 Ara 2026, kullanıcı: LinkedIn serbest; hazır kaynak olarak da seçilebilir.
export const IlanHazirKaynakSemasi = z.enum(['kariyer_net', 'kariyer_kapisi', 'iskur', 'linkedin']);
export const IlanKaynagiSemasi = z.enum([...IlanHazirKaynakSemasi.options, 'sirket']);
export const IlanKayitDurumuSemasi = z.enum(['yeni', 'uygun', 'basvuruldu', 'belirsiz', 'vazgecildi', 'engel', 'elendi']);
/** Kullanıcının elle işaretleyebildiği durumlar (Başvuruldu / Vazgeç / Ele). */
export const IlanIsaretiSemasi = z.enum(['basvuruldu', 'vazgecildi', 'elendi']);
/** sha256 base64url (43): 64 hex dize redact() tarafından host.token sayılıp maskelenir. */
export const IlanAnahtariSemasi = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Şirket kariyer adresi için ret nedeni; null: geçerli. */
export function ilanSirketAdresiHatasi(adres: string): string | null {
  let u: URL;
  try {
    u = new URL(adres);
  } catch {
    return 'Geçersiz adres';
  }
  if (u.protocol !== 'https:') return 'Şirket adresi https olmalıdır';
  if (u.username !== '' || u.password !== '') return 'Şirket adresi kimlik bilgisi içeremez';
  return null;
}

const SirketSemasi = z.strictObject({
  id: SirketKimligi,
  ad: z.string().trim().min(1).max(120),
  adres: z.string().max(2048),
});

/** Varsayılanlar şemada değil, host'ta (`ilanAyariCoz`) uygulanır. */
export const IlanAyariSemasi = z.strictObject({
  etkin: z.boolean(),
  /** Chrome'u eşli Claude hesabı; verilmezse `chromeCihazi`'li ilk Claude hesabı. */
  hesap: Kimlik.optional(),
  konu: IlanKonuSemasi.optional(),
  aralikGun: z.int().min(1).max(30).optional(),
  kaynaklar: z.array(IlanHazirKaynakSemasi).max(IlanHazirKaynakSemasi.options.length).optional(),
  sirketler: z.array(SirketSemasi).max(40).optional(),
  arama: z.strictObject({
    anahtarKelimeler: z.array(Terim).min(1).max(20),
    konumlar: z.array(Terim).max(10).optional(),
  }).optional(),
  olcutler: z.array(z.string().trim().min(1).max(200)).max(40).optional(),
  esikPuan: z.int().min(0).max(100).optional(),
  enCokBasvuru: z.int().min(0).max(100).optional(),
}).superRefine((a, ctx) => {
  const kaynaklar = new Set<string>();
  for (const [i, k] of (a.kaynaklar ?? []).entries()) {
    if (kaynaklar.has(k)) ctx.addIssue({ code: 'custom', path: ['kaynaklar', i], message: `Yinelenen kaynak: "${k}"` });
    kaynaklar.add(k);
  }
  const idler = new Set<string>();
  for (const [i, s] of (a.sirketler ?? []).entries()) {
    if (idler.has(s.id)) ctx.addIssue({ code: 'custom', path: ['sirketler', i, 'id'], message: `Yinelenen şirket kimliği: "${s.id}"` });
    idler.add(s.id);
    const hata = ilanSirketAdresiHatasi(s.adres);
    if (hata !== null) ctx.addIssue({ code: 'custom', path: ['sirketler', i, 'adres'], message: hata });
  }
  if (a.etkin && a.arama === undefined) {
    ctx.addIssue({ code: 'custom', path: ['arama', 'anahtarKelimeler'], message: 'Etkin ilan takibi anahtar kelime ister' });
  }
});

const Bos = z.strictObject({});
export const ILAN_LISTE_SINIRLARI = { satir: 200, baslik: 180, sirket: 100, konum: 100, olcut: 80, olcutAdedi: 10 } as const;
export const ILAN_URL_AZAMI = 2048;
const OzelMetin = (azami: number) => z.strictObject({ sinif: z.literal('ozel'), deger: z.string().max(azami) });
const OzelListe = z.strictObject({
  sinif: z.literal('ozel'), deger: z.array(z.string().max(ILAN_LISTE_SINIRLARI.olcut)).max(ILAN_LISTE_SINIRLARI.olcutAdedi),
});

/** Süren tarama; `ilan.baslat` sonucu da bu biçimdedir. */
export const IlanSurenSemasi = z.strictObject({
  taramaId: Uuid,
  termId: Uuid,
  sessionId: Uuid,
  hesapId: Kimlik,
  konu: IlanKonuSemasi,
});
export const IlanSayilariSemasi = z.strictObject({ yeni: Adet, uygun: Adet, basvuruldu: Adet });
export const IlanDurumSonucuSemasi = z.strictObject({
  etkin: z.boolean(),
  hazir: z.strictObject({ hesap: z.boolean(), chrome: z.boolean(), cv: z.boolean() }),
  vadesiGeldi: z.boolean(),
  sonTarama: Zaman.nullable(),
  sonraki: Zaman.nullable(),
  suren: IlanSurenSemasi.nullable(),
  sayilar: IlanSayilariSemasi,
});

export const IlanListeParamsSemasi = z.strictObject({ durum: IlanKayitDurumuSemasi.optional() });
export const IlanSatiriSemasi = z.strictObject({
  anahtar: IlanAnahtariSemasi,
  kaynak: IlanKaynagiSemasi,
  puan: z.int().min(0).max(100),
  durum: IlanKayitDurumuSemasi,
  ilkGorulme: Zaman,
  sonGorulme: Zaman,
  basvuruAt: Zaman.nullable(),
  baslik: OzelMetin(ILAN_LISTE_SINIRLARI.baslik),
  sirket: OzelMetin(ILAN_LISTE_SINIRLARI.sirket).nullable(),
  konum: OzelMetin(ILAN_LISTE_SINIRLARI.konum).nullable(),
  url: OzelMetin(ILAN_URL_AZAMI),
  eslesen: OzelListe,
  eksik: OzelListe,
});
export const IlanListeSonucuSemasi = z.strictObject({
  ilanlar: z.array(IlanSatiriSemasi).max(ILAN_LISTE_SINIRLARI.satir), devami: z.boolean(),
});

export function ilanKayitModundaReddet(): never {
  throw new Error('İlan sonucu kayıt modunda kapalı');
}

export const IlanErteleParamsSemasi = z.strictObject({ kip: z.enum(['sonra', 'atla']) });
export const IlanErteleSonucuSemasi = z.strictObject({ vadesiGeldi: z.boolean(), sonraki: Zaman.nullable() });
export const IlanIsaretleParamsSemasi = z.strictObject({ anahtar: IlanAnahtariSemasi, durum: IlanIsaretiSemasi });
export const IlanIsaretleSonucuSemasi = z.strictObject({ anahtar: IlanAnahtariSemasi, durum: IlanKayitDurumuSemasi });

/** `ilan.guncellendi` olay yükü: yalnız sayılar ve vade; başlık, şirket ve adres taşımaz. */
export const IlanGuncellendiOlaySemasi = z.strictObject({
  type: z.literal('ilan.guncellendi'),
  ts: z.number(),
  yeniSayisi: Adet,
  uygunSayisi: Adet,
  basvuruSayisi: Adet,
  vadesiGeldi: z.boolean(),
});

export const ILAN_SEMALARI = {
  'ilan.durum': { params: Bos, sonuc: IlanDurumSonucuSemasi },
  'ilan.liste': { params: IlanListeParamsSemasi, sonuc: IlanListeSonucuSemasi },
  'ilan.baslat': { params: Bos, sonuc: IlanSurenSemasi },
  'ilan.ertele': { params: IlanErteleParamsSemasi, sonuc: IlanErteleSonucuSemasi },
  'ilan.isaretle': { params: IlanIsaretleParamsSemasi, sonuc: IlanIsaretleSonucuSemasi },
} as const satisfies Record<IlanMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type IlanAyari = z.infer<typeof IlanAyariSemasi>;
export type IlanHazirKaynak = z.infer<typeof IlanHazirKaynakSemasi>;
export type IlanKaynagiSozlesme = z.infer<typeof IlanKaynagiSemasi>;
export type IlanKayitDurumu = z.infer<typeof IlanKayitDurumuSemasi>;
export type IlanIsareti = z.infer<typeof IlanIsaretiSemasi>;
export type IlanSuren = z.infer<typeof IlanSurenSemasi>;
export type IlanSayilari = z.infer<typeof IlanSayilariSemasi>;
export type IlanDurumSonucu = z.infer<typeof IlanDurumSonucuSemasi>;
export type IlanListeParams = z.infer<typeof IlanListeParamsSemasi>;
export type IlanSatiri = z.infer<typeof IlanSatiriSemasi>;
export type IlanListeSonucu = z.infer<typeof IlanListeSonucuSemasi>;
export type IlanErteleParams = z.infer<typeof IlanErteleParamsSemasi>;
export type IlanErteleSonucu = z.infer<typeof IlanErteleSonucuSemasi>;
export type IlanIsaretleParams = z.infer<typeof IlanIsaretleParamsSemasi>;
export type IlanIsaretleSonucu = z.infer<typeof IlanIsaretleSonucuSemasi>;
export type IlanGuncellendiOlay = z.infer<typeof IlanGuncellendiOlaySemasi>;
