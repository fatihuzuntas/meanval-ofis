// ofis.yaml surum 4 şeması ve çapraz referans doğrulaması (plan §5.1, §5.4, §6.3, §10.2, §25.2, v4 §26.1).
import { z } from 'zod';
import { KalibrasyonTaslagiSemasi } from './fiyat.js';
import { IlanAyariSemasi } from './ilan.js';
import { caprazReferansDenetle } from './ofisYamlKurallar.js';
import { MobilYamlSemasi } from './mobil.js';
import { ChromeCihaziSemasi, TarayiciKipiSemasi } from './tarayici.js';

export { AYRILMIS_KURUM_KIMLIKLERI, MUSTERI_FINANSI_KURUMU } from './ofisYamlKurallar.js';

export const OFIS_YAML_SURUM = 4 as const;
export const PROJE_DURUMLARI = ['aktif', 'gecici', 'beklemede', 'arsiv'] as const;
export const SAGLAYICILAR = ['claude', 'codex', 'agy'] as const;
export const ERISIM_PROFILLERI = ['tam', 'salt-okunur', 'aracsiz'] as const;
export const TELEGRAM_OLAY_TURLERI = [
  'gunluk_ozet', 'payment_due', 'service_expiring', 'task_done',
  'approval_pending', 'coolify_unhealthy', 'bill_due', 'kisisel_hatirlatma',
] as const;

function gecerliUrlMi(deger: string): boolean {
  try {
    const u = new URL(deger);
    if (u.protocol === 'https:') return u.hostname.length > 0;
    if (u.protocol === 'http:') return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    return false;
  } catch {
    return false;
  }
}

const Kimlik = z
  .string()
  .min(1, 'Kimlik boş olamaz')
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Kimlik yalnız ASCII harf, rakam, nokta, tire ve alt çizgi içerebilir');
const BosDegil = z.string().min(1);
const PozitifTam = z.number().int().positive();
const PortNo = z.number().int().min(1).max(65535);
const Renk = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Renk #RRGGBB biçiminde olmalıdır');
const Saat = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Saat HH:MM biçiminde olmalıdır');
const Url = z.string().refine(gecerliUrlMi, 'URL yalnız https: veya http://localhost|127.0.0.1(:port) olabilir');
const AcikKapali = z.enum(['acik', 'kapali']);
const AyarlarKipi = z.enum(['varsayilan', 'yalin']);

export const ProjeDurumuSemasi = z.enum(PROJE_DURUMLARI);
export const SaglayiciSemasi = z.enum(SAGLAYICILAR);
export const ErisimProfiliSemasi = z.enum(ERISIM_PROFILLERI);
export const TelegramOlayTuruSemasi = z.enum(TELEGRAM_OLAY_TURLERI);
export const AmblemAnahtariSemasi = z.string().regex(/^[a-z0-9-]{1,32}$/, 'Geçersiz amblem anahtarı');
export const OdaTuruSemasi = z.enum(['standart', 'ortak-proje']);

const ModelDegeri = z.union([
  z.string().min(1, 'Model slug boş olamaz'),
  z.strictObject({ normal: BosDegil, tasarruf: BosDegil }),
]);

const OfisBilgiSemasi = z.strictObject({
  ad: z.string().min(1, 'Ofis adı boş olamaz'),
  takmaAd: BosDegil.optional(),
  saatDilimi: BosDegil.optional(),
  /** Varsayılan proje klasörü kökü (yoksa `~/Documents/Projelerim`; `github.klonKoku` yedeği). */
  projeKoku: BosDegil.optional(),
  /** Ofis sahibinin görünen adı (sahne tabelası ve patron hapı); verilmezse genel etiket. */
  sahip: z.strictObject({ ad: BosDegil }).optional(),
  /** Kişisel konu kökü; verilmezse host ~/Documents/Kisisel kullanır. */
  kisiselKoku: BosDegil.optional(),
  /** Koşu sürerken Mac'i uyanık tut (caffeinate); varsayılan açık. */
  uyanikTut: z.boolean().optional(),
  /** Mac bildirimleri tür bazında; varsayılan açık. */
  macBildirim: z.strictObject({ onay: z.boolean().optional(), gorevBitti: z.boolean().optional() }).optional(),
});

const SinirlarSemasi = z.strictObject({
  genel: PozitifTam.optional(), claude: PozitifTam.optional(), codex: PozitifTam.optional(), agy: PozitifTam.optional(),
});

const KotaSemasi = z.strictObject({
  claude: z.strictObject({
    tasarrufEsigi: z.number().min(0).max(1).optional(),
    ofisDur: z.number().min(0).max(1).optional(),
    gunlukTavanUsd: z.number().positive().optional(),
  }).optional(),
  gorevTavani: z.record(BosDegil, z.strictObject({ maxTurns: PozitifTam, maxBudgetUsd: z.number().positive() })).optional(),
});

const KalkanSemasi = z.strictObject({
  varsayilan: AcikKapali.optional(),
  ekKomutlar: z.array(BosDegil).optional(),
  cikar: z.array(BosDegil).optional(),
  disMcp: z.array(BosDegil).optional(),
});

const YasamDongusuSemasi = z.strictObject({
  salonaOner: z.strictObject({ etkinlikYokGun: PozitifTam }).optional(),
  arsiveOner: z.strictObject({ etkinlikYokGun: PozitifTam }).optional(),
  cagirOner: z.strictObject({ pencereGun: PozitifTam }).optional(),
  geciciVarsayilanGun: PozitifTam.optional(),
  ertelemeGun: PozitifTam.optional(),
});

const HesapSemasi = z.strictObject({
  id: Kimlik, saglayici: SaglayiciSemasi, etiket: BosDegil.optional(), home: BosDegil,
  veriNotu: z.enum(['bilinmiyor', 'egitim-kapali']).optional(),
  chromeCihazi: ChromeCihaziSemasi.optional(),
});

export const KurumSemasi = z.strictObject({
  ad: z.string().min(1, 'Kurum adı boş olamaz'),
  takmaAd: BosDegil.optional(), renk: Renk.optional(), arsiv: z.boolean().optional(),
  prestijli: z.boolean().optional(), amblem: AmblemAnahtariSemasi.optional(),
  /** Kurum eşleme kartında bu kuruma önerilen proje kimlikleri; bir proje yalnız bir kurumda olabilir. */
  projeTohumlari: z.array(Kimlik).optional(),
  github: z.strictObject({ repolar: z.array(BosDegil).optional(), sahipler: z.array(BosDegil).optional() }).optional(),
});

const OdaSemasi = z.strictObject({
  id: Kimlik, ad: BosDegil, kurum: Kimlik.optional(), renk: Renk.optional(), tur: OdaTuruSemasi.optional(),
});

const CalistirPortSemasi = z.union([
  PortNo,
  z.strictObject({ tercih: PortNo, env: BosDegil.optional(), arg: BosDegil.optional() }),
]);

const CalistirProfilSemasi = z.strictObject({
  id: Kimlik, ad: BosDegil, komut: BosDegil, cwd: BosDegil.optional(), port: CalistirPortSemasi.optional(),
  hazir: z.strictObject({
    http: BosDegil.optional(), log: BosDegil.optional(), cikti: BosDegil.optional(), zamanAsimiSn: PozitifTam.optional(),
  }).optional(),
  onkosul: z.array(Kimlik).optional(), ac: BosDegil.optional(), kaynak: z.enum(['otomatik', 'elle']).optional(),
  // Telefondan (`/çalıştır`) onaysız başlatılabilir; varsayılan kapalı (beyaz liste yine uygulanır).
  uzaktanGuvenli: z.boolean().optional(),
});

const SorumluSemasi = z.strictObject({
  saglayici: SaglayiciSemasi,
  model: ModelDegeri.optional(),
  // Varsayılan düşünme derinliği; xhigh/max yalnız görevde elle seçilir.
  effort: z.enum(['low', 'medium', 'high']).optional(),
  hesap: Kimlik,
  erisim: ErisimProfiliSemasi.optional(),
  ayarlar: AyarlarKipi.optional(),
  kalkan: AcikKapali.optional(),
  kapaliMcp: z.array(BosDegil).optional(),
  // Varsayılan serbest, yalnız hesabında Chrome cihazı tanımlı Claude çalışanında etkili.
  tarayici: TarayiciKipiSemasi.optional(),
  zamanAsimiDk: PozitifTam.optional(),
  // M13: koşu başına ayrı git worktree (varsayılan kapalı).
  worktree: z.boolean().optional(),
});

export const ProjeSemasi = z.strictObject({
  kurum: Kimlik,
  yol: BosDegil.optional(),
  ad: BosDegil.optional(),
  takmaAd: BosDegil.optional(),
  hassas: z.boolean().optional(),
  durum: ProjeDurumuSemasi.optional(),
  geciciBitis: BosDegil.optional(),
  oda: Kimlik.optional(),
  port: z.number().int().min(1024).max(65535).optional(),
  repoId: BosDegil.nullable().optional(),
  sorumlu: SorumluSemasi.optional(),
  canli: z
    .strictObject({
      demo: Url.optional(),
      url: Url.optional(),
      coolify: z.strictObject({ panel: Kimlik, uuid: BosDegil.optional(), uygulama: BosDegil.optional() }).optional(),
    })
    .optional(),
  calistir: z.array(CalistirProfilSemasi).optional(),
});

const CalisanSemasi = z.strictObject({
  id: Kimlik,
  oda: Kimlik,
  rol: BosDegil,
  aciklama: BosDegil.optional(),
  tur: z.enum(['rol', 'yonetim', 'proje']).optional(),
  projeler: z.union([z.literal('tum-aktif'), z.array(Kimlik)]).optional(),
  saglayici: SaglayiciSemasi,
  model: ModelDegeri.optional(),
  // Varsayılan düşünme derinliği; xhigh/max yalnız görevde elle seçilir.
  effort: z.enum(['low', 'medium', 'high']).optional(),
  hesap: Kimlik,
  erisim: ErisimProfiliSemasi.optional(),
  ayarlar: AyarlarKipi.optional(),
  kalkan: AcikKapali.optional(),
  kapaliMcp: z.array(BosDegil).optional(),
  // Varsayılan serbest, yalnız hesabında Chrome cihazı tanımlı Claude çalışanında etkili.
  tarayici: TarayiciKipiSemasi.optional(),
  zamanAsimiDk: PozitifTam.optional(),
  // M13: koşu başına ayrı git worktree (varsayılan kapalı).
  worktree: z.boolean().optional(),
  // M13: yalnız tek MCP sunucusunu yükleyen koşu profili: blender (Codex, 3B Üretici), finans (Claude, Finans Çalışanı).
  mcpProfili: z.enum(['blender', 'finans']).optional(),
});

const OrtamlarSemasi = z.strictObject({
  coolify: z.array(z.strictObject({ id: Kimlik, kurum: Kimlik, url: Url, sir: BosDegil })).optional(),
});

const RutinSemasi = z.strictObject({
  id: Kimlik,
  her: z.enum(['gun', 'hafta', 'ay']),
  saat: Saat,
  gunu: z.number().int().min(0).max(31).optional(),
  calisan: Kimlik,
  etkin: z.boolean().optional(),
  telafi: z.enum(['sor', 'calistir', 'atla']).optional(),
  // Projeli rol çalışanının rutini bu projede çalışır; istem rutine özel iş tanımıdır.
  proje: Kimlik.optional(),
  istem: z.string().trim().min(1).max(2000).optional(),
  // Çalışanın teslimi bu ölçüte göre raporlaması; istem gibi onaylıdır.
  kabulOlcutu: z.string().trim().min(1).max(500).optional(),
  // Yalnız günlük rutinde: her N günde bir (sabit takvim ızgarası).
  aralikGun: z.number().int().min(2).max(30).optional(),
});

const CrmSemasi = z.strictObject({
  kaynak: Kimlik,
  tasiyici: z.enum(['admin-api', 'showcase-prisma-bridge']).optional(),
  url: Url.optional(),
  sir: BosDegil,
  yazmaVarsayilani: z.enum(['taslak', 'onayli']).optional(),
});

const GithubSemasi = z.strictObject({
  hesap: BosDegil,
  kapsam: z.array(z.enum(['owner', 'org', 'collaborator', 'contributions', 'forks'])).optional(),
  senkronSaat: PozitifTam.optional(),
  klonKoku: BosDegil.optional(),
  kullaniciDurumunuKoru: z.boolean().optional(),
});

const TelegramSemasi = z.strictObject({
  etkin: z.boolean().optional(),
  sir: BosDegil.optional(),
  sohbetSir: BosDegil.optional(),
  gelenKomutlar: z.boolean().optional(),
  // M13 (plan §21.4): `/çalıştır <proje>` için kullanıcının uzaktan başlatmaya açtığı tek profil (proje → profil).
  uzaktanCalistir: z.record(Kimlik, Kimlik).optional(),
  gunlukOzet: Saat.optional(),
  ozetBolumleri: z.enum(['kurum', 'duz']).optional(),
  dugmeYaniti: z.boolean().optional(),
  olaylar: z.array(TelegramOlayTuruSemasi).optional(),
});

const KisiselSemasi = z.strictObject({
  ilac: z
    .strictObject({
      etkin: z.boolean(),
      telegram: z.enum(['dugmeli', 'yalnizHatirlatma', 'kapali']).optional(),
      ertelemeDk: PozitifTam.optional(),
      enFazlaErteleme: z.number().int().nonnegative().optional(),
      gecerlilikDk: PozitifTam.optional(),
      macBildirimdeAd: z.boolean().optional(),
      kayitModunda: z.enum(['gonder', 'ertele']).optional(),
    })
    .optional(),
  takvim: z
    .strictObject({
      etkin: z.boolean(),
      ufukGun: PozitifTam.optional(),
      telegramVarsayilan: z.enum(['sayi', 'saat', 'baslik']).optional(),
      googleIstemciId: z.string().optional(),
    })
    .optional(),
  finans: z.strictObject({ etkin: z.boolean() }).optional(),
  notlar: z.strictObject({ etkin: z.boolean(), telegram: z.enum(['sayi', 'baslik']).optional() }).optional(),
  ilan: IlanAyariSemasi.optional(),
});

const OfisYamlHamSemasi = z.strictObject({
  surum: z.literal(OFIS_YAML_SURUM),
  ofis: OfisBilgiSemasi,
  sinirlar: SinirlarSemasi.optional(),
  kota: KotaSemasi.optional(),
  kalkan: KalkanSemasi.optional(),
  yasamDongusu: YasamDongusuSemasi.optional(),
  hesaplar: z.array(HesapSemasi).optional(),
  kurumlar: z.record(Kimlik, KurumSemasi),
  odalar: z.array(OdaSemasi).optional(),
  projeler: z.record(Kimlik, ProjeSemasi).optional(),
  calisanlar: z.array(CalisanSemasi).optional(),
  ortamlar: OrtamlarSemasi.optional(),
  rutinler: z.array(RutinSemasi).optional(),
  crm: CrmSemasi.optional(),
  finans: z.strictObject({ yenilemeDk: PozitifTam }).optional(),
  // Kalibrasyon formunun ön dolgusu (kayıtlı kalibrasyon yokken); fiyat yalnız kaydedilen kalibrasyondan türer.
  fiyat: z.strictObject({ kalibrasyonOnDolgu: KalibrasyonTaslagiSemasi }).optional(),
  vade: z.strictObject({ pencereGun: z.array(z.number().int().nonnegative()).min(1) }).optional(),
  github: GithubSemasi.optional(),
  yetenekler: z.strictObject({ yoklamaSaat: PozitifTam.optional(), otomatikUretimTesti: z.boolean().optional() }).optional(),
  simdi: z
    .strictObject({ psGorunurSn: PozitifTam.optional(), psArkaPlanSn: PozitifTam.optional(), deployAktifSn: PozitifTam.optional() })
    .optional(),
  gm: z.strictObject({ planOnayi: z.boolean().optional() }).optional(),
  // M13 (plan §6.4): Blender MCP sunucusu; yalnız `mcpProfili: blender` koşusuna `-c` ile verilir.
  codex: z.strictObject({
    blenderMcp: z.strictObject({ komut: BosDegil, argumanlar: z.array(BosDegil).max(32).optional() }).optional(),
  }).optional(),
  telegram: TelegramSemasi.optional(),
  kisisel: KisiselSemasi.optional(),
  // v4 §27.2: abonelikler (iş kurumları dahil) kasadadır; bu bayrak kasayı kişisel modülsüz de açar.
  abonelik: z.strictObject({ etkin: z.boolean() }).optional(),
  // Meanval Cep (mobil-uygulama §13): röle köprüsü; etkinken host boşta kapanmaz.
  mobil: MobilYamlSemasi.optional(),
});

export const OfisYamlSemasi = OfisYamlHamSemasi.superRefine(caprazReferansDenetle);

export type OfisYaml = z.infer<typeof OfisYamlHamSemasi>;
export type ProjeDurumu = z.infer<typeof ProjeDurumuSemasi>;
export type KurumTanimi = z.infer<typeof KurumSemasi>;
export type ProjeTanimi = z.infer<typeof ProjeSemasi>;
export type TelegramOlayTuru = z.infer<typeof TelegramOlayTuruSemasi>;
