import { z } from 'zod';
import { BAGLANTI_METOTLARI } from './baglanti.js';
import { BAKIM_METOTLARI } from './bakim.js';
import { BRIFING_METOTLARI } from './brifing.js';
import { DEFTER_METOTLARI } from './defter.js';
import { EK_IS_METOTLARI } from './ekIs.js';
import { FATURA_METOTLARI } from './fatura.js';
import { FIYAT_METOTLARI } from './fiyat.js';
import { HAFTALIK_METOTLARI } from './haftalik.js';
import { ILAN_METOTLARI } from './ilan.js';
import { KAYNAK_METOTLARI } from './kaynak.js';
import { KESIF_METOTLARI } from './kesif.js';
import { MOBIL_METOTLARI } from './mobil.js';
import { MUSTERI_METOTLARI } from './musteri.js';
import { MUSTERI_BAGI_METOTLARI } from './musteriBagi.js';
import { MUSTERI_EKSIK_METOTLARI } from './musteriEksik.js';
import { MUSTERI_ISLEM_METOTLARI } from './musteriIslem.js';
import { MUSTERI_YEREL_METOTLARI } from './musteriYerel.js';
import { NETLESTIRME_METOTLARI } from './netlestirme.js';
import { ONERI_METOTLARI } from './oneri.js';
import { SITE_ISI_METOTLARI } from './siteFiyat.js';
import { TERMINAL_METOTLARI } from './terminal.js';

export const MetodSemasi = z.enum([
  'ofis.durum',
  'ofis.yetenekler',
  'olay.abone',
  'olay.aboneIptal',
  'ek.yukle',
  'gorev.olustur',
  'gorev.iptal',
  'gorev.devamEt',
  'gorev.yanitla',
  'gorev.yonlendir',
  'gorev.mesaj',
  'gorev.tarayiciGoruntu',
  'gorev.uzaktanAdres',
  'gorev.akis',
  'gm.planla',
  'gm.planOnayla',
  'kosu.devam',
  'kosu.hariciYap',
  'onay.coz',
  'eylem.yurut',
  'eylem.reddet',
  'onay.liste',
  'eylem.liste',
  'gorev.liste',
  'proje.pano',
  'proje.uzlastirma',
  'proje.durumDegistir',
  'proje.yolAyarla',
  'proje.yeniOner',
  'proje.yeniKarar',
  'calistir.profiller',
  'calistir.baslat',
  'calistir.durdur',
  'calistir.yenidenBaslat',
  'calistir.log',
  'calistir.composePortlari',
  // M13 masaüstü onay kartı: telefondan gelen, masaüstü onayı bekleyen `/çalıştır` istekleri.
  'calistir.uzaktanListe',
  'calistir.uzaktanKarar',
  'ipucu.yanitla',
  'calisan.hesapAta',
  'calisan.liste',
  'hesap.ekle',
  'hesap.yokla',
  'hesap.kaldir',
  'hesap.liste',
  'hesap.etiketDuzenle',
  'hesap.baglantiTest',
  'ortam.yenile',
  'coolify.yazmaHazirla',
  'coolify.yazmaKarar',
  'rutin.calistir',
  'rutin.atla',
  'rutin.liste',
  'intake.baslat',
  'intake.yanitla',
  'intake.onizle',
  'intake.kaydet',
  'intake.durum',
  'intake.onayHazirla',
  'intake.onayReddet',
  'intake.ikinciIs',
  'intake.kurulumDene',
  'intake.sorular',
  'intake.taslaklar',
  'finans.yenile',
  // Döviz kurları: son TCMB bültenleri ve elle girilenler (Finans → Kurlar; yalnız `ui`).
  'kur.liste',
  'envanter.senkron',
  'envanter.liste',
  'repo.klonlaCalistir',
  'yetenek.liste',
  'yetenek.yokla',
  'simdi.durum',
  'bildirim.yenidenDene',
  'bildirim.abone',
  'bildirim.macSonuc',
  'bildirim.politikaKabul',
  'sahne.yerlesim',
  'sahne.amblem',
  'config.yenidenYukle',
  'config.kalkanOnayla',
  'proje.kurumAta',
  'proje.coolifyAta',
  'kurum.eslemeOnayla',
  'kurum.eslemeKartlari',
  'vade.liste',
  'abonelik.kaydet',
  'abonelik.sil',
  'abonelik.odendi',
  'abonelik.bagla',
  'abonelik.durum',
  'hatirlatma.liste',
  'hatirlatma.kaydet',
  'hatirlatma.sil',
  'hatirlatma.yanitla',
  'hatirlatma.dene',
  'kisisel.ozet',
  'takvim.liste',
  'takvim.yenile',
  'takvim.kaynakAyarla',
  'takvim.izinIste',
  'takvim.gorevEkle',
  'takvim.gorevGuncelle',
  'takvim.gorevSil',
  'google.baglan',
  'google.kaldir',
  'kfinans.liste',
  'kfinans.kaydet',
  'kfinans.sil',
  'kfinans.toplam',
  'kfinans.rapor',
  // Kapalı (öneri 2): finans verisi sağlayıcıya gitmez; host bu dördünü `finans_yerel` ile reddeder.
  'kfinans.onizle',
  'kfinans.izinVer',
  'kfinans.yanit',
  'kfinans.sor',
  'not.liste',
  'not.kaydet',
  'not.sil',
  'not.tamamla',
  'not.ertele',
  'not.kopyala',
  'not.ataOnizle',
  'not.ata',
  // Bağlantılar ekranı (tam yetki K2).
  ...BAGLANTI_METOTLARI,
  // Meanval Cep: Telefon kartı (eşleme, cihaz iptali, köprü durumu; mobil-uygulama §14).
  ...MOBIL_METOTLARI,
  // Proje defteri: otomatik satırlar + elle kilometre taşları.
  ...DEFTER_METOTLARI,
  // Haftalık değerlendirme (salt-okunur, SQLite'tan).
  ...HAFTALIK_METOTLARI,
  // Günlük brifing (salt-okunur, yalnız sayı, SQLite'tan).
  ...BRIFING_METOTLARI,
  // Keşif: alan adı sicili ve DNS gözlemi (RDAP; model çağrısı yok).
  ...KESIF_METOTLARI,
  // Müşteri yansıması: Showcase tam kesitinin yerel kopyası (salt-okunur; model çağrısı yok).
  ...MUSTERI_METOTLARI,
  // Müşteri bağları (yalnız yerel) ve Onay kutusu (öneri kartları; Showcase yazımı onaylı).
  ...MUSTERI_BAGI_METOTLARI,
  ...ONERI_METOTLARI,
  ...BAKIM_METOTLARI,
  // Fatura kuyruğu (kesit v4) ve elle fatura kartı.
  ...FATURA_METOTLARI,
  // Ek iş fiyatı: kalibrasyon, sürümlü katalog, salt hesap ve İş Kabul ek iş modu (model rakam görmez).
  ...FIYAT_METOTLARI,
  ...EK_IS_METOTLARI,
  // Yeni site bedeli (yerel karar kartı) ve müşterinin yalnız Ofis'teki bilgisi (backend, ödeyecek).
  ...SITE_ISI_METOTLARI,
  ...MUSTERI_YEREL_METOTLARI,
  // Eksikler: yansımadan eksik alanlar (ağsız), müşteri başına onaylı düzeltme kartı, ödeme silme ve teklif düzeltme.
  ...MUSTERI_EKSIK_METOTLARI,
  ...MUSTERI_ISLEM_METOTLARI,
  // Netleştirme masası: aday kuyruğu, yerel taslak, onaylı Showcase changeset yazımı.
  ...NETLESTIRME_METOTLARI,
  ...TERMINAL_METOTLARI,
  // İş ilanı takibi: vade şeridi, gömülü terminalde tarama, kasadaki ilan listesi.
  ...ILAN_METOTLARI,
  // Kaynak izleyici: bellek/disk baskısı, host RSS, PTY duraklama özeti ve halka günlüğü.
  ...KAYNAK_METOTLARI,
  // Git kancası: "onay iste ve bekle" (plan §3.2 madde 3, §7.4).
  'kanca.onayIste',
]);
