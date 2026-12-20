// Şifreli zarf yükleri (mobil-uygulama §5): `tur` ayırıcılı strictObject birlikleri.
import { z } from 'zod';
import { B64URL_DESENI, b64Uzunlugu } from './b64.js';
import { SonucKoduSemasi } from './hatalar.js';
import { IsEkYukuSemasi, IsGonderYukuSemasi } from './isEk.js';
import { IsSorusuSemasi, IsYanitlaYukuSemasi } from './isYanit.js';
import { Kimlik22Semasi, OfisIdSemasi } from './kimlik.js';
import { IS_ASAMALARI, IsAsamasiSemasi, IsDurdurYukuSemasi, IsListeYukuSemasi, KotaOzetYukuSemasi } from './masaIs.js';
import { PushUcSemasi } from './pushUc.js';
import { YoneticiAnahtarYukuSemasi, YoneticiKararYukuSemasi, YoneticiListeYukuSemasi } from './yonetici.js';
import { TerminalEkranIsteYukuSemasi, TerminalEkranYukuSemasi, TerminalKapatYukuSemasi, TerminalTusYukuSemasi } from './terminalEkran.js';
import type { ZarfSinifi } from './ttl.js';

const Tam = z.int().nonnegative();
const Pozitif = z.int().min(1);
const Metin = (en: number) => z.string().max(en);
const DoluMetin = (en: number) => z.string().min(1).max(en);

export { PushUcSemasi, IS_ASAMALARI, IsAsamasiSemasi };

/** Tam olarak `bayt` baytlık base64url alanı. */
export function b64BaytSemasi(bayt: number) {
  return z
    .string()
    .length(b64Uzunlugu(bayt))
    .regex(B64URL_DESENI);
}

export const JETON_DESENI = /^[A-Za-z0-9_-]{16,64}$/;
export const PIN_DESENI = /^[0-9]{4,12}$/;
export const GUN_DESENI = /^\d{4}-\d{2}-\d{2}$/;
export const SAAT_DESENI = /^([01]\d|2[0-3]):[0-5]\d$/;

export const JetonSemasi = z.string().regex(JETON_DESENI);
export const MobilSinifSemasi = z.enum(['is', 'ozel', 'finans', 'saglik']);
export type MobilSinif = z.infer<typeof MobilSinifSemasi>;
export const GorevIdSemasi = DoluMetin(64);

// ---- tel → mac ----
const islemId = Kimlik22Semasi;

export const IsIptalYukuSemasi = z.strictObject({ tur: z.literal('is.iptal'), islemId, hedefIslemId: Kimlik22Semasi });
export const OnayKararYukuSemasi = z.strictObject({
  tur: z.literal('onay.karar'),
  islemId,
  jeton: JetonSemasi,
  karar: z.enum(['onayla', 'reddet']),
});
export const OturumAcYukuSemasi = z.strictObject({ tur: z.literal('oturum.ac'), islemId, pin: z.string().regex(PIN_DESENI) });
export const OturumKapatYukuSemasi = z.strictObject({ tur: z.literal('oturum.kapat'), islemId });
/**
 * ÇALIŞTIR isteği: kendi başına süreç başlatmaz. Mac (PIN oturumu ve canlı bağlantıyla) tek kullanımlık
 * jetonlu bir `calistir` onay kartı açar; başlatma yalnız o kartın `onay.karar` (onayla) yüküyle olur.
 */
export const CalistirIsteYukuSemasi = z.strictObject({
  tur: z.literal('calistir.iste'),
  islemId,
  projeId: OfisIdSemasi,
  profilId: OfisIdSemasi.optional(),
});
export const HATIRLATMA_EYLEMLERI = ['aldim', 'ertele', 'atla'] as const;
export const HatirlatmaEylemiSemasi = z.enum(HATIRLATMA_EYLEMLERI);
export const HatirlatmaEylemYukuSemasi = z.strictObject({
  tur: z.literal('hatirlatma.eylem'),
  islemId,
  fireId: z.uuid(),
  tabanRevizyon: Pozitif,
  adim: z.int().min(0).max(20),
  eylem: HatirlatmaEylemiSemasi,
  eylemAni: Tam,
});
export const NotTamamlaYukuSemasi = z.strictObject({
  tur: z.literal('not.tamamla'),
  islemId,
  notId: DoluMetin(64),
  revizyon: Pozitif,
});
/** Yarına erteleme: hedef gün yüke girmez; Mac kendi İstanbul takviminde hesaplar. */
export const NotErteleYukuSemasi = z.strictObject({
  tur: z.literal('not.ertele'),
  islemId,
  notId: DoluMetin(64),
  revizyon: Pozitif,
});
/** Google görevini tamamlar; `gorevId` Bugün paketindeki opak `g:` kimliğidir (kaynak kimliği telefona gitmez). */
export const GorevTamamlaYukuSemasi = z.strictObject({ tur: z.literal('gorev.tamamla'), islemId, gorevId: DoluMetin(64) });
/** Varsayılan Google görev listesine ekler; Google'da tekrar anahtarı yok, yarım kalan işlem `belirsiz` döner. */
export const GorevEkleYukuSemasi = z.strictObject({
  tur: z.literal('gorev.ekle'),
  islemId,
  baslik: z.string().trim().min(1).max(300),
  vadeGun: z.string().regex(GUN_DESENI).optional(),
});
/** Telefon notu üst sınırı (Mac `GOREV_NOTU_SINIRI`'ndan küçük: Bugün paketi zarf sınırında kalsın). */
export const TEL_GOREV_NOTU_SINIRI = 1000;
/**
 * Google görevini düzenler ya da tamamlamayı geri alır; yalnız gönderilen alanlar değişir. `not`/`vadeGun` null:
 * temizle. Aynı değerle yeniden yazmak zararsızdır (kurtarılabilir).
 */
export const GorevGuncelleYukuSemasi = z.strictObject({
  tur: z.literal('gorev.guncelle'),
  islemId,
  gorevId: DoluMetin(64),
  baslik: z.string().trim().min(1).max(300).optional(),
  not: Metin(TEL_GOREV_NOTU_SINIRI).nullable().optional(),
  vadeGun: z.string().regex(GUN_DESENI).nullable().optional(),
  tamamlandi: z.boolean().optional(),
}).refine((y) => y.baslik !== undefined || y.not !== undefined || y.vadeGun !== undefined || y.tamamlandi !== undefined, {
  message: 'en az bir alan değişmeli',
});
/** Google görevini siler (telefon önce sorar). Tekrar anahtarı yok: yarım kalan silme `belirsiz`. */
export const GorevSilYukuSemasi = z.strictObject({ tur: z.literal('gorev.sil'), islemId, gorevId: DoluMetin(64) });
export const PushAboneYukuSemasi = z.strictObject({
  tur: z.literal('push.abone'),
  islemId,
  endpoint: PushUcSemasi,
  p256dh: b64BaytSemasi(65),
  auth: b64BaytSemasi(16),
});
/** Uçtan uca bildirim denemesi: Mac nötr bir push gönderir; `istendi` gecikme ölçümü için telefon saatidir. */
export const PushDenemeYukuSemasi = z.strictObject({
  tur: z.literal('push.deneme'),
  islemId,
  istendi: Tam.optional(),
});
export const ESITLE_KAPSAMLARI = ['bugun', 'proje', 'onay', 'ortam', 'gorev'] as const;
export const EsitleIsteYukuSemasi = z.strictObject({
  tur: z.literal('esitle.iste'),
  islemId,
  neler: z.array(z.enum(ESITLE_KAPSAMLARI)).min(1).max(ESITLE_KAPSAMLARI.length),
});

export const TelYukSemasi = z.discriminatedUnion('tur', [
  IsGonderYukuSemasi,
  IsIptalYukuSemasi, IsYanitlaYukuSemasi, IsEkYukuSemasi, IsDurdurYukuSemasi, TerminalEkranIsteYukuSemasi, TerminalTusYukuSemasi, TerminalKapatYukuSemasi, YoneticiKararYukuSemasi, YoneticiAnahtarYukuSemasi,
  OnayKararYukuSemasi,
  OturumAcYukuSemasi,
  OturumKapatYukuSemasi,
  CalistirIsteYukuSemasi,
  HatirlatmaEylemYukuSemasi,
  NotTamamlaYukuSemasi,
  NotErteleYukuSemasi,
  GorevTamamlaYukuSemasi,
  GorevEkleYukuSemasi,
  GorevGuncelleYukuSemasi,
  GorevSilYukuSemasi,
  PushAboneYukuSemasi,
  PushDenemeYukuSemasi,
  EsitleIsteYukuSemasi,
]);
export type TelYuk = z.infer<typeof TelYukSemasi>;
export type TelYukTuru = TelYuk['tur'];

// ---- mac → tel ----
const modRev = Tam;
export const OturumDurumuSemasi = z.enum(['acik', 'kapali', 'kilitli']);

export const IslemSonucYukuSemasi = z.strictObject({
  tur: z.literal('islem.sonuc'),
  modRev,
  islemId,
  durum: z.enum(['tamam', 'zaten', 'ret', 'belirsiz']),
  kod: SonucKoduSemasi.optional(),
  mesaj: Metin(500).optional(),
  gorevId: GorevIdSemasi.optional(),
  oturum: z.strictObject({ durum: OturumDurumuSemasi, bitis: Tam.nullable() }).optional(),
});
export const IsDurumYukuSemasi = z.strictObject({
  tur: z.literal('is.durum'),
  modRev,
  islemId,
  gorevId: GorevIdSemasi,
  asama: IsAsamasiSemasi,
  baslik: Metin(200).optional(),
  adimlar: z.array(z.strictObject({ calisanId: OfisIdSemasi, durum: Metin(40) })).max(20).optional(),
  guncellendi: Tam,
});
export const IsOlayYukuSemasi = z.strictObject({
  tur: z.literal('is.olay'),
  modRev,
  gorevId: GorevIdSemasi,
  olaylar: z.array(z.strictObject({ ts: Tam, tur: DoluMetin(40), ozet: Metin(300) })).max(50),
});
export const IsSonucYukuSemasi = z.strictObject({
  tur: z.literal('is.sonuc'),
  modRev,
  islemId,
  gorevId: GorevIdSemasi,
  durum: z.enum(['bitti', 'hata', 'iptal']),
  ozet: Metin(2000),
  bitti: Tam, soru: IsSorusuSemasi.optional(), // ajan seçenekli soru sorup durduysa (kayıt modunda yok)
});
export const ONAY_KART_TURLERI = ['kalkan', 'plan', 'uzaktan', 'coolify', 'calistir'] as const;
export const OnayKartiSemasi = z.strictObject({
  tur: z.enum(ONAY_KART_TURLERI),
  hedefId: DoluMetin(64),
  baslik: Metin(200),
  ayrinti: Metin(1000),
  etki: z.enum(['dusuk', 'orta', 'yuksek']),
  bitis: Tam,
  jetonOnayla: JetonSemasi.optional(),
  jetonReddet: JetonSemasi,
});
export const OnayListeYukuSemasi = z.strictObject({
  tur: z.literal('onay.liste'),
  modRev,
  rev: Tam,
  kartlar: z.array(OnayKartiSemasi).max(50),
});
export const SaglayiciSemasi = z.enum(['claude', 'codex', 'agy']);
export const ProjeOzetiSemasi = z.strictObject({
  id: OfisIdSemasi,
  ad: Metin(120),
  kurum: Metin(120).optional(),
  durum: z.enum(['aktif', 'gecici', 'beklemede', 'arsiv']),
  profiller: z.array(OfisIdSemasi).max(20),
  sonIs: z.strictObject({ gorevId: GorevIdSemasi, durum: Metin(40), zaman: Tam }).optional(),
});
export const ProjeListeYukuSemasi = z.strictObject({
  tur: z.literal('proje.liste'),
  modRev,
  rev: Tam,
  projeler: z.array(ProjeOzetiSemasi).max(300),
  calisanlar: z.array(z.strictObject({ id: OfisIdSemasi, ad: Metin(120), saglayici: SaglayiciSemasi })).max(100),
});
export const OrtamOzetYukuSemasi = z.strictObject({
  tur: z.literal('ortam.ozet'),
  modRev,
  rev: Tam,
  guncellendi: Tam,
  uygulamalar: z
    .array(
      z.strictObject({
        id: DoluMetin(64),
        ad: Metin(120),
        panel: Metin(64),
        saglik: z.enum(['iyi', 'uyari', 'hata', 'bilinmiyor']),
        durum: Metin(40),
      }),
    )
    .max(200),
});

// Bugün paketi satırları: metin alanları yalnız çıkış izni ve kayıt modu kapalıyken doldurulur.
export const BugunHatirlatmaSemasi = z.strictObject({
  sinif: z.literal('saglik'),
  id: z.uuid(),
  planId: DoluMetin(128),
  zaman: Tam,
  dilim: Metin(40),
  ad: Metin(120).optional(),
  doz: Metin(120).optional(),
  durum: Metin(40),
  revizyon: Pozitif,
  eylemler: z.array(HatirlatmaEylemiSemasi).max(3),
});
export const BugunYapilacakSemasi = z.strictObject({
  sinif: MobilSinifSemasi,
  id: DoluMetin(128),
  kaynak: z.enum(['yerel', 'google', 'apple']),
  baslik: Metin(300).optional(),
  vade: Tam.nullable(),
  // Gerçek vade saati var mı; yoksa vade günün başlangıcı/varsayılan saattir. Eski paket alanı taşımaz.
  vadeSaatli: z.boolean().optional(),
  revizyon: Pozitif.nullable(),
  tamamlanabilir: z.boolean(),
  // Google görevi ayrıntısı (eski paket taşımaz): not, notun telefonda düzenlenemeyecek kadar uzun olduğu,
  // bugün tamamlandığı (Bugün tamamlananlar bölümü, Geri al).
  not: Metin(TEL_GOREV_NOTU_SINIRI).optional(),
  notUzun: z.boolean().optional(),
  tamamlandi: z.boolean().optional(),
});
export const BugunRutinSemasi = z.strictObject({
  id: DoluMetin(64),
  ad: Metin(120).optional(),
  saat: z.string().regex(SAAT_DESENI).optional(),
  durum: Metin(40),
});
export const BugunTakvimSemasi = z.strictObject({
  sinif: MobilSinifSemasi,
  id: DoluMetin(256),
  baslangic: Tam,
  bitis: Tam,
  tumGun: z.boolean(),
  baslik: Metin(300).optional(),
});
export const BugunVadeSemasi = z.strictObject({
  sinif: MobilSinifSemasi,
  id: DoluMetin(128),
  tarih: z.string().regex(GUN_DESENI),
  baslik: Metin(300).optional(),
  tutar: Metin(40).optional(),
});
export const BugunPaketYukuSemasi = z.strictObject({
  tur: z.literal('bugun.paket'),
  modRev,
  rev: Tam,
  uretildi: Tam,
  gun: z.string().regex(GUN_DESENI),
  kayitModu: z.boolean(),
  kasa: z.enum(['acik', 'kilitli', 'yok']),
  isTtlSaat: z.int().min(1).max(168),
  pushPlaniBitis: Tam.nullable(),
  onaySayisi: Tam,
  hatirlatmalar: z.array(BugunHatirlatmaSemasi).max(500),
  yapilacaklar: z.array(BugunYapilacakSemasi).max(500),
  rutinler: z.array(BugunRutinSemasi).max(200),
  takvim: z.array(BugunTakvimSemasi).max(500),
  vadeler: z.array(BugunVadeSemasi).max(200),
  sayilar: z.strictObject({ hatirlatma: Tam, yapilacak: Tam, takvim: Tam, vade: Tam }),
});
export const KayitModuYukuSemasi = z.strictObject({ tur: z.literal('kayit.modu'), modRev, acik: z.boolean() });
export const OturumDurumYukuSemasi = z.strictObject({
  tur: z.literal('oturum.durum'),
  modRev,
  durum: OturumDurumuSemasi,
  bitis: Tam.nullable(),
  kalanDeneme: Tam.optional(),
});

export const MacYukSemasi = z.discriminatedUnion('tur', [
  IslemSonucYukuSemasi,
  IsDurumYukuSemasi,
  IsOlayYukuSemasi,
  IsSonucYukuSemasi,
  OnayListeYukuSemasi,
  ProjeListeYukuSemasi,
  OrtamOzetYukuSemasi,
  BugunPaketYukuSemasi,
  KayitModuYukuSemasi,
  OturumDurumYukuSemasi,
  IsListeYukuSemasi,
  KotaOzetYukuSemasi, TerminalEkranYukuSemasi, YoneticiListeYukuSemasi,
]);
export type MacYuk = z.infer<typeof MacYukSemasi>;
export type MacYukTuru = MacYuk['tur'];
export type BugunPaketi = z.infer<typeof BugunPaketYukuSemasi>;
export type OnayKarti = z.infer<typeof OnayKartiSemasi>;
export type ProjeOzeti = z.infer<typeof ProjeOzetiSemasi>;

/** Yük türü → yük sınıfı. Başlıkta taşınmaz: alıcı süre denetimi ve boşaltma önceliği için kullanır. */
export const TUR_SINIFI = {
  'is.gonder': 'is',
  'is.iptal': 'is', 'is.yanitla': 'is', 'is.ek': 'is', 'is.durdur': 'anlik', 'terminal.ekran.iste': 'anlik', 'terminal.tus': 'anlik', 'terminal.kapat': 'anlik', 'yonetici.karar': 'anlik', 'yonetici.anahtar': 'anlik',
  'onay.karar': 'anlik',
  'oturum.ac': 'anlik',
  'oturum.kapat': 'anlik',
  'calistir.iste': 'anlik',
  'hatirlatma.eylem': 'kisisel',
  'not.tamamla': 'kisisel',
  'not.ertele': 'kisisel',
  'gorev.tamamla': 'kisisel',
  'gorev.ekle': 'kisisel',
  'gorev.guncelle': 'kisisel',
  'gorev.sil': 'kisisel',
  'push.abone': 'kisisel',
  'push.deneme': 'anlik',
  'esitle.iste': 'esitle',
  'islem.sonuc': 'durum',
  'is.durum': 'durum',
  'is.olay': 'durum',
  'is.sonuc': 'durum',
  'onay.liste': 'durum',
  'proje.liste': 'durum',
  'ortam.ozet': 'durum',
  'bugun.paket': 'durum',
  'kayit.modu': 'durum',
  'oturum.durum': 'durum',
  'is.liste': 'durum', 'kota.ozet': 'durum', 'terminal.ekran': 'durum', 'yonetici.liste': 'durum',
} as const satisfies Record<TelYukTuru | MacYukTuru, ZarfSinifi>;

/** Yalnız alıcı çevrimiçiyken iletilen (rölede saklanmayan) yük türleri; canlı zarf birleşmez (zarf.ts). */
export const CANLI_TURLER: ReadonlySet<MacYukTuru> = new Set(['is.olay', 'terminal.ekran']);

/** Mac yükünün ham birleştirme anahtarı (opaklaştırma gizli anahtarlı `birlesimAnahtari` ile); null: birleşmez. */
export function birlesimHamAnahtari(yuk: MacYuk): string | null {
  switch (yuk.tur) {
    case 'is.durum':
      return yuk.gorevId;
    case 'onay.liste':
      return 'onay';
    case 'proje.liste':
      return 'proje';
    case 'ortam.ozet':
      return 'ortam';
    case 'bugun.paket':
      return 'bugun';
    case 'kayit.modu':
      return 'kayit';
    case 'oturum.durum':
      return 'oturum';
    case 'is.liste':
      return 'masa';
    case 'kota.ozet':
      return 'kota';
    case 'yonetici.liste': return 'yonetici';
    default:
      return null;
  }
}
