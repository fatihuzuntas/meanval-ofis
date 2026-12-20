// Dış YAML düzenlemelerini serbest ve onay gerektiren değişikliklere ayırır (plan §8.4, v4 §26.1).
import { MUSTERI_FINANSI_KURUMU, type OfisYaml } from '@ofis/contracts';
import { coolifyBagiOnayi } from './coolifyOnayi.js';
import { etkinDegerleriCoz, type FarkYolu } from './etkinDeger.js';
import { ilanOnayi } from './ilanOnayi.js';
import { tarayiciOnayi } from './tarayiciOnayi.js';

export type { FarkYolu };

export type DegisiklikKategorisi =
  | 'sir_hedefi'
  | 'kanal_degisikligi'
  | 'kisisel_modul'
  | 'gizlilik_gevsetme'
  | 'kalkan_gevsetme'
  | 'yetki_genisletme'
  | 'kurum_siniri'
  | 'genel';

export type Degisiklik = {
  yol: FarkYolu;
  kategori: DegisiklikKategorisi;
  onceki: unknown;
  sonraki: unknown;
  aciklama: string;
};

export type FarkSonucu = {
  serbest: Degisiklik[];
  onayGerekli: Degisiklik[];
};

type HamFark = {
  yol: FarkYolu;
  onceki: unknown;
  sonraki: unknown;
};

const ILAC_TELEGRAM_DERECESI: Readonly<Record<string, number>> = {
  kapali: 0,
  yalnizHatirlatma: 1,
  dugmeli: 2,
};

const TAKVIM_TELEGRAM_DERECESI: Readonly<Record<string, number>> = {
  sayi: 0,
  saat: 1,
  baslik: 2,
};

const ERISIM_DERECESI: Readonly<Record<string, number>> = {
  aracsiz: 0,
  'salt-okunur': 1,
  tam: 2,
};

const RUTIN_ACIKLAMALARI: Readonly<Record<string, string>> = {
  etkin: 'Rutin etkinleştirildi',
  her: 'Rutin sıklığı değiştirildi',
  saat: 'Rutin saati değiştirildi',
  gunu: 'Rutin günü değiştirildi',
  calisan: 'Rutinin çalışanı değiştirildi',
  telafi: 'Rutinin kaçan çalıştırma davranışı değiştirildi',
  istem: 'Rutin talimatı değiştirildi',
  proje: 'Rutinin hedef projesi değiştirildi',
  aralikGun: 'Rutin gün aralığı değiştirildi',
  kabulOlcutu: 'Rutin kabul ölçütü değiştirildi',
};

export function yolMetni(yol: FarkYolu): string {
  return yol.map((p) => String(p)).join('.');
}

function duzNesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}

function esitMi(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => esitMi(v, b[i]));
  }
  if (duzNesneMi(a) && duzNesneMi(b)) {
    const aAnahtar = Object.keys(a).filter((k) => a[k] !== undefined);
    const bAnahtar = Object.keys(b).filter((k) => b[k] !== undefined);
    if (aAnahtar.length !== bAnahtar.length) return false;
    return aAnahtar.every((k) => esitMi(a[k], b[k]));
  }
  return false;
}

function idDizisiYoluMu(yol: FarkYolu): boolean {
  if (yol.length === 1) return yol[0] === 'hesaplar' || yol[0] === 'odalar' || yol[0] === 'calisanlar' || yol[0] === 'rutinler';
  if (yol.length === 2 && yol[0] === 'ortamlar' && yol[1] === 'coolify') return true;
  return yol.length === 3 && ((yol[0] === 'projeler' && yol[2] === 'calistir') || (yol[0] === 'kisisel' && yol[1] === 'ilan' && yol[2] === 'sirketler'));
}

function kumeListeYoluMu(yol: FarkYolu): boolean {
  if (yol.length === 2 && yol[0] === 'telegram' && yol[1] === 'olaylar') return true;
  if (yol.length === 2 && yol[0] === 'kalkan') return yol[1] === 'ekKomutlar' || yol[1] === 'cikar' || yol[1] === 'disMcp';
  if (yol.length === 3 && ((yol[0] === 'calisanlar' && yol[2] === 'kapaliMcp') || (yol[0] === 'kisisel' && yol[1] === 'ilan' && yol[2] === 'kaynaklar'))) return true;
  return yol.length === 4 && yol[0] === 'projeler' && yol[2] === 'sorumlu' && yol[3] === 'kapaliMcp';
}

function idDizisiHaritaya(dizi: unknown): Map<string, Record<string, unknown>> {
  const harita = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(dizi)) return harita;
  for (const oge of dizi) {
    if (duzNesneMi(oge) && typeof oge.id === 'string') {
      harita.set(oge.id, oge);
    }
  }
  return harita;
}

function hamFarklariTopla(yol: FarkYolu, eski: unknown, yeni: unknown, cikti: HamFark[]): void {
  if (esitMi(eski, yeni)) return;

  if (kumeListeYoluMu(yol)) {
    cikti.push({ yol, onceki: eski, sonraki: yeni });
    return;
  }

  if (idDizisiYoluMu(yol)) {
    const eskiHarita = idDizisiHaritaya(eski);
    const yeniHarita = idDizisiHaritaya(yeni);
    const tumIdler = new Set([...eskiHarita.keys(), ...yeniHarita.keys()]);
    for (const id of tumIdler) {
      const eOge = eskiHarita.get(id);
      const yOge = yeniHarita.get(id);
      // Rutin bütün olarak eklenir ya da silinir; alan farkı yalnız var olan rutinde açılır.
      if (yol[0] === 'rutinler' && (!eOge || !yOge)) {
        cikti.push({ yol: [...yol, id], onceki: eOge, sonraki: yOge });
        continue;
      }
      // Kimlikli dizilere eklenen veya kimliği değişen öğenin alt alanları tek tek farka açılır.
      hamFarklariTopla([...yol, id], eOge, yOge, cikti);
    }
    return;
  }

  if (duzNesneMi(eski) && duzNesneMi(yeni)) {
    const anahtarlar = new Set([...Object.keys(eski), ...Object.keys(yeni)]);
    for (const anahtar of anahtarlar) {
      hamFarklariTopla([...yol, anahtar], eski[anahtar], yeni[anahtar], cikti);
    }
    return;
  }

  if (eski === undefined && duzNesneMi(yeni)) {
    const anahtarlar = Object.keys(yeni).filter((k) => yeni[k] !== undefined);
    if (anahtarlar.length > 0) {
      for (const anahtar of anahtarlar) {
        hamFarklariTopla([...yol, anahtar], undefined, yeni[anahtar], cikti);
      }
      return;
    }
  }

  if (yeni === undefined && duzNesneMi(eski)) {
    const anahtarlar = Object.keys(eski).filter((k) => eski[k] !== undefined);
    if (anahtarlar.length > 0) {
      for (const anahtar of anahtarlar) {
        hamFarklariTopla([...yol, anahtar], eski[anahtar], undefined, cikti);
      }
      return;
    }
  }

  cikti.push({ yol, onceki: eski, sonraki: yeni });
}

function dizgeDizisi(deger: unknown): string[] {
  return Array.isArray(deger) ? deger.filter((x): x is string => typeof x === 'string') : [];
}

function eklenenOgeler(onceki: unknown, sonraki: unknown): string[] {
  const eskiKume = new Set(dizgeDizisi(onceki));
  return dizgeDizisi(sonraki).filter((x) => !eskiKume.has(x));
}

function cikarilanOgeler(onceki: unknown, sonraki: unknown): string[] {
  const yeniKume = new Set(dizgeDizisi(sonraki));
  return dizgeDizisi(onceki).filter((x) => !yeniKume.has(x));
}

function yolEsit(yol: FarkYolu, ...beklenen: readonly (string | number)[]): boolean {
  return yol.length === beklenen.length && yol.every((p, i) => p === beklenen[i]);
}

function farkiDegerlendir(fark: HamFark): { onay: boolean; degisiklik: Degisiklik } {
  const { yol, onceki, sonraki } = fark;
  const yap = (
    onay: boolean,
    kategori: DegisiklikKategorisi,
    aciklama: string,
  ): { onay: boolean; degisiklik: Degisiklik } => ({
    onay,
    degisiklik: { yol, kategori, onceki, sonraki, aciklama },
  });

  // 1. Sır gönderilen hedefler
  if (yolEsit(yol, 'telegram', 'sir') || yolEsit(yol, 'telegram', 'sohbetSir')) {
    if (sonraki !== undefined) return yap(true, 'sir_hedefi', 'Telegram sır hedefi değiştirildi');
  }
  if (
    yol.length === 2 &&
    yol[0] === 'crm' &&
    (yol[1] === 'kaynak' || yol[1] === 'tasiyici' || yol[1] === 'url' || yol[1] === 'sir')
  ) {
    if (sonraki !== undefined) return yap(true, 'sir_hedefi', 'CRM/Showcase bağlantı veya sır hedefi değiştirildi');
  }
  if (yol.length === 4 && yol[0] === 'ortamlar' && yol[1] === 'coolify' && (yol[3] === 'url' || yol[3] === 'sir')) {
    if (sonraki !== undefined) return yap(true, 'sir_hedefi', 'Coolify panel URL veya sır hedefi değiştirildi');
  }
  if (yolEsit(yol, 'kisisel', 'takvim', 'googleIstemciId') && typeof sonraki === 'string' && sonraki.length > 0) {
    return yap(true, 'sir_hedefi', 'Google Takvim OAuth istemci hedefi değiştirildi');
  }
  if (yolEsit(yol, 'mobil', 'roleUrl') && sonraki !== undefined) {
    return yap(true, 'sir_hedefi', 'Telefon (Meanval) röle adresi değiştirildi');
  }

  // 2. Bildirim kanalı ekleme / açma
  if (yolEsit(yol, 'telegram', 'etkin') && onceki !== true && sonraki === true) {
    return yap(true, 'kanal_degisikligi', 'Telegram bildirim kanalı etkinleştirildi');
  }
  if (yolEsit(yol, 'mobil', 'etkin') && onceki !== true && sonraki === true) {
    return yap(true, 'kanal_degisikligi', 'Telefon (Meanval) köprüsü etkinleştirildi');
  }
  if (yolEsit(yol, 'telegram', 'dugmeYaniti') && onceki !== true && sonraki === true) {
    return yap(true, 'kanal_degisikligi', 'Telegram düğme yanıtı kanalı açıldı');
  }
  if (yolEsit(yol, 'telegram', 'gelenKomutlar') && onceki !== true && sonraki === true) {
    return yap(true, 'kanal_degisikligi', 'Telegram gelen komut kanalı açıldı');
  }
  if (yolEsit(yol, 'telegram', 'olaylar')) {
    const eklenen = eklenenOgeler(onceki, sonraki);
    if (eklenen.length > 0) {
      return yap(true, 'kanal_degisikligi', `Telegram olay listesine yeni tür eklendi: ${eklenen.join(', ')}`);
    }
  }
  if (yolEsit(yol, 'kisisel', 'ilac', 'telegram')) {
    const eskiD = typeof onceki === 'string' ? (ILAC_TELEGRAM_DERECESI[onceki] ?? 0) : 0;
    const yeniD = typeof sonraki === 'string' ? (ILAC_TELEGRAM_DERECESI[sonraki] ?? 0) : 0;
    if (yeniD > eskiD) return yap(true, 'kanal_degisikligi', 'İlaç hatırlatma Telegram kanalı genişletildi');
  }

  // 3. Kişisel modül açma
  if (yol.length === 3 && yol[0] === 'kisisel' && yol[2] === 'etkin' && onceki !== true && sonraki === true) {
    return yap(true, 'kisisel_modul', `Kişisel modül etkinleştirildi: ${yolMetni(yol)}`);
  }

  // 4. Gizliliği gevşetme
  if (yolEsit(yol, 'kisisel', 'takvim', 'telegramVarsayilan')) {
    const eskiD = typeof onceki === 'string' ? (TAKVIM_TELEGRAM_DERECESI[onceki] ?? 1) : 1;
    const yeniD = typeof sonraki === 'string' ? (TAKVIM_TELEGRAM_DERECESI[sonraki] ?? 1) : 1;
    if (yeniD > eskiD) return yap(true, 'gizlilik_gevsetme', 'Takvim Telegram gizlilik düzeyi gevşetildi');
  }
  if (yolEsit(yol, 'kisisel', 'notlar', 'telegram') && sonraki === 'baslik' && onceki !== 'baslik') {
    return yap(true, 'gizlilik_gevsetme', 'Notlar Telegram çıktısı başlık göstermeye açıldı');
  }
  if (yolEsit(yol, 'kisisel', 'ilac', 'macBildirimdeAd') && onceki !== true && sonraki === true) {
    return yap(true, 'gizlilik_gevsetme', 'Mac bildiriminde ilaç adı gösterimi açıldı');
  }
  if (yol.length === 3 && yol[0] === 'kisisel' && yol[2] === 'kayitModunda' && onceki === 'ertele' && sonraki === 'gonder') {
    return yap(true, 'gizlilik_gevsetme', 'Kayıt modunda bildirim davranışı ertele yerine gönder olarak gevşetildi');
  }
  if (yol.length === 3 && yol[0] === 'projeler' && yol[2] === 'hassas' && onceki === true && sonraki === false) {
    return yap(true, 'gizlilik_gevsetme', 'Proje hassas işareti kaldırıldı');
  }

  // 5. Kalkanı gevşetme (§8.4)
  const kalkanYolu =
    yolEsit(yol, 'kalkan', 'varsayilan') ||
    (yol.length === 3 && yol[0] === 'calisanlar' && yol[2] === 'kalkan') ||
    (yol.length === 4 && yol[0] === 'projeler' && yol[2] === 'sorumlu' && yol[3] === 'kalkan');
  if (kalkanYolu && onceki !== 'kapali' && sonraki === 'kapali') {
    return yap(true, 'kalkan_gevsetme', 'Dış eylem kalkanı kapatıldı');
  }
  if (yolEsit(yol, 'kalkan', 'ekKomutlar')) {
    const cikarilan = cikarilanOgeler(onceki, sonraki);
    if (cikarilan.length > 0) return yap(true, 'kalkan_gevsetme', `Kalkan ek komut kuralı çıkarıldı: ${cikarilan.join(', ')}`);
  }
  if (yolEsit(yol, 'kalkan', 'cikar')) {
    const eklenen = eklenenOgeler(onceki, sonraki);
    if (eklenen.length > 0) return yap(true, 'kalkan_gevsetme', `Kalkan istisnası eklendi: ${eklenen.join(', ')}`);
  }
  if (yolEsit(yol, 'kalkan', 'disMcp')) {
    const cikarilan = cikarilanOgeler(onceki, sonraki);
    if (cikarilan.length > 0) return yap(true, 'kalkan_gevsetme', `Kalkan dış MCP listesinden çıkarıldı: ${cikarilan.join(', ')}`);
  }

  // 6. Yetki genişletme (erisim yükseltmesi, kapaliMcp çıkarma, calistir.komut, crm.yazmaVarsayilani)
  const erisimYolu =
    (yol.length === 3 && yol[0] === 'calisanlar' && yol[2] === 'erisim') ||
    (yol.length === 4 && yol[0] === 'projeler' && yol[2] === 'sorumlu' && yol[3] === 'erisim');
  if (erisimYolu && typeof sonraki === 'string') {
    const eskiD = typeof onceki === 'string' ? (ERISIM_DERECESI[onceki] ?? 0) : 0;
    const yeniD = ERISIM_DERECESI[sonraki] ?? 0;
    if (yeniD > eskiD) return yap(true, 'yetki_genisletme', `Çalışan erişim profili yükseltildi: ${String(onceki ?? 'yok')} → ${sonraki}`);
  }
  const kapaliMcpYolu =
    (yol.length === 3 && yol[0] === 'calisanlar' && yol[2] === 'kapaliMcp') ||
    (yol.length === 4 && yol[0] === 'projeler' && yol[2] === 'sorumlu' && yol[3] === 'kapaliMcp');
  if (kapaliMcpYolu) {
    const cikarilan = cikarilanOgeler(onceki, sonraki);
    if (cikarilan.length > 0) return yap(true, 'yetki_genisletme', `Kapalı MCP kısıtı kaldırıldı: ${cikarilan.join(', ')}`);
  }
  // `ayarlar: yalin` kalkınca Claude kullanıcı/proje ayarlarını ve MCP'lerini yükler.
  const ayarlarYolu =
    (yol.length === 3 && yol[0] === 'calisanlar' && yol[2] === 'ayarlar') ||
    (yol.length === 4 && yol[0] === 'projeler' && yol[2] === 'sorumlu' && yol[3] === 'ayarlar');
  if (ayarlarYolu && onceki === 'yalin' && sonraki !== 'yalin') {
    return yap(true, 'yetki_genisletme', 'Çalışanın yalın ayar kısıtı kaldırıldı (kullanıcı ve proje MCP’leri açılır)');
  }
  if (yol.length === 5 && yol[0] === 'projeler' && yol[2] === 'calistir' && yol[4] === 'komut' && typeof sonraki === 'string') {
    return yap(true, 'yetki_genisletme', 'ÇALIŞTIR profil komutu eklendi veya değiştirildi');
  }
  // Telefondan (`/çalıştır`) başlatma yetkisi: profil işareti açılması ve proje → profil eşlemesi.
  if (yol.length === 5 && yol[0] === 'projeler' && yol[2] === 'calistir' && yol[4] === 'uzaktanGuvenli' &&
      onceki !== true && sonraki === true) {
    return yap(true, 'yetki_genisletme', 'ÇALIŞTIR profili telefondan başlatmaya açıldı');
  }
  if (yol.length === 3 && yol[0] === 'telegram' && yol[1] === 'uzaktanCalistir' && typeof sonraki === 'string') {
    return yap(true, 'yetki_genisletme', 'Telefondan çalıştırma eşlemesi eklendi veya değiştirildi');
  }
  if (yolEsit(yol, 'crm', 'yazmaVarsayilani') && onceki !== 'onayli' && sonraki === 'onayli') {
    return yap(true, 'yetki_genisletme', 'CRM yazma varsayılanı onayli olarak genişletildi');
  }
  if (yolEsit(yol, 'gm', 'planOnayi') && onceki === true && sonraki !== true) {
    return yap(true, 'yetki_genisletme', 'Genel müdür plan onayı kapatıldı');
  }
  if (yol.length === 3 && yol[0] === 'hesaplar' && yol[2] === 'home' && sonraki !== undefined &&
      (onceki !== undefined || sonraki !== 'varsayilan')) {
    return yap(true, 'yetki_genisletme', 'Sağlayıcı hesabının çalışma dizini değiştirildi');
  }
  if (yol.length === 3 && yol[0] === 'projeler' && yol[2] === 'yol' && (onceki !== undefined || sonraki !== undefined)) {
    return yap(true, 'yetki_genisletme', 'Proje çalışma yolu değiştirildi');
  }
  if (yol.length === 3 && yol[0] === 'calisanlar' && yol[2] === 'projeler' && onceki !== 'tum-aktif' &&
      (sonraki === 'tum-aktif' || eklenenOgeler(onceki, sonraki).length > 0)) {
    return yap(true, 'yetki_genisletme', 'Çalışanın proje kapsamı genişletildi');
  }
  if (yol.length === 2 && yol[0] === 'rutinler' && onceki === undefined && sonraki !== undefined) {
    return yap(true, 'yetki_genisletme', 'Yeni rutin eklendi');
  }
  // Var olan rutinin açılması, zamanlaması, çalışanı ve telafisi onaylıdır; kapatma ve rutini silme serbesttir.
  // `aralikGun`, `istem` ya da `kabulOlcutu` silinirse rutin davranışı değişir: alan silmesi de onaylıdır.
  if (yol.length === 3 && yol[0] === 'rutinler' && (sonraki !== undefined
    ? yol[2] !== 'etkin' || sonraki === true
    : yol[2] === 'aralikGun' || yol[2] === 'istem' || yol[2] === 'kabulOlcutu')) {
    return yap(true, 'yetki_genisletme', RUTIN_ACIKLAMALARI[String(yol[2])] ?? `Rutin alanı değiştirildi: ${String(yol[2])}`);
  }

  // 7. Kurum sınırı (Meanval ve Kişisel sınırları; noktalı proje kimlikleri desteklenir)
  if (yol.length === 3 && yol[0] === 'projeler' && yol[2] === 'kurum' && typeof onceki === 'string' && typeof sonraki === 'string') {
    const meanvalGecti = (onceki === MUSTERI_FINANSI_KURUMU) !== (sonraki === MUSTERI_FINANSI_KURUMU);
    const kisiselGecti = (onceki === 'kisisel') !== (sonraki === 'kisisel');
    if (meanvalGecti || kisiselGecti) {
      return yap(true, 'kurum_siniri', `Proje kurumu kritik sınırı aştı: "${onceki}" → "${sonraki}"`);
    }
  }

  // 8. Açıkça serbest: sahip adı, amblem, proje tohumu (kurum yine kartta onaylanır), ön dolgu (fiyat kayıttan türer).
  const serbest = yolEsit(yol, 'ofis', 'sahip', 'ad') ? 'Ofis sahibinin görünen adı değiştirildi'
    : yol.length === 3 && yol[0] === 'kurumlar' && yol[2] === 'amblem' ? `Kurum amblemi değiştirildi: ${String(yol[1])}`
    : yol.length === 3 && yol[0] === 'kurumlar' && yol[2] === 'projeTohumlari' ? `Kurum proje tohumları değiştirildi: ${String(yol[1])}`
    : yol[0] === 'fiyat' && yol[1] === 'kalibrasyonOnDolgu' ? 'Kalibrasyon ön dolgusu değiştirildi' : undefined;
  if (serbest !== undefined) return yap(false, 'genel', serbest);
  return yap(false, 'genel', `Yapılandırma alanı güncellendi: ${yolMetni(yol)}`);
}

/**
 * İki geçerli ofis.yaml yapılandırmasının etkin değerlerini karşılaştırır;
 * onay gerektiren hassas değişikliklerle serbest sıcak yüklenebilir değişiklikleri ayırır.
 */
export function farkSiniflandir(eski: OfisYaml, yeni: OfisYaml): FarkSonucu {
  const hamFarklar: HamFark[] = [];
  hamFarklariTopla([], etkinDegerleriCoz(eski), etkinDegerleriCoz(yeni), hamFarklar);

  const serbest: Degisiklik[] = [];
  const onayGerekli: Degisiklik[] = [];
  for (const ham of hamFarklar) {
    const sonuc = farkiDegerlendir(ham);
    const ilan = sonuc.onay ? undefined : ilanOnayi(ham.yol, ham.onceki, ham.sonraki, yeni);
    const ek = sonuc.onay || ilan ? undefined : coolifyBagiOnayi(ham.yol, ham.onceki, ham.sonraki, yeni) ??
      tarayiciOnayi(ham.yol, ham.onceki, ham.sonraki);
    if (ilan !== undefined) onayGerekli.push({ ...sonuc.degisiklik, ...ilan });
    else if (ek !== undefined) onayGerekli.push({ ...sonuc.degisiklik, kategori: 'yetki_genisletme', aciklama: ek });
    else if (sonuc.onay) onayGerekli.push(sonuc.degisiklik);
    else serbest.push(sonuc.degisiklik);
  }
  return { serbest, onayGerekli };
}

// Güvenilir taban yokken de aynı yetki, kanal ve sır hedefi kuralları geçerli.
export function ilkKurulumRiskleriniBul(veri: OfisYaml): Degisiklik[] {
  const { surum, ofis, kurumlar } = veri;
  return farkSiniflandir({ surum, ofis, kurumlar }, veri).onayGerekli;
}
