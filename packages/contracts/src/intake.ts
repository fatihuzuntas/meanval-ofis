// İş Kabul taslağı (plan §20.2): her alan {deger, kaynak, durum}. Para kuruş tamsayı, tarih YYYY-MM-DD.
// Negatif tutarı şema değil host doğrulaması (intake/dogrulama.ts) yakalar; böylece kullanıcıya soru olur.
import { z } from 'zod';

export const IntakeKaynakSemasi = z.enum(['kullanici', 'cikarim']);
export type IntakeKaynak = z.infer<typeof IntakeKaynakSemasi>;

export const IntakeAlanDurumuSemasi = z.enum(['bilinmiyor', 'sonra', 'uygulanmaz', 'dolu']);
export type IntakeAlanDurumu = z.infer<typeof IntakeAlanDurumuSemasi>;

export const IntakeTarihSemasi = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((t) => {
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(t);
}, 'Geçersiz takvim tarihi');

export const IntakeKurusSemasi = z.int().safe();
export const IntakeParaBirimiSemasi = z.string().regex(/^[A-Z]{3}$/);

const Metin = z.string().trim().min(1).max(2000);
const KisaMetin = z.string().trim().min(1).max(300);
const MetinListesi = z.array(Metin).max(50);

// Alan değer şemaları; model yaması ve form yanıtı bu şemalarla doğrulanır.
export const IntakeAlanDegerSemalari = {
  customerId: KisaMetin,
  musteriAd: KisaMetin,
  firma: KisaMetin,
  mevcutMusteri: z.boolean(),
  kurum: z.strictObject({ secim: z.enum(['meanval', 'diger']), kurumId: KisaMetin.optional() }),
  iletisimKisi: KisaMetin,
  email: z.email().max(320),
  telefon: z.string().trim().regex(/^\+?[\d\s().-]{5,32}$/),
  iletisimTercihi: KisaMetin,
  baslik: KisaMetin,
  aciklama: Metin,
  sayfalar: MetinListesi,
  ornekler: MetinListesi,
  kapsamDisi: MetinListesi,
  fiyat: z.strictObject({
    tutarKurus: IntakeKurusSemasi, paraBirimi: IntakeParaBirimiSemasi, aciklama: KisaMetin.optional(),
  }),
  odemePlani: z.array(z.strictObject({
    key: KisaMetin, tutarKurus: IntakeKurusSemasi, paraBirimi: IntakeParaBirimiSemasi,
    vade: IntakeTarihSemasi.nullable(), aciklama: KisaMetin.nullable(),
  })).max(60),
  hizmetFiyataDahil: z.boolean(),
  baslangic: IntakeTarihSemasi,
  bitis: IntakeTarihSemasi,
  yenilenenHizmetler: z.array(z.strictObject({
    key: KisaMetin, type: z.enum(['domain', 'hosting', 'bakim', 'diger']), label: KisaMetin,
    provider: KisaMetin.nullable(), periodStart: IntakeTarihSemasi.nullable(), periodEnd: IntakeTarihSemasi.nullable(),
    tutarKurus: IntakeKurusSemasi.nullable(), paraBirimi: IntakeParaBirimiSemasi.nullable(),
  })).max(30),
  domain: z.strictObject({
    alanAdi: KisaMetin, registrar: KisaMetin.nullable(), sahibi: KisaMetin.nullable(),
    bitis: IntakeTarihSemasi.nullable(),
  }),
  coolifyHedefi: z.strictObject({
    panelId: KisaMetin.nullable(), applicationUuid: KisaMetin.nullable(), hedefNotu: Metin.nullable(),
  }),
  gecerlilik: z.strictObject({
    gun: z.int().positive().max(3650).nullable(), tarih: IntakeTarihSemasi.nullable(),
  }),
  proje: z.strictObject({
    projeAdi: KisaMetin, yerelKlasor: KisaMetin.nullable(), repo: KisaMetin.nullable(),
    durum: z.enum(['gecici', 'aktif']),
  }),
  musteridenBeklenenler: z.array(z.strictObject({
    soru: Metin, yanit: Metin.nullable(), tarih: IntakeTarihSemasi.nullable(), sorumlu: KisaMetin.nullable(),
  })).max(50),
} as const;

export type IntakeAlanAdi = keyof typeof IntakeAlanDegerSemalari;
export const INTAKE_ALAN_ADLARI = Object.keys(IntakeAlanDegerSemalari) as readonly IntakeAlanAdi[];
export const IntakeAlanAdiSemasi = z.enum(INTAKE_ALAN_ADLARI as [IntakeAlanAdi, ...IntakeAlanAdi[]]);

function alanSemasi(deger: z.ZodType) {
  return z.strictObject({
    deger: deger.nullable(), kaynak: IntakeKaynakSemasi, durum: IntakeAlanDurumuSemasi,
  }).refine(
    (a: { deger: unknown; durum: string }) => (a.durum === 'dolu') === (a.deger !== null),
    'durum "dolu" ise değer dolu, değilse null olmalı',
  );
}

/**
 * Yanıt görünümü alanı: kayıt modunda değeri gizlenen dolu alan `{deger: null, durum: 'dolu', gizli: true}` taşır
 * (canlı tur 3: "— Bilinmiyor" ve yanlış eksik uyarısı). Yalnız yanıt şemalarında; saklanan taslak `alanSemasi`.
 */
function gorunumAlanSemasi(deger: z.ZodType) {
  return z.strictObject({
    deger: deger.nullable(), kaynak: IntakeKaynakSemasi, durum: IntakeAlanDurumuSemasi, gizli: z.literal(true).optional(),
  }).refine(
    (a: { deger: unknown; durum: string; gizli?: true | undefined }) => (a.gizli === true
      ? a.durum === 'dolu' && a.deger === null
      : (a.durum === 'dolu') === (a.deger !== null)),
    'durum "dolu" ise değer dolu (gizli değilse), değilse null olmalı',
  );
}

type TaslakAlani<K extends IntakeAlanAdi> = z.ZodType<{
  deger: z.infer<(typeof IntakeAlanDegerSemalari)[K]> | null;
  kaynak: IntakeKaynak;
  durum: IntakeAlanDurumu;
}>;
const taslakSekli = Object.fromEntries(
  INTAKE_ALAN_ADLARI.map((ad) => [ad, alanSemasi(IntakeAlanDegerSemalari[ad])]),
) as unknown as { [K in IntakeAlanAdi]: TaslakAlani<K> };

export const IntakeTaslagiSemasi = z.strictObject(taslakSekli);
export type IntakeTaslagi = z.infer<typeof IntakeTaslagiSemasi>;
export type IntakeAlani<K extends IntakeAlanAdi> = IntakeTaslagi[K];

type GorunumAlani<K extends IntakeAlanAdi> = z.ZodType<{
  deger: z.infer<(typeof IntakeAlanDegerSemalari)[K]> | null;
  kaynak: IntakeKaynak;
  durum: IntakeAlanDurumu;
  gizli?: true;
}>;
const gorunumSekli = Object.fromEntries(
  INTAKE_ALAN_ADLARI.map((ad) => [ad, gorunumAlanSemasi(IntakeAlanDegerSemalari[ad])]),
) as unknown as { [K in IntakeAlanAdi]: GorunumAlani<K> };

/** Yanıtlardaki taslak (`intake.baslat/yanitla/onizle`): kayıt modunda gizli dolu alan işaretli. */
export const IntakeTaslakGorunumuSemasi = z.strictObject(gorunumSekli);
export type IntakeTaslakGorunumu = z.infer<typeof IntakeTaslakGorunumuSemasi>;

// --- RPC (intake.baslat / intake.yanitla / intake.onizle; intake.kaydet M1'de) ---

const OturumId = z.string().min(1).max(100);
const Mesaj = z.string().trim().min(1).max(8000);

export const IntakeBaslatParamsSemasi = z.strictObject({ mesaj: Mesaj.optional() });
export const IntakeYanitlaParamsSemasi = z.strictObject({
  oturumId: OturumId,
  mesaj: Mesaj.optional(),
  // Form yolu (0 token): alan adı → ham değer; şemayla doğrulanır, kaynak 'kullanici'.
  alanlar: z.record(z.string(), z.json()).optional(),
  isaretler: z.record(z.string(), z.enum(['sonra', 'uygulanmaz'])).optional(),
}).refine((p) => p.mesaj !== undefined || p.alanlar !== undefined || p.isaretler !== undefined, 'Boş yanıt');
export const IntakeOnizleParamsSemasi = z.strictObject({ oturumId: OturumId });
export const IntakeKaydetParamsSemasi = z.strictObject({ oturumId: OturumId, hash: z.string().min(1) });

export const IntakeSorunSemasi = z.strictObject({
  alan: z.string(), kod: z.string(), mesaj: z.string(), soru: z.string().optional(),
  siddet: z.enum(['hata', 'soru', 'uyari']),
});
export type IntakeSorun = z.infer<typeof IntakeSorunSemasi>;

export const IntakeSoruSemasi = z.strictObject({ alan: z.string(), soru: z.string() });
export type IntakeSoru = z.infer<typeof IntakeSoruSemasi>;

export const IntakeDurumuSemasi = z.strictObject({
  oturumId: z.string(),
  mod: z.enum(['model', 'form']),
  modNedeni: z.string().optional(),
  taslak: IntakeTaslakGorunumuSemasi,
  ozet: z.string(),
  sorular: z.array(IntakeSoruSemasi).max(3),
  sorunlar: z.array(IntakeSorunSemasi),
  reddedilenler: z.array(z.strictObject({ alan: z.string(), neden: z.string() })),
  tarihCevirileri: z.array(z.strictObject({ alan: z.string(), metin: z.string(), tarih: IntakeTarihSemasi })),
});
export type IntakeDurumu = z.infer<typeof IntakeDurumuSemasi>;

export const IntakeOnizlemeSemasi = z.strictObject({
  oturumId: z.string(),
  taslak: IntakeTaslakGorunumuSemasi,
  sorunlar: z.array(IntakeSorunSemasi),
  eksikler: z.array(z.string()),
  // İletişim veya fiyat yoksa iş kaydı saklanabilir ama "iş kabul tamamlandı" değildir (§20.2).
  kabulTamam: z.boolean(),
  hash: z.string(),
  satirlar: z.array(z.string()),
  /** Yarım taslağa dönüşte sıradaki eksik sorular (form bunlarla açılır). */
  sorular: z.array(IntakeSoruSemasi).max(3).optional(),
});
export type IntakeOnizleme = z.infer<typeof IntakeOnizlemeSemasi>;

// --- Kullanıcıya görünen metinler (host önizleme satırları ve renderer aynı etiketleri kullanır) ---

export const INTAKE_ALAN_ETIKETLERI: Readonly<Record<IntakeAlanAdi, string>> = {
  customerId: 'Müşteri kimliği', musteriAd: 'Müşteri adı', firma: 'Firma', mevcutMusteri: 'Mevcut müşteri mi',
  kurum: 'Kurum', iletisimKisi: 'İletişim kişisi', email: 'E-posta', telefon: 'Telefon',
  iletisimTercihi: 'İletişim tercihi', baslik: 'İş başlığı', aciklama: 'Açıklama', sayfalar: 'Sayfalar',
  ornekler: 'Örnekler', kapsamDisi: 'Kapsam dışı', fiyat: 'Fiyat', odemePlani: 'Ödeme planı',
  hizmetFiyataDahil: 'Hizmet fiyata dahil', baslangic: 'Başlangıç', bitis: 'Teslim', yenilenenHizmetler: 'Yenilenen hizmetler',
  domain: 'Alan adı', coolifyHedefi: 'Coolify hedefi', gecerlilik: 'Teklif geçerliliği', proje: 'Proje',
  musteridenBeklenenler: 'Müşteriden beklenenler',
};

export const INTAKE_DURUM_ETIKETLERI: Readonly<Record<IntakeAlanDurumu, string>> = {
  dolu: 'Dolu', sonra: 'Sonra', uygulanmaz: 'Uygulanmaz', bilinmiyor: 'Bilinmiyor',
};
export const INTAKE_KAYNAK_ETIKETLERI: Readonly<Record<IntakeKaynak, string>> = {
  kullanici: 'siz yazdınız', cikarim: 'çıkarım',
};

export const INTAKE_SORU_METINLERI: Readonly<Record<IntakeAlanAdi, string>> = {
  customerId: 'Bu müşteri sistemde kayıtlı mı? Kayıtlıysa müşteri kimliği nedir?',
  musteriAd: 'Müşterinin veya kişinin adı nedir?',
  firma: 'Firma adı nedir?',
  mevcutMusteri: 'Bu mevcut bir müşteri mi?',
  kurum: 'Bu iş hangi kuruma ait? Meanval mı, başka bir kurum mu?',
  iletisimKisi: 'İletişim kurulacak kişi kim?',
  email: 'Müşterinin e-posta adresi nedir?',
  telefon: 'Müşterinin telefon numarası nedir?',
  iletisimTercihi: 'Müşteri hangi yolla iletişim kurulmasını tercih ediyor?',
  baslik: 'İşin başlığı ne olsun?',
  aciklama: 'İşi kısaca anlatır mısın?',
  sayfalar: 'Hangi sayfalar/bölümler olacak?',
  ornekler: 'Örnek göstermek istediğin siteler var mı?',
  kapsamDisi: 'Kapsam dışında kalanlar neler?',
  fiyat: 'Fiyat ve para birimi nedir?',
  odemePlani: 'Ödeme peşin mi, taksitli mi? Taksit tutarları ve vadeleri nedir?',
  hizmetFiyataDahil: 'Domain/hosting/bakım tutarı proje fiyatına dahil mi, ayrı mı?',
  baslangic: 'İşe ne zaman başlanacak?',
  bitis: 'Teslim tarihi nedir?',
  yenilenenHizmetler: 'Yenilenen hizmet (domain, hosting, bakım) var mı?',
  domain: 'Alan adı, registrar ve bitiş tarihi nedir?',
  coolifyHedefi: 'Yayın hangi Coolify paneli/uygulaması üzerinde olacak?',
  gecerlilik: 'Teklif kaç gün geçerli olsun?',
  proje: 'Proje adı, yerel klasör ve repo ne olsun?',
  musteridenBeklenenler: 'Müşteriden beklenen içerik veya bilgiler neler?',
};

/** Kayıt modu soruları: kurum adı geçmez ("varsayılan kurum"). */
export const INTAKE_KAYIT_SORU_METINLERI: Readonly<Record<IntakeAlanAdi, string>> = {
  ...INTAKE_SORU_METINLERI,
  kurum: 'Bu iş hangi kuruma ait? Varsayılan kurum mu, başka bir kurum mu?',
};

/** Kayıt modunda adı gösterilebilen alanların takma ön ekleri (`Müşteri 1`, `Firma 1`, `Kişi 1`). */
export const INTAKE_TAKMA_ONEKLERI = { musteriAd: 'Müşteri', firma: 'Firma', iletisimKisi: 'Kişi' } as const;
type TakmaAlani = keyof typeof INTAKE_TAKMA_ONEKLERI;
const TAKMA_ALANLARI = Object.keys(INTAKE_TAKMA_ONEKLERI) as TakmaAlani[];

/** Önizleme satırı: `Etiket: değer (kaynak)` ya da `Etiket: Durum`. */
export function intakeSatiri(ad: IntakeAlanAdi, alan: { kaynak: IntakeKaynak; durum: IntakeAlanDurumu }, deger: string): string {
  const etiket = INTAKE_ALAN_ETIKETLERI[ad];
  if (alan.durum !== 'dolu') return `${etiket}: ${INTAKE_DURUM_ETIKETLERI[alan.durum]}`;
  return `${etiket}: ${deger} (${INTAKE_KAYNAK_ETIKETLERI[alan.kaynak]})`;
}

/** Kayıt modunda değeri gizlenen dolu alanın satırı. */
export function intakeGizliSatiri(ad: IntakeAlanAdi): string {
  return `${INTAKE_ALAN_ETIKETLERI[ad]}: Gizli`;
}

// --- Kayıt modu yapı bilen sunum (finansSunumu deseni) ---
// Gövde host'un kayıt görünümüdür: değerler null, yalnız takma adlar ve sabit metinler. Genel sunum() alan adı
// ve enum değerlerine de takma ad uygulayabildiği için kullanılmaz; kurulmamış gövde fırlatır (fail-closed).

function takmaMi(ad: TakmaAlani, deger: unknown): boolean {
  return typeof deger === 'string' && new RegExp(`^${INTAKE_TAKMA_ONEKLERI[ad]} \\d+$`).test(deger);
}

function kayitTaslagiMi(t: IntakeTaslakGorunumu): boolean {
  return INTAKE_ALAN_ADLARI.every((ad) => {
    const a = t[ad];
    if (a.gizli === true) return a.deger === null && a.durum === 'dolu';
    if ((TAKMA_ALANLARI as readonly string[]).includes(ad) && a.durum === 'dolu') return takmaMi(ad as TakmaAlani, a.deger);
    return a.deger === null && a.durum !== 'dolu';
  });
}

function alanAdiMi(ham: string): ham is IntakeAlanAdi {
  return IntakeAlanAdiSemasi.safeParse(ham).success;
}

function sorunlarSabit(sorunlar: readonly IntakeSorun[]): boolean {
  return sorunlar.every((s) => alanAdiMi(s.alan) && /^[a-z_]{1,60}$/.test(s.kod)
    && s.mesaj === INTAKE_KAYIT_SORU_METINLERI[s.alan] && (s.soru === undefined || s.soru === s.mesaj));
}

function sorularSabit(sorular: readonly IntakeSoru[]): boolean {
  return sorular.every((s) => alanAdiMi(s.alan) && s.soru === INTAKE_KAYIT_SORU_METINLERI[s.alan]);
}

function kurulmamis(): never {
  throw new Error('Kayıt modunda kurulmamış intake gövdesi');
}

/** `intake.baslat` / `intake.yanitla` kayıt modu sunumu. */
export function intakeDurumSunumu(sonuc: unknown): IntakeDurumu {
  const d = IntakeDurumuSemasi.parse(sonuc);
  const ozetSabit = d.ozet === '' || d.ozet.split(', ').every((p) => TAKMA_ALANLARI.some((ad) => takmaMi(ad, p)));
  if (!kayitTaslagiMi(d.taslak) || !sorunlarSabit(d.sorunlar) || !sorularSabit(d.sorular) || !ozetSabit
    || d.reddedilenler.length > 0 || d.tarihCevirileri.length > 0
    || (d.modNedeni !== undefined && !/^[a-z_]{1,40}$/.test(d.modNedeni))) kurulmamis();
  return d;
}

/** `intake.onizle` kayıt modu sunumu: satırlar taslaktan beklenen kayıt satırlarıyla birebir denetlenir. */
export function intakeOnizlemeSunumu(sonuc: unknown): IntakeOnizleme {
  const o = IntakeOnizlemeSemasi.parse(sonuc);
  const satirlarSabit = o.satirlar.length === INTAKE_ALAN_ADLARI.length && INTAKE_ALAN_ADLARI.every((ad, i) => {
    const a = o.taslak[ad];
    const beklenen = a.gizli === true ? [intakeGizliSatiri(ad)]
      : [intakeSatiri(ad, a, typeof a.deger === 'string' ? a.deger : ''), intakeGizliSatiri(ad)];
    return beklenen.includes(o.satirlar[i] ?? '');
  });
  if (!kayitTaslagiMi(o.taslak) || !sorunlarSabit(o.sorunlar) || !satirlarSabit || o.hash !== ''
    || !sorularSabit(o.sorular ?? [])
    || !o.eksikler.every((e) => alanAdiMi(e.replace(/\[\d+\]$/, '')))) kurulmamis();
  return o;
}
