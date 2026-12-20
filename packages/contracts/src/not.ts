// Notlar ve yapılacaklar (MK2, v4 §27.5): kasa `personal_item`, `not.*` RPC'leri ve "Çalışana ata" kapısı.
// rpc.ts'i içe aktarmaz (döngü yok). Kişisel metin alanları sınıf etiketi taşır (§28.1).
import { z } from 'zod';

export const NOT_BASLIK_UZUNLUGU = 200;
export const NOT_GOVDE_UZUNLUGU = 4000;

const Kimlik = z.uuid();
const Gun = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Yalnız girdi şemalarında: taşan gün (2026-02-30) reddedilir. Liste şeması gevşek kalır, kasadaki eski satır listeyi düşürmez. */
const TakvimGunu = Gun.refine(g => { const t = new Date(`${g}T00:00:00Z`); return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(g); }, { message: 'Geçersiz takvim günü' });
const Saat = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const NotTuruSemasi = z.enum(['not', 'yapilacak']);
export const NotSinifiSemasi = z.enum(['ozel', 'saglik']);
export const NotDurumuSemasi = z.enum(['acik', 'tamam']);
/** `yerel`: kasadaki öğe; `harici`: Google Tasks / Anımsatıcılar salt-okuma önbelleği (takvim modülü). */
export const NotKaynagiSemasi = z.enum(['yerel', 'harici']);

const NotMetni = z.strictObject({ sinif: NotSinifiSemasi, deger: z.string().max(NOT_GOVDE_UZUNLUGU) });

export const NotListeParamsSemasi = z.strictObject({ durum: z.enum(['acik', 'tamam', 'hepsi']).optional() });
export const NotKaydetParamsSemasi = z.strictObject({
  id: Kimlik.optional(),
  /** Güncellemede zorunlu: eski revizyonla yazma `revizyon_degisti` ile reddedilir. */
  revizyon: z.int().positive().optional(),
  tur: NotTuruSemasi,
  sinif: NotSinifiSemasi,
  baslik: z.string().trim().min(1).max(NOT_BASLIK_UZUNLUGU),
  govde: z.string().max(NOT_GOVDE_UZUNLUGU).optional(),
  vade: TakvimGunu.nullable().optional(),
  /** Yalnız vadesi olan öğede; Mac bildirimi için. */
  vadeSaati: Saat.nullable().optional(),
  /** `saglik` → `ozel` yalnız bu açık işaretle (§27.5: sınıf yalnız kullanıcının açık eylemiyle düşer). */
  sinifiDusur: z.boolean().optional(),
}).refine(p => p.id === undefined || p.revizyon !== undefined, { message: 'Güncellemede revizyon gerekir', path: ['revizyon'] })
  .refine(p => p.vadeSaati == null || p.vade != null, { message: 'Saat için vade gerekir', path: ['vadeSaati'] });
export const NotIdParamsSemasi = z.strictObject({ id: Kimlik });
/** Silme: revizyon verilirse yalnız kullanıcının gördüğü sürüm silinir (değiştiyse `revizyon_degisti`). */
export const NotSilParamsSemasi = z.strictObject({ id: Kimlik, revizyon: z.int().positive().optional() });
/** Kopya ve tür dönüştürme sınıfı taşır; sınıf düşürme yolu yoktur. */
export const NotKopyalaParamsSemasi = z.strictObject({ id: Kimlik });
export const NotTamamlaParamsSemasi = z.strictObject({ id: Kimlik, revizyon: z.int().positive(), tamam: z.boolean() });
/** Yarına ertele: yalnız vade değişir; başlık/gövde/saat istemciden geçmez (saat kasadaki şifreli veride kalır). */
export const NotErteleParamsSemasi = z.strictObject({
  id: Kimlik,
  revizyon: z.int().positive(),
  vade: TakvimGunu,
});
/** Açık eylem 1/2: hedef proje + alıcı + gönderilecek birebir metin gösterilir; hash onaya bağlanır. */
export const NotAtaOnizleParamsSemasi = z.strictObject({
  id: Kimlik,
  calisanId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(200),
  projeId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(200).optional(),
});
// Hash base64url (43): 64 hex dize redact() tarafından host.token sayılıp maskelenir.
/** Açık eylem 2/2: önizlemenin hash'i değişmişse (öğe ya da hedef) reddedilir; aynı onay tek görev üretir. */
export const NotAtaParamsSemasi = NotAtaOnizleParamsSemasi.extend({ onizlemeHash: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

export const NotOgesiSemasi = z.strictObject({
  id: z.string().min(1).max(200),
  kaynak: NotKaynagiSemasi,
  rozet: z.enum(['google', 'google_yedek', 'mac']).optional(),
  tur: NotTuruSemasi,
  /** Öğenin sınıfı (düz); metin alanları aynı sınıfı kendi etiketinde taşır. */
  sinif: NotSinifiSemasi,
  durum: NotDurumuSemasi,
  revizyon: z.int().positive().nullable(),
  vade: Gun.nullable(),
  vadeSaati: Saat.nullable(),
  /** Görev kimliği opaktır; yalnız "atandı" bilgisi. */
  atandi: z.boolean(),
  atanabilir: z.boolean(),
  baslik: NotMetni,
  govde: NotMetni,
});
export const NotListeSonucuSemasi = z.strictObject({ ogeler: z.array(NotOgesiSemasi) });
export const NotYazimSonucuSemasi = z.strictObject({ id: Kimlik, revizyon: z.int().positive(), sinif: NotSinifiSemasi });
export const NotSilSonucuSemasi = z.strictObject({ id: Kimlik, silindi: z.boolean() });
export const NotAtaOnizlemeSemasi = z.strictObject({
  id: Kimlik,
  calisanId: z.string(),
  projeId: z.string().nullable(),
  /** Göreve giden birebir metin. */
  metin: NotMetni,
  onizlemeHash: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  /** Kart: "Onaylanan metin artık görev verisidir ve görev kayıtlarına girer." */
  uyari: z.string(),
});
export const NotAtaSonucuSemasi = z.strictObject({
  id: Kimlik,
  gorevId: z.string().min(1),
  /** true: bu onay daha önce iletilmişti, yeni görev açılmadı. */
  tekrar: z.boolean(),
});

export const NOT_ATAMA_UYARISI =
  'Onaylanan metin artık görev verisidir: görev, koşu ve rapor kayıtlarına girer; sağlayıcının sunucusuna gider. ' +
  'Telegram bildirimi başlıksız "Kişisel görev bitti" olur; kayıt modunda görev satırı gizlenir.';

export type NotTuru = z.infer<typeof NotTuruSemasi>;
export type NotSinifi = z.infer<typeof NotSinifiSemasi>;
export type NotOgesi = z.infer<typeof NotOgesiSemasi>;
export type NotKaydetParams = z.infer<typeof NotKaydetParamsSemasi>;
export type NotListeSonucu = z.infer<typeof NotListeSonucuSemasi>;
export type NotAtaOnizleme = z.infer<typeof NotAtaOnizlemeSemasi>;
export type NotAtaSonucu = z.infer<typeof NotAtaSonucuSemasi>;
