// Bağlantılar sekmesinin durum ve hata metinleri. Ham host kodu ekranda görünmez.
import type {
  BaglantiDurumSonucu, BaglantiEslemeDurumSonucu, MobilEslemeDurumSonucu, MobilHataKodu, MobilKopruDurumu,
} from '@ofis/contracts';
import { hataMetni, type Sonuc } from '../../durum/istemci.js';

type Telegram = BaglantiDurumSonucu['telegram'];
type AnahtarDurumu = BaglantiDurumSonucu['coolify'][number]['okuma'];

export const KAYIT_MODU_KAPALI = 'Bağlantılar kayıt modunda kapalı.';

export const YAPILANDIRMA_IPUCU: Record<Exclude<Telegram['yapilandirma'], 'etkin'>, string> = {
  yok: 'ofis.yaml içinde telegram bloğu etkin değil; komutlar ve bildirimler çalışmaz.',
  kapali: 'ofis.yaml içinde telegram bloğu etkin değil; komutlar ve bildirimler çalışmaz.',
  eksik: 'ofis.yaml telegram bloğunda sir ve sohbetSir adları yok; dinleme ve bildirimler açılmaz. '
    + 'sir: ofis.telegram.bot ve sohbetSir: ofis.telegram.sohbet ekle.',
};

export function botMetni(t: Pick<Telegram, 'bot' | 'botAdi'>): string {
  if (t.bot === 'var') return t.botAdi === null ? 'Bot anahtarı kayıtlı' : `@${t.botAdi}`;
  return t.bot === 'gecersiz' ? 'Kayıtlı bot anahtarı geçersiz' : 'Bot anahtarı yok';
}

export function sohbetMetni(t: Pick<Telegram, 'sohbet' | 'sohbetEtiketi'>): string {
  if (t.sohbet === 'var') return t.sohbetEtiketi === null ? 'Sohbet kayıtlı' : `Sohbet ${t.sohbetEtiketi}`;
  return t.sohbet === 'gecersiz' ? 'Kayıtlı sohbet kimliği geçersiz' : 'Sohbet eşlenmedi';
}

export const PIN: Record<Telegram['pin'], string> = { var: 'PIN belirlendi', yok: 'PIN belirlenmedi' };

export const DINLEME: Record<Telegram['dinleme'], string> = {
  kapali: 'Gelen mesaj dinlenmiyor',
  dinliyor: 'Gelen mesajlar dinleniyor',
  hatali: 'Gelen mesaj dinlemesi hata veriyor',
};

export const OTURUM: Record<Telegram['oturum'], string> = {
  acik: 'Telefon oturumu açık',
  kapali: 'Telefon oturumu kapalı',
  kilitli: 'Telefon oturumu kilitli (çok fazla yanlış PIN)',
};

export const ANAHTAR: Record<AnahtarDurumu, string> = {
  var: 'Kayıtlı',
  yok: 'Yok',
  gecersiz: 'Kayıtlı ama geçersiz',
};

export const ESLEME_SONUCU: Record<Exclude<BaglantiEslemeDurumSonucu['durum'], 'bekliyor' | 'eslendi'>, string> = {
  suresi_doldu: 'Eşleme kodunun süresi doldu; yeniden başlat.',
  iptal: 'Eşleme iptal edildi.',
  hata: 'Eşleme tamamlanamadı; yeniden dene.',
};

export const ESLEME_NOTU = 'Bildirim politikası kartı yeni sohbet için yeniden kabul ister (Teslim sekmesi).';
export const PIN_ACIKLAMA = 'Telefonda /giris <PIN> ile oturum açılır; 5 yanlış denemede 15 dakika kilitlenir.';
export const YAZMA_NOTU = 'Yazma anahtarı deploy/yeniden başlatma içindir.';
export const BOS_PANEL = 'ofis.yaml içinde Coolify paneli tanımlı değil.';
export const TOKEN_BICIMI = 'Token biçimi geçersiz.';
export const PIN_BICIMI = 'PIN 4-12 haneli rakam olmalı.';
export const PIN_UYUSMUYOR = 'PIN ve tekrarı uyuşmuyor.';

// Host mesajından daha açık karşılık gereken kodlar; diğerlerinde hataMetni host mesajını gösterir.
const HATA: Readonly<Record<string, string>> = {
  kayit_modu: KAYIT_MODU_KAPALI,
  gecersiz_bicim: TOKEN_BICIMI,
  telegram_reddetti: 'Telegram bu bot anahtarını reddetti; BotFather’dan aldığın anahtarı kontrol et.',
  telegram_erisilemedi: 'Telegram’a ulaşılamadı; bağlantıyı kontrol edip yeniden dene.',
  keychain_yazilamadi: 'Anahtar Keychain’e yazılamadı.',
  bot_yok: 'Önce bot anahtarını kaydet.',
  esleme_suruyor: 'Süren bir eşleme var; önce onu bitir ya da iptal et.',
  dinleyici_mesgul: 'Telegram dinleyicisi meşgul; biraz sonra yeniden dene.',
  coolify_reddetti: 'Coolify paneli bu anahtarı reddetti.',
  coolify_erisilemedi: 'Coolify paneline ulaşılamadı.',
};

export function baglantiHataMetni(s: { kod: string; mesaj: string }): string {
  return Object.hasOwn(HATA, s.kod) ? (HATA[s.kod] ?? hataMetni(s)) : hataMetni(s);
}

/** Form gönderiminin ekrana yansıyan sonucu; null → eski revizyon, yok say. */
export type FormSonucu = { ok: boolean; metin: string } | null;

export function formSonucu<T>(s: Sonuc<T> | null, basari: (v: T) => string): FormSonucu {
  if (s === null) return null;
  return s.ok ? { ok: true, metin: basari(s.veri) } : { ok: false, metin: baglantiHataMetni(s) };
}

/** Kalan süre "d:ss". */
export function kalanMetni(sonGecerlilik: number, simdi: number): string {
  const sn = Math.max(0, Math.ceil((sonGecerlilik - simdi) / 1000));
  return `${Math.floor(sn / 60)}:${String(sn % 60).padStart(2, '0')}`;
}

// Hazırlık görünümü: grup adları, hal etiketleri ve sonraki adım metinleri.
export const GRUP_ADI = {
  mesajlasma: 'Mesajlaşma',
  sunucular: 'Sunucular',
  takvim: 'Takvim',
  diger: 'Diğer',
} as const;

export const ADIM = {
  botGir: 'Bot anahtarını gir',
  botYenile: 'Bot anahtarını yenile',
  onceBot: 'Önce bot anahtarı',
  eslemeyeGit: 'Telefonu eşlemeye git',
  eslemeYenile: 'Eşlemeyi yenile',
  pinGit: 'PIN belirlemeye git',
  okumaEkle: 'Okuma anahtarı ekle',
  okumaYenile: 'Okuma anahtarını yenile',
  takvimAc: 'Kişisel sekmesinde aç',
  showcaseOkuma: 'Okuma anahtarını ekle',
} as const;

export const HAZIRLIK_BASLIK = 'Hazırlık özeti';
export const SIRADAKI_ADIMLAR = 'Sıradaki adımlar';
export const SISTEM_HAZIR = 'Sistem hazır';
export const GRUP_ETKIN_DEGIL = 'Etkin değil';
export const TAKVIM_OKUNAMADI = 'Takvim durumu okunamadı.';
export const TAKVIM_DENENMEDI = 'Henüz denenmedi';
export const SHOWCASE_ANAHTAR_OKUNAMADI = 'Keychain okunamadı';
export const SHOWCASE_OKUNAMADI = 'Durum okunamadı.';
export const SHOWCASE_KAPALI = 'ofis.yaml içinde crm adresi tanımlı değil.';
export const SHOWCASE_KOMUT = 'node tools/showcase-token.mjs';

// --- Telefon (Meanval Cep) kartı ---
export const TELEFON = {
  baslik: 'Telefon (Meanval)',
  yukleniyor: 'Telefon durumu okunuyor…',
  okunamadi: 'Telefon durumu okunamadı.',
  kapaliIpucu: 'Telefon uygulaması (Meanval) kapalı. ofis.yaml içinde mobil.etkin: true ve roleUrl gerekli.',
  anahtarYokIpucu: 'Önce Mac anahtarını hazırla; röle bu anahtarla Mac’i tanır.',
  roleBekleniyorIpucu: 'Röle bağlantısı bekleniyor; eşleme röle bağlanınca başlatılabilir.',
  iptalIpucu: 'Eşli telefon iptal edildi; yeni bir telefon eşleyebilirsin.',
  role: 'Röle',
  roleYok: 'Tanımlı değil',
  kopru: 'Köprü',
  cihaz: 'Eşli cihaz',
  cihazYok: 'Eşli telefon yok',
  eslendi: 'Eşlendi',
  push: 'Bildirim',
  pushVar: 'Bildirim aboneliği var',
  pushYok: 'Bildirim aboneliği yok',
  bekleyen: 'Röleye gidecek',
  sonBaglanti: 'Son bağlantı',
  anahtarBaslik: 'Mac anahtarı',
  anahtarAciklama: 'Rölenin ROLE_MAC_ANAHTARI değeri.',
  anahtarHazirla: 'Mac anahtarını hazırla',
  anahtarHazir: 'Mac anahtarı hazır.',
  esleBaslik: 'Telefonu eşle',
  esle: 'Telefonu eşle',
  yenidenBaslat: 'Yeniden başlat',
  yenidenEslemeUyarisi: 'Yeni telefon eşlenince eski cihaz iptal edilir.',
  qrYonerge: 'Telefonun kamerasıyla QR kodu okut; bağlantı Chrome’da açılır.',
  vazgec: 'Vazgeç',
  sasBaslik: 'Doğrulama sayısı',
  sasYonerge: 'Telefonda da aynı sayı görünüyorsa onayla.',
  sasBekleniyor: 'Telefon katıldığında burada 6 haneli doğrulama sayısı görünür.',
  onayla: 'Eşleşiyor, onayla',
  eslesmiyor: 'Eşleşmiyor, iptal',
  eslesti: 'Telefon eşlendi.',
  iptalEt: 'Cihazı iptal et',
  iptalBaslik: 'Telefon iptal edilsin mi?',
  iptalAciklama: 'Telefonun röle ve Mac erişimi hemen kesilir; bekleyen işler silinir.',
  iptalOnay: 'İptal et',
  iptalVazgec: 'Vazgeç',
  iptalEdildi: 'Telefon iptal edildi.',
  kayitModuBaslik: 'Telefon',
  kayitModuIpucu: 'Kayıt modunda yalnız telefon iptali açık.',
} as const;

export const QR = {
  etiket: 'Telefon eşleme QR kodu',
  kopyala: 'Bağlantıyı kopyala',
  kopyalandi: 'Bağlantı kopyalandı.',
  uyari: 'Yalnız kendi telefonunda aç; bu bağlantı tek kullanımlık eşleme kodu içerir.',
} as const;

export const KOPRU_ETIKETI: Readonly<Record<MobilKopruDurumu, string>> = {
  kapali: 'Kapalı',
  anahtar_yok: 'Anahtar yok',
  baglaniyor: 'Bağlanıyor',
  dogrulaniyor: 'Doğrulanıyor',
  bosaltiyor: 'Kuyruk boşaltılıyor',
  canli: 'Canlı',
  bekliyor: 'Yeniden denenecek',
};

/** Eşlemenin bitiş sonuçları (tamam dışı). */
export const TELEFON_ESLEME_SONUCU: Readonly<Record<Extract<MobilEslemeDurumSonucu['durum'], 'reddedildi' | 'suresi_doldu' | 'iptal'>, string>> = {
  suresi_doldu: 'Eşleme süresi doldu; yeniden başlat.',
  reddedildi: 'Eşleme reddedildi; yeniden başlat.',
  iptal: 'Eşleme iptal edildi.',
};

export const MOBIL_HATA: Readonly<Record<MobilHataKodu, string>> = {
  mobil_kapali: 'Telefon uygulaması (Meanval) kapalı; ofis.yaml içinde mobil.etkin: true gerekli.',
  anahtar_yok: 'Mac anahtarı yok; önce anahtarı hazırla.',
  role_bagli_degil: 'Röleye bağlı değil; röle adresini ve ROLE_MAC_ANAHTARI değerini kontrol et.',
  esleme_suruyor: 'Süren bir telefon eşlemesi var; önce onu bitir ya da iptal et.',
  esleme_yok: 'Eşleme bulunamadı ya da süresi geçti; yeniden başlat.',
  sas_uyusmuyor: 'Doğrulama sayısı uyuşmuyor; eşleme onaylanmadı.',
  keychain_yazilamadi: 'Mac anahtarı Keychain’e yazılamadı.',
  kayit_modu: 'Kayıt modunda bu işlem kapalı.',
  cihaz_yok: 'Eşli telefon yok.',
};

export const TELEFON_ADIM = {
  anahtar: 'Mac anahtarını hazırla',
  esle: 'Telefondaki Meanval’ı eşle',
} as const;
