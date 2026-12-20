// ÇALIŞTIR sözleşmeleri (plan §5, §10.3 `proc`, §22.4 Klonla ve çalıştır).
import { z } from 'zod';

const Kimlik = z.string().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const PortNo = z.int().min(1).max(65535);
const EnvAdi = z.string().max(64).regex(/^[A-Z_][A-Z0-9_]*$/);

export const PROC_DURUMLARI = ['basliyor', 'hazir', 'saglikli', 'yanitsiz', 'durdu', 'coktu', 'sahipsiz'] as const;
export const ProcDurumSemasi = z.enum(PROC_DURUMLARI);
/** Süreç bitmiş sayılan durumlar. */
export const BITMIS_PROC_DURUMLARI: ReadonlySet<ProcDurum> = new Set(['durdu', 'coktu']);

/** Profilin nasıl çalıştığı: durdurma yolu buna bağlıdır (docker'da `compose stop`). */
export const ProfilTuruSemasi = z.enum(['betik', 'docker-compose', 'docker-imaj', 'elle']);

export const CalistirProfiliSemasi = z.strictObject({
  id: Kimlik,
  ad: z.string().min(1).max(200),
  /** Login kabuğunda çalışır; `{PORT}` yer tutucusu atanan portla değişir. */
  komut: z.string().min(1).max(2000),
  /** Proje köküne göre göreli. */
  cwd: z.string().min(1).max(500).optional(),
  port: z.strictObject({
    tercih: PortNo,
    env: EnvAdi.optional(),
    arg: z.string().min(1).max(32).regex(/^-{1,2}[a-z][a-z-]*$/).optional(),
    /** Port dosyada sabit (compose): çakışmada kaydırılmaz. */
    sabit: z.boolean().optional(),
  }).optional(),
  hazir: z.strictObject({
    http: z.string().max(500).regex(/^\//).optional(),
    log: z.string().min(1).max(200).optional(),
    zamanAsimiSn: z.int().min(1).max(3600).optional(),
  }).optional(),
  onkosul: z.array(Kimlik).max(10).optional(),
  ac: z.string().max(500).regex(/^\//).optional(),
  kaynak: z.enum(['otomatik', 'elle']),
  tur: ProfilTuruSemasi,
  /** Kartta gösterilecek bilgi notu (örn. bun yok → npm). */
  not: z.string().max(300).optional(),
});

export const PaketYoneticisiSemasi = z.enum(['pnpm', 'npm', 'yarn']);

export const PortCakismasiSemasi = z.strictObject({
  port: PortNo,
  sahip: z.enum(['ofis', 'yabanci']),
  procId: z.uuid().optional(),
  pid: z.int().positive().optional(),
  /** Yalnız yürütülebilir dosya adı (tam komut satırı tutulmaz; sır minimizasyonu). */
  komut: z.string().max(100).optional(),
});

export const ProcDurumuSemasi = z.strictObject({
  procId: z.uuid(),
  projeId: Kimlik,
  profilId: Kimlik,
  durum: ProcDurumSemasi,
  /** Atanan port (yoksa null). */
  atananPort: PortNo.nullable(),
  /** UI'nın göstereceği port: gerçekten dinlenen (lsof), bilinmiyorsa atanan. */
  port: PortNo.nullable(),
  dinlenenPortlar: z.array(PortNo).max(32),
  baslangic: z.int().nonnegative(),
  bitis: z.int().nonnegative().nullable(),
  cikisKodu: z.int().nullable(),
  cakismalar: z.array(PortCakismasiSemasi).max(16).optional(),
});

export const CalistirProfillerParamsSemasi = z.strictObject({ projeId: Kimlik, yenidenAlgila: z.boolean().optional() });
export const CalistirProfillerSonucuSemasi = z.strictObject({
  projeId: Kimlik,
  paketYoneticisi: PaketYoneticisiSemasi.nullable(),
  profiller: z.array(CalistirProfiliSemasi).max(64),
  uyarilar: z.array(z.string().max(300)).max(32),
  surecler: z.array(ProcDurumuSemasi).max(64),
  algilanmaZamani: z.int().nonnegative(),
});

export const CalistirBaslatParamsSemasi = z.strictObject({ projeId: Kimlik, profilId: Kimlik });
export const CalistirProcParamsSemasi = z.strictObject({ procId: z.uuid() });
export const CalistirLogParamsSemasi = z.strictObject({
  procId: z.uuid(),
  satir: z.int().min(1).max(1000).optional(),
});
export const CalistirLogSonucuSemasi = z.strictObject({
  procId: z.uuid(),
  satirlar: z.array(z.string()).max(1000),
  /** Okuma penceresi dosyanın başına ulaşmadı. */
  kesik: z.boolean(),
});

/** `owner/ad` — gh repo kimliği; '-' ile başlayamaz (argüman enjeksiyonu). */
export const RepoKimligiSemasi = z.string().max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/)
  .refine(r => !r.endsWith('/.') && !r.endsWith('/..'), 'Geçersiz repo adı');

export const RepoKlonlaCalistirParamsSemasi = z.strictObject({
  projeId: Kimlik,
  repo: RepoKimligiSemasi,
  /** Çakışmada kullanıcının seçtiği yeni klasör adı. */
  hedefAd: z.string().min(1).max(100).regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/).optional(),
  profilId: Kimlik.optional(),
});

export const KlonCalistirDurumuSemasi = z.enum([
  'calisiyor', 'kurulum_gerekli', 'profil_yok', 'cakisma', 'klon_hatasi', 'calistirma_hatasi',
]);
export const RepoKlonlaCalistirSonucuSemasi = z.strictObject({
  durum: KlonCalistirDurumuSemasi,
  /** Klon/yerel yol (çakışmada çakışan yol). */
  yerelYol: z.string().max(1000).nullable(),
  /** Bu çağrıda yeni klon yapıldı mı (false → mevcut aynı repo kullanıldı). */
  yeniKlon: z.boolean(),
  oneriAd: z.string().max(100).optional(),
  /** Çakışma nedeni (masaüstünde Türkçe metne çevrilir). */
  cakismaNedeni: z.enum(['baska_repo', 'gitsiz', 'dosya', 'takma_ad_dogrulanamadi']).optional(),
  proc: ProcDurumuSemasi.optional(),
  kurulum: z.strictObject({ komut: z.string().max(200), nedenler: z.array(z.string().max(200)).max(8) }).optional(),
  hata: z.string().max(500).optional(),
});

/** M13 (plan §5.2): docker compose gerçek port eşlemesi (`docker compose ps`, salt okuma). */
export const ComposePortEslemesiSemasi = z.strictObject({
  servis: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  hedefPort: PortNo,
  yayinPort: PortNo.nullable(),
  protokol: z.enum(['tcp', 'udp']),
  /** Dosyada yazan yayın portuyla aynı mı (null: dosyada yok). */
  dosyaylaAyni: z.boolean().nullable(),
});
export const CalistirComposePortlariParamsSemasi = z.strictObject({ procId: z.uuid() });
export const CalistirComposePortlariSonucuSemasi = z.strictObject({
  procId: z.uuid(),
  durum: z.enum(['okundu', 'compose_degil', 'okunamadi']),
  eslemeler: z.array(ComposePortEslemesiSemasi).max(128),
  observedAt: z.int().nonnegative(),
});

export type ProcDurum = z.infer<typeof ProcDurumSemasi>;
export type ComposePortEslemesi = z.infer<typeof ComposePortEslemesiSemasi>;
export type CalistirComposePortlariSonucu = z.infer<typeof CalistirComposePortlariSonucuSemasi>;
export type ProfilTuru = z.infer<typeof ProfilTuruSemasi>;
export type CalistirProfili = z.infer<typeof CalistirProfiliSemasi>;
export type PaketYoneticisi = z.infer<typeof PaketYoneticisiSemasi>;
export type PortCakismasi = z.infer<typeof PortCakismasiSemasi>;
export type ProcDurumu = z.infer<typeof ProcDurumuSemasi>;
export type CalistirProfillerSonucu = z.infer<typeof CalistirProfillerSonucuSemasi>;
export type CalistirLogSonucu = z.infer<typeof CalistirLogSonucuSemasi>;
export type RepoKlonlaCalistirParams = z.infer<typeof RepoKlonlaCalistirParamsSemasi>;
export type RepoKlonlaCalistirSonucu = z.infer<typeof RepoKlonlaCalistirSonucuSemasi>;
