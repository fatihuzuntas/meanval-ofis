// Netleştirme masası sözleşmeleri (göç 019 `netlestirme_adayi`, `netlestirme_karti`). Aday kuyruğu,
// küme kartı, yerel taslak, önizleme ve onaylı Showcase changeset yazımı. Model çağrısı yok.
// Bu dosya rpc.ts'i içe aktarmaz (rpcMetot.ts bunu içe aktarır; döngü olmasın).
import { z } from 'zod';
import { FinansTarihSemasi, HizmetTuruSemasi, ParaBirimiSemasi } from './finans.js';
import {
  HesapSahibiSemasi, MusteriIliskisiSemasi, MusteriKimligiSemasi, OdeyenSemasi, YansitmaKipiSemasi,
} from './musteri.js';
import { BAG_DEGERI_AZAMI, MusteriBagiTuruSemasi } from './musteriBagi.js';
import { GozlemZamaniSemasi } from './ortamlar.js';

export const NETLESTIRME_METOTLARI = [
  'netlestirme.kuyruk',
  'netlestirme.yenile',
  'netlestirme.kart',
  'netlestirme.taslakKaydet',
  'netlestirme.ertele',
  'netlestirme.topluEle',
  'netlestirme.geriAl',
  'netlestirme.onizle',
  'netlestirme.onayReddet',
  'netlestirme.yaz',
  'netlestirme.makbuzAl',
] as const;
export type NetlestirmeMetodu = (typeof NETLESTIRME_METOTLARI)[number];

export const NETLESTIRME_HATA_KODLARI = [
  'aday_yok', 'kart_bayat', 'taslak_eksik', 'yansima_eski', 'onizleme_bayat',
  'onay_gecersiz', 'makbuz_bekliyor', 'crm_erisim_yok', 'kayit_modu',
] as const;
export type NetlestirmeHataKodu = (typeof NETLESTIRME_HATA_KODLARI)[number];

export const NETLESTIRME_KUYRUK_AZAMI = 500;
export const NETLESTIRME_TOPLU_AZAMI = 200;

export const NetlestirmeAdayTuruSemasi = z.enum(['repo', 'fqdn', 'coolify', 'klasor']);
export const NetlestirmeAdayDurumuSemasi = z.enum(['acik', 'ertelendi', 'elendi', 'yazildi']);
export const NetlestirmeElemeNedeniSemasi = z.enum(['deneme', 'arsiv', 'ic_is', 'yinelenen']);
export const NetlestirmeKartDurumuSemasi = z.enum(['taslak', 'onay_bekliyor', 'yaziliyor', 'yazildi', 'hata', 'bayat']);
export const NetlestirmeIsDurumuSemasi = z.enum(['canli', 'bitti', 'terk', 'bilmiyorum']);
export const NetlestirmeKapsamSemasi = z.enum(['acik', 'ertelenen', 'elenen']);
export const NetlestirmeBitisKaynagiSemasi = z.enum(['elle', 'rdap', 'whois', 'panel', 'fatura']);

const KumeSemasi = z.string().min(1).max(1100);
const HashSemasi = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);
const SlugSemasi = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/);
const Adet = z.int().nonnegative();
const KisaKod = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

export const NetlestirmeKiminSemasi = z.discriminatedUnion('mod', [
  z.strictObject({ mod: z.literal('mevcut'), musteriId: MusteriKimligiSemasi }),
  z.strictObject({
    mod: z.literal('yeni'),
    ad: z.string().trim().min(1).max(300),
    sirket: z.string().trim().min(1).max(300).nullable(),
    slug: SlugSemasi,
  }),
]);

export const NetlestirmeHizmetTaslagiSemasi = z.strictObject({
  tur: HizmetTuruSemasi,
  etiket: z.string().max(300).nullable(),
  saglayici: z.string().max(200).nullable(),
  tanimlayici: z.string().max(253).nullable(),
  bitisGun: FinansTarihSemasi.nullable(),
  bitisKaynagi: NetlestirmeBitisKaynagiSemasi.nullable(),
  hesapSahibi: HesapSahibiSemasi,
  odeyen: OdeyenSemasi,
  yansitma: YansitmaKipiSemasi,
  tutarKurus: z.int().min(0).max(10_000_000_000_000).nullable(),
  paraBirimi: ParaBirimiSemasi,
});

export const NetlestirmeVarlikTaslagiSemasi = z.strictObject({
  uye: KumeSemasi,
  dahil: z.boolean(),
  mevcutHizmetId: MusteriKimligiSemasi.nullable(),
  hizmet: NetlestirmeHizmetTaslagiSemasi.nullable(),
});

export const NetlestirmeBagTaslagiSemasi = z.strictObject({
  tur: MusteriBagiTuruSemasi,
  deger: z.string().trim().min(1).max(BAG_DEGERI_AZAMI),
  dahil: z.boolean(),
});

export const NetlestirmeTaslakSemasi = z.strictObject({
  kimin: NetlestirmeKiminSemasi.nullable(),
  /** null: bilmiyorum. */
  iliski: MusteriIliskisiSemasi.nullable(),
  isDurumu: NetlestirmeIsDurumuSemasi,
  varliklar: z.array(NetlestirmeVarlikTaslagiSemasi).max(50),
  baglar: z.array(NetlestirmeBagTaslagiSemasi).max(100),
  /** Dalga 3 soruları (bedel, tahsilat, bakım, ortak payı); Showcase'e yazılmaz. */
  sonraSor: z.array(KisaKod).max(32),
  /** Yalnız yerel not; Showcase'e yazılmaz. */
  not: z.string().max(2000),
});

export const NetlestirmeUyeKanitiSemasi = z.strictObject({
  etiket: z.string().max(300).nullable(),
  repo: z.string().max(201).nullable(),
  fqdnler: z.array(z.string().max(253)).max(32),
  yerelYol: z.string().max(1024).nullable(),
  panelId: z.string().max(64).nullable(),
  uygulamaUuid: z.string().max(64).nullable(),
  canli: z.boolean(),
  bitisGun: FinansTarihSemasi.nullable(),
  bitisKaynagi: NetlestirmeBitisKaynagiSemasi.nullable(),
  bitisDogrulamaAt: GozlemZamaniSemasi.nullable(),
  kayitSirketi: z.string().max(200).nullable(),
  aKayitlari: z.array(z.string().max(45)).max(16),
  musteriId: MusteriKimligiSemasi.nullable(),
  projeId: z.string().max(100).nullable(),
  kurumId: z.string().max(100).nullable(),
  ortakRepo: z.boolean(),
  worktreeMi: z.boolean(),
});

export const NetlestirmeUyeSemasi = z.strictObject({
  anahtar: KumeSemasi,
  tur: NetlestirmeAdayTuruSemasi,
  durum: NetlestirmeAdayDurumuSemasi,
  siraPuani: z.int().nonnegative(),
  yenidenAcildi: z.boolean(),
  elemeNedeni: NetlestirmeElemeNedeniSemasi.nullable(),
  kanit: NetlestirmeUyeKanitiSemasi,
});

export const NetlestirmeIlgiliSemasi = z.strictObject({
  kume: KumeSemasi,
  anahtar: KumeSemasi,
  tur: NetlestirmeAdayTuruSemasi,
  neden: z.enum(['ad_benzerligi', 'paylasilan_ip']),
  etiket: z.string().max(300),
});

export const NetlestirmeOnerilerSemasi = z.strictObject({
  iliski: MusteriIliskisiSemasi.nullable(),
  kasaFaturaFqdnleri: z.array(z.string().max(253)).max(32),
  coolifyBizimSunucu: z.boolean(),
  bulutBarindirma: z.boolean(),
});

export const NetlestirmeOnizlemeMusteriSemasi = z.discriminatedUnion('mod', [
  z.strictObject({
    mod: z.literal('mevcut'),
    id: MusteriKimligiSemasi,
    ad: z.string().max(300),
    beklenenRevizyon: z.int().min(1),
    iliskiDegisimi: z.strictObject({
      onceki: MusteriIliskisiSemasi.nullable(),
      yeni: MusteriIliskisiSemasi.nullable(),
    }).nullable(),
  }),
  z.strictObject({
    mod: z.literal('yeni'),
    ad: z.string().min(1).max(300),
    sirket: z.string().max(300).nullable(),
    slug: SlugSemasi,
    iliski: MusteriIliskisiSemasi,
  }),
]);

export const NetlestirmeOnizlemeHizmetSemasi = z.discriminatedUnion('islem', [
  z.strictObject({
    islem: z.literal('create'),
    anahtar: z.string().min(1).max(64),
    tur: HizmetTuruSemasi,
    etiket: z.string().max(300).nullable(),
    tanimlayici: z.string().max(253).nullable(),
    bitisGun: FinansTarihSemasi,
    hesapSahibi: HesapSahibiSemasi,
    odeyen: OdeyenSemasi,
    yansitma: YansitmaKipiSemasi,
    tutarKurus: z.int().min(0).max(10_000_000_000_000).nullable(),
    paraBirimi: ParaBirimiSemasi,
  }),
  z.strictObject({
    islem: z.literal('update'),
    id: MusteriKimligiSemasi,
    beklenenRevizyon: z.int().min(1),
    degisenAlanlar: z.array(z.string().max(40)).min(1).max(20),
  }),
]);

export const NetlestirmeOnizlemeSemasi = z.strictObject({
  onayId: z.uuid(),
  hash: HashSemasi,
  musteri: NetlestirmeOnizlemeMusteriSemasi,
  hizmetler: z.array(NetlestirmeOnizlemeHizmetSemasi).max(50),
  baglar: z.array(z.strictObject({
    tur: MusteriBagiTuruSemasi,
    deger: z.string().min(1).max(BAG_DEGERI_AZAMI),
  })).max(100),
});

export const NetlestirmeKartHatasiSemasi = z.strictObject({
  kod: KisaKod,
  httpDurum: z.int().min(100).max(599).optional(),
  ayrinti: z.record(z.string().max(64), z.string().max(200)).optional(),
});

export const NetlestirmeKartiSemasi = z.strictObject({
  kume: KumeSemasi,
  revizyon: z.int().positive(),
  durum: NetlestirmeKartDurumuSemasi,
  uyeler: z.array(NetlestirmeUyeSemasi).max(100),
  ilgiliOlabilir: z.array(NetlestirmeIlgiliSemasi).max(50),
  oneriler: NetlestirmeOnerilerSemasi,
  taslak: NetlestirmeTaslakSemasi,
  onizleme: NetlestirmeOnizlemeSemasi.nullable(),
  bekleyenMakbuz: z.boolean(),
  hata: NetlestirmeKartHatasiSemasi.nullable(),
  musteriId: MusteriKimligiSemasi.nullable(),
  /** Yalnız yazılan alanlardan (kimin, ilişki, varlık bitiş/sahiplik). */
  dogrulanmaYuzdesi: z.int().min(0).max(100),
  olusturmaAt: GozlemZamaniSemasi,
  guncellemeAt: GozlemZamaniSemasi,
  /** Üye ya da ilgili listesi 100 kayıt veya yanıt bayt bütçesi için kırpıldı. */
  uyeKirpildi: z.boolean().optional(),
});

export const NetlestirmeSayilariSemasi = z.strictObject({
  acik: Adet,
  ertelenen: Adet,
  elenen: Adet,
  yazildi: Adet,
});

export const NetlestirmeKuyrukOgesiSemasi = z.strictObject({
  kume: KumeSemasi,
  baslik: z.string().max(300),
  durum: NetlestirmeAdayDurumuSemasi,
  kartDurumu: NetlestirmeKartDurumuSemasi.nullable(),
  siraPuani: z.int().nonnegative(),
  uyeSayisi: z.int().positive(),
  turler: z.array(NetlestirmeAdayTuruSemasi).max(4),
  yenidenAcildi: z.boolean(),
  yeniKanit: z.boolean(),
  bekleyenMakbuz: z.boolean(),
  elemeNedeni: NetlestirmeElemeNedeniSemasi.nullable(),
  bitisGun: FinansTarihSemasi.nullable(),
  kalanGun: z.int().nullable(),
  canli: z.boolean(),
  showcaseMusteriId: MusteriKimligiSemasi.nullable(),
});

// --- RPC params ve sonuç şemaları ---

export const NetlestirmeKuyrukParamsSemasi = z.strictObject({
  kapsam: NetlestirmeKapsamSemasi.optional(),
});
export const NetlestirmeKuyrukSonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  kapsam: NetlestirmeKapsamSemasi,
  sayilar: NetlestirmeSayilariSemasi,
  ogeler: z.array(NetlestirmeKuyrukOgesiSemasi).max(NETLESTIRME_KUYRUK_AZAMI),
  kirpildi: z.boolean().optional(),
});

export const NetlestirmeYenileParamsSemasi = z.strictObject({});
export const NetlestirmeYenileSonucuSemasi = z.strictObject({
  sayilar: NetlestirmeSayilariSemasi,
  yeniAdayAdedi: Adet,
  yenidenAcilanAdedi: Adet,
});

export const NetlestirmeKumeParamsSemasi = z.strictObject({ kume: KumeSemasi });
export const NetlestirmeKartSonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  kart: NetlestirmeKartiSemasi.nullable(),
});
export const NetlestirmeKartYazimSonucuSemasi = z.strictObject({
  kart: NetlestirmeKartiSemasi,
});

export const NetlestirmeTaslakKaydetParamsSemasi = z.strictObject({
  kume: KumeSemasi,
  revizyon: z.int().positive(),
  taslak: NetlestirmeTaslakSemasi,
});

export const NetlestirmeErteleSonucuSemasi = z.strictObject({
  kume: KumeSemasi,
  durum: z.literal('ertelendi'),
});

export const NetlestirmeTopluEleParamsSemasi = z.strictObject({
  kumeler: z.array(KumeSemasi).min(1).max(NETLESTIRME_TOPLU_AZAMI),
  neden: NetlestirmeElemeNedeniSemasi,
});
export const NetlestirmeTopluEleSonucuSemasi = z.strictObject({
  elenenKumeler: z.array(KumeSemasi).max(NETLESTIRME_TOPLU_AZAMI),
  elenenAdayAdedi: Adet,
});

export const NetlestirmeGeriAlParamsSemasi = z.strictObject({
  kumeler: z.array(KumeSemasi).min(1).max(NETLESTIRME_TOPLU_AZAMI),
});
export const NetlestirmeGeriAlSonucuSemasi = z.strictObject({
  acilanKumeler: z.array(KumeSemasi).max(NETLESTIRME_TOPLU_AZAMI),
  acilanAdayAdedi: Adet,
});

export const NetlestirmeOnizleParamsSemasi = z.strictObject({
  kume: KumeSemasi,
  revizyon: z.int().positive(),
});
/** Önizleme yalnız `kart.onizleme` içinde döner (IPC bütçesi: tek kopya). */
export const NetlestirmeOnizleSonucuSemasi = z.strictObject({
  onayId: z.uuid(),
  hash: HashSemasi,
  revizyon: z.int().positive(),
  kart: NetlestirmeKartiSemasi,
});

export const NetlestirmeOnayReddetParamsSemasi = z.strictObject({
  kume: KumeSemasi,
  onayId: z.uuid(),
});

export const NetlestirmeYazParamsSemasi = z.strictObject({
  kume: KumeSemasi,
  onayId: z.uuid(),
  hash: HashSemasi,
  revizyon: z.int().positive(),
});

/** `netlestirme.guncellendi` olay yükü: yalnız sayılar; müşteri adı, alan adı ve tutar taşımaz. */
export const NetlestirmeGuncellendiOlaySemasi = z.strictObject({
  type: z.literal('netlestirme.guncellendi'),
  ts: z.number(),
  acikAdedi: Adet,
  ertelenenAdedi: Adet,
  elenenAdedi: Adet,
  yazildiAdedi: Adet,
  bekleyenMakbuzAdedi: Adet,
});

export const NETLESTIRME_SEMALARI = {
  'netlestirme.kuyruk': { params: NetlestirmeKuyrukParamsSemasi, sonuc: NetlestirmeKuyrukSonucuSemasi },
  'netlestirme.yenile': { params: NetlestirmeYenileParamsSemasi, sonuc: NetlestirmeYenileSonucuSemasi },
  'netlestirme.kart': { params: NetlestirmeKumeParamsSemasi, sonuc: NetlestirmeKartSonucuSemasi },
  'netlestirme.taslakKaydet': { params: NetlestirmeTaslakKaydetParamsSemasi, sonuc: NetlestirmeKartYazimSonucuSemasi },
  'netlestirme.ertele': { params: NetlestirmeKumeParamsSemasi, sonuc: NetlestirmeErteleSonucuSemasi },
  'netlestirme.topluEle': { params: NetlestirmeTopluEleParamsSemasi, sonuc: NetlestirmeTopluEleSonucuSemasi },
  'netlestirme.geriAl': { params: NetlestirmeGeriAlParamsSemasi, sonuc: NetlestirmeGeriAlSonucuSemasi },
  'netlestirme.onizle': { params: NetlestirmeOnizleParamsSemasi, sonuc: NetlestirmeOnizleSonucuSemasi },
  'netlestirme.onayReddet': { params: NetlestirmeOnayReddetParamsSemasi, sonuc: NetlestirmeKartYazimSonucuSemasi },
  'netlestirme.yaz': { params: NetlestirmeYazParamsSemasi, sonuc: NetlestirmeKartYazimSonucuSemasi },
  'netlestirme.makbuzAl': { params: NetlestirmeKumeParamsSemasi, sonuc: NetlestirmeKartYazimSonucuSemasi },
} as const satisfies Record<NetlestirmeMetodu, { params: z.ZodType; sonuc: z.ZodType }>;

export type NetlestirmeAdayTuru = z.infer<typeof NetlestirmeAdayTuruSemasi>;
export type NetlestirmeAdayDurumu = z.infer<typeof NetlestirmeAdayDurumuSemasi>;
export type NetlestirmeElemeNedeni = z.infer<typeof NetlestirmeElemeNedeniSemasi>;
export type NetlestirmeKartDurumu = z.infer<typeof NetlestirmeKartDurumuSemasi>;
export type NetlestirmeIsDurumu = z.infer<typeof NetlestirmeIsDurumuSemasi>;
export type NetlestirmeKapsam = z.infer<typeof NetlestirmeKapsamSemasi>;
export type NetlestirmeBitisKaynagi = z.infer<typeof NetlestirmeBitisKaynagiSemasi>;
export type NetlestirmeKimin = z.infer<typeof NetlestirmeKiminSemasi>;
export type NetlestirmeHizmetTaslagi = z.infer<typeof NetlestirmeHizmetTaslagiSemasi>;
export type NetlestirmeVarlikTaslagi = z.infer<typeof NetlestirmeVarlikTaslagiSemasi>;
export type NetlestirmeBagTaslagi = z.infer<typeof NetlestirmeBagTaslagiSemasi>;
export type NetlestirmeTaslak = z.infer<typeof NetlestirmeTaslakSemasi>;
export type NetlestirmeUyeKaniti = z.infer<typeof NetlestirmeUyeKanitiSemasi>;
export type NetlestirmeUye = z.infer<typeof NetlestirmeUyeSemasi>;
export type NetlestirmeIlgili = z.infer<typeof NetlestirmeIlgiliSemasi>;
export type NetlestirmeOneriler = z.infer<typeof NetlestirmeOnerilerSemasi>;
export type NetlestirmeOnizlemeMusteri = z.infer<typeof NetlestirmeOnizlemeMusteriSemasi>;
export type NetlestirmeOnizlemeHizmet = z.infer<typeof NetlestirmeOnizlemeHizmetSemasi>;
export type NetlestirmeOnizleme = z.infer<typeof NetlestirmeOnizlemeSemasi>;
export type NetlestirmeKartHatasi = z.infer<typeof NetlestirmeKartHatasiSemasi>;
export type NetlestirmeKarti = z.infer<typeof NetlestirmeKartiSemasi>;
export type NetlestirmeSayilari = z.infer<typeof NetlestirmeSayilariSemasi>;
export type NetlestirmeKuyrukOgesi = z.infer<typeof NetlestirmeKuyrukOgesiSemasi>;
export type NetlestirmeKuyrukParams = z.infer<typeof NetlestirmeKuyrukParamsSemasi>;
export type NetlestirmeKuyrukSonucu = z.infer<typeof NetlestirmeKuyrukSonucuSemasi>;
export type NetlestirmeYenileSonucu = z.infer<typeof NetlestirmeYenileSonucuSemasi>;
export type NetlestirmeKumeParams = z.infer<typeof NetlestirmeKumeParamsSemasi>;
export type NetlestirmeKartSonucu = z.infer<typeof NetlestirmeKartSonucuSemasi>;
export type NetlestirmeKartYazimSonucu = z.infer<typeof NetlestirmeKartYazimSonucuSemasi>;
export type NetlestirmeTaslakKaydetParams = z.infer<typeof NetlestirmeTaslakKaydetParamsSemasi>;
export type NetlestirmeErteleSonucu = z.infer<typeof NetlestirmeErteleSonucuSemasi>;
export type NetlestirmeTopluEleParams = z.infer<typeof NetlestirmeTopluEleParamsSemasi>;
export type NetlestirmeTopluEleSonucu = z.infer<typeof NetlestirmeTopluEleSonucuSemasi>;
export type NetlestirmeGeriAlParams = z.infer<typeof NetlestirmeGeriAlParamsSemasi>;
export type NetlestirmeGeriAlSonucu = z.infer<typeof NetlestirmeGeriAlSonucuSemasi>;
export type NetlestirmeOnizleParams = z.infer<typeof NetlestirmeOnizleParamsSemasi>;
export type NetlestirmeOnizleSonucu = z.infer<typeof NetlestirmeOnizleSonucuSemasi>;
export type NetlestirmeOnayReddetParams = z.infer<typeof NetlestirmeOnayReddetParamsSemasi>;
export type NetlestirmeYazParams = z.infer<typeof NetlestirmeYazParamsSemasi>;
export type NetlestirmeGuncellendiOlay = z.infer<typeof NetlestirmeGuncellendiOlaySemasi>;
