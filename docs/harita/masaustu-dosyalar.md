# Harita: `apps/desktop` dosya dizini (ek)
Ana harita: [`masaustu.md`](masaustu.md). Bu dosya ana haritada anlatılmayan küçük dosyaların tam yol → amaç listesidir. Yollar depo köküne göredir.

## Ortak (`src/ortak/`)
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/ortak/csp.ts` | CSP metni üretir (main başlık, Vite build meta); `pencereIzniVerilirMi` ana pencerenin izin kapısı (yalnız panoya yazma) |

## Renderer ortak bileşenler (`src/renderer/ortak/`)
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/ortak/AbonelikYonetimi.tsx` | İş/kişisel abonelik ekleme formu ve Showcase bağlama kartı |
| `apps/desktop/src/renderer/ortak/AramaKutusu.tsx` | Ekran başı arama kutusu: temizle, Esc, `/` odak, sonuç sayısı |
| `apps/desktop/src/renderer/ortak/KotaCubugu.tsx` | Üst bar Claude kota çubuğu; saklanan gözlemi okur, süreç başlatmaz |
| `apps/desktop/src/renderer/ortak/SaglayiciLogosu.tsx` | Claude/Codex/Antigravity logoları ve sağlayıcı ad tablosu |
| `apps/desktop/src/renderer/ortak/VadeKalemSatiri.tsx` | Vade takviminin tek satırı ve ilişkili grup kartı |
| `apps/desktop/src/renderer/ortak/IlanSeridi.tsx` | İş taraması şeridi: vade gelince Başlat / Sonra / Bu turu atla (kayıt modunda gösterilmez) |
| `apps/desktop/src/renderer/ortak/KaynakSeridi.tsx` | Kaynak şeridi (bellek/disk normal değilken, ana ve ayrık pencere) + "Ayrıntı" (`KaynakAyrintisi`: ölçümler, günlük) ve Bağlantılar'daki `KaynakBolumu` |
| `apps/desktop/src/renderer/ortak/kaynakGosterim.ts` | Kaynak metinleri (saf): şerit kuralı `kaynakSeridi`, `olcumSatirlari`, `gunlukSatirlari`, `baytMetni` |
| `apps/desktop/src/renderer/ortak/YapilandirmaUyarisi.tsx` | Geçersiz ofis.yaml uyarısı; kayıt modunda yalnız satır numarası |
| `apps/desktop/src/renderer/ortak/YineDeCalistir.tsx` | ofisDur / günlük tavan aşımında "yine de çalıştır" onay kutusu |
| `apps/desktop/src/renderer/ortak/arama.ts` | Türkçe aksan katlamalı, çok sözcüklü VE arama eşleşmesi (saf) |
| `apps/desktop/src/renderer/ortak/vadeGosterim.tsx` | Finans/Vadeler ortak parçaları: dilim etiketi, süzgeç, rozet |

## Sahne dokuları (`src/renderer/sahne/dom/`)
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/sahne/dom/amblem.ts` | Kurum amblem tabelası dokularını Blob → ImageBitmap → CanvasTexture üretir; paketli olmayan anahtar için `uzak` kaynak (`sahne.amblem`) |
| `apps/desktop/src/renderer/sahne/dom/amblemYukle.ts` | Amblem modülünü tembel yükler (kayıt modunda hiç istenmez); `uzakAmblemKaynagiKur`: `sahne.amblem` RPC'si; eşzamanlı istek tekilleşir, yalnız başarılı bayt önbelleğe alınır (null/hata alınmaz), bağlantı/mod revizyonunda yeni kaynak = boş önbellek |
| `apps/desktop/src/renderer/sahne/dom/doku.ts` | Prosedürel parke ve halı zemin dokuları (CanvasTexture); isim tabelası ve patron hapı adı `sahipAdi` parametresinden (host `sahip.ad`) |
| `apps/desktop/src/renderer/sahne/dom/etiketKatmani.ts` | 40 düğümlük tek DOM etiket havuzu; karede yalnız transform yazar |

## Sahne kurulumu (`src/renderer/sahne/kur/`)
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/sahne/kur/mobilya.ts` | Mobilya/dekor InstancedMesh kümelerini kurar, yerleşim geçişinde günceller |
| `apps/desktop/src/renderer/sahne/kur/mobilyaOrnek.ts` | Masa, koltuk, laptop, raf, saksı örnek listeleri (saf) |
| `apps/desktop/src/renderer/sahne/kur/yapi.ts` | Bina kabuğu: zemin, dış duvar, cam bölme, çerçeve, kanat bandı |
| `apps/desktop/src/renderer/sahne/kur/yapiDekor.ts` | Özel oda halıları, salon zemini, pirinç cam çerçeve renk sabitleri |
| `apps/desktop/src/renderer/sahne/kur/yapiOrnek.ts` | Duvar, cam, çerçeve, pencere örnek listeleri (saf) |

## Sahne mantığı (`src/renderer/sahne/mantik/`, Three'siz saf)
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/sahne/mantik/adlar.ts` | Etiket adları; kayıt modunda proje/kurum yerine takma ad |
| `apps/desktop/src/renderer/sahne/mantik/amblem.ts` | Prestij oda amblem plakası ölçü sabitleri ve anahtar sınırı |
| `apps/desktop/src/renderer/sahne/mantik/bekleyenTeslim.ts` | Hedefi sahnede olmayan İş Kabul teslimini kısa süre tutar |
| `apps/desktop/src/renderer/sahne/mantik/cakisma.ts` | Etiket hapı ekran çakışması: kısalt, gizle, toplu hapa indir |
| `apps/desktop/src/renderer/sahne/mantik/canliEk.ts` | Sahne yeniden kurulunca uygulama portu ve ipucu hapını modelden yükler |
| `apps/desktop/src/renderer/sahne/mantik/etiket.ts` | Etiket planı: en çok 40 hap, öncelik ve toplulaştırma |
| `apps/desktop/src/renderer/sahne/mantik/gecis.ts` | Yerleşim geçişi: oda 0,6 sn, pod duvarı 0,8 sn ara değerleme |
| `apps/desktop/src/renderer/sahne/mantik/gecmisOlay.ts` | Eşikten eski/görülmüş olayı animasyonsuz geçmiş sayar |
| `apps/desktop/src/renderer/sahne/mantik/isik.ts` | Gündüz/akşam ışık ön ayarları |
| `apps/desktop/src/renderer/sahne/mantik/isimTabelasi.ts` | Patron Odası isim tabelası konumu ve ölçüsü |
| `apps/desktop/src/renderer/sahne/mantik/kamera.ts` | Kamera ön ayarları: kadraj ve en uzak mesafe, sınır kutusundan |
| `apps/desktop/src/renderer/sahne/mantik/kayitGirdisi.ts` | Kayıt modunda kişisel kurum odası ve çalışanını sahne girdisinden çıkarır |
| `apps/desktop/src/renderer/sahne/mantik/olcum.ts` | Kare ölçümü: çizim, üçgen, etiket sayısı, p95 kare süresi |
| `apps/desktop/src/renderer/sahne/mantik/oynatim.ts` | Biten koşunun salt okunur yeniden oynatım betiği |
| `apps/desktop/src/renderer/sahne/mantik/planZamani.ts` | Etiket planı yeniden kurma zamanlaması ve kamera anahtarı |
| `apps/desktop/src/renderer/sahne/mantik/poz.ts` | Poz → parça açıları (sinüs tabanlı, iskelet yok) |
| `apps/desktop/src/renderer/sahne/mantik/renk.ts` | Kimlik hash'inden görünüm varyasyonu ve durum → renk eşlemesi |
| `apps/desktop/src/renderer/sahne/mantik/tur.ts` | Tanıtım turu durakları (GM → odalar → salon → arşiv) |
| `apps/desktop/src/renderer/sahne/mantik/zamanlama.ts` | Kare kipi (sürekli/nefes/dur) ve nefes aralığı |

## Sekmeler: İş Kabul parçaları (`src/renderer/sekmeler/`)
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/sekmeler/BekleyenKayitlar.tsx` | Yarım kalan kayıtlar ve taslaklar listesi, devam düğmesi |
| `apps/desktop/src/renderer/sekmeler/FormAlanlari.tsx` | Modelsiz form yolu: soru türüne göre alan girişi, Sonra/Uygulanmaz |
| `apps/desktop/src/renderer/sekmeler/FormKarmaGirisleri.tsx` | Form çok parçalı girişleri: hizmet satırı, alan adı, proje |
| `apps/desktop/src/renderer/sekmeler/GmPlanKarti.tsx` | GM planlama kartı: plan adımları, onayla/reddet, plan olayı çözümü (`GorevKime`'yi yeniden dışa aktarır) |
| `apps/desktop/src/renderer/sekmeler/GorevKime.tsx` | Görevler "Görev ver" formu: Kime/Yetenek/Proje, terminal yolu (`terminal.secim` → `terminal.isVer`, bellek onayı), yeni proje kartı (Kime/Yetenek/Proje/metin değişince kapanır, onay reddedilir), SDK yolu |
| `apps/desktop/src/renderer/sekmeler/KayitKarti.tsx` | Kayıt aşamaları kartı (taslak → onay → kaydedildi/hata) |
| `apps/desktop/src/renderer/sekmeler/OnizlemeKarti.tsx` | Fiyat/taksit önizlemesi, müşteri-niyet seçimi, "Kayda hazırla" |
| `apps/desktop/src/renderer/sekmeler/PolitikaKarti.tsx` | Bildirim politikası kabul kartı (Telegram askıda; Mac kanalı) |
| `apps/desktop/src/renderer/sekmeler/ProjeKurumTasima.tsx` | İş Kabul sonrası projeyi doğru kuruma taşıma kartı |
| `apps/desktop/src/renderer/sekmeler/TaslakKarti.tsx` | Taslak alanları değer, kaynak, durum ve eksik rozetiyle |

## Sekmeler: Kişisel, baglantilar/, canli/, finans/
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/sekmeler/Kisisel/Ilanlar.tsx` | Kişisel › İş ilanları: hazırlık eksikleri, tarama durumu, ilan listesi; başvuru durumu "beyan" etiketli |
| `apps/desktop/src/renderer/sekmeler/Kisisel/ilanGosterim.ts` | İlan satırı/durum/kaynak etiketleri ve vade metni (saf) |
| `apps/desktop/src/main/ilanHatirlatma.ts` | Vade gelince, pencere odakta değilse tek bildirim (`IlanHatirlatma.yokla`; 5 dk'lık zamanlayıcı `main/index.ts`'te; `kapat()` ve `ilanHatirlatmaBagla` kayıt modu geçişinde ve host kopmasında açık bildirimi kapatır, süren yoklamanın geç yanıtı bildirim açmaz) |
| `apps/desktop/src/renderer/sekmeler/Kisisel/kfinansRapor.ts` | Kişisel finans hazır sorularının yerel rapordan yanıtı |
| `apps/desktop/src/renderer/sekmeler/baglantilar/CoolifyKarti.tsx` | Coolify anahtar kurulumu; ortak sır formu ve iki adımlı sil düğmesi |
| `apps/desktop/src/renderer/sekmeler/baglantilar/GoogleIstemciFormu.tsx` | Google OAuth istemci kimliği/sırrı giriş formu |
| `apps/desktop/src/renderer/sekmeler/baglantilar/HazirlikOzeti.tsx` | Sistem hazırlık özeti: ilerleme çubuğu, sıradaki adım düğmeleri |
| `apps/desktop/src/renderer/sekmeler/baglantilar/PinKarti.tsx` | Telefon PIN kartı (Meanval Cep ile paylaşılır) |
| `apps/desktop/src/renderer/sekmeler/baglantilar/QrKod.tsx` | Eşleme QR kodunu tek SVG path olarak çizer |
| `apps/desktop/src/renderer/sekmeler/baglantilar/ShowcaseKarti.tsx` | Showcase (CRM) anahtar durumu, salt gösterim |
| `apps/desktop/src/renderer/sekmeler/baglantilar/TakvimKarti.tsx` | Mac Takvim, Anımsatıcılar, Google bağlantı durumu |
| `apps/desktop/src/renderer/sekmeler/baglantilar/TelefonKarti.tsx` | Meanval Cep: Mac anahtarı, QR eşleme, SAS onayı, cihaz iptali |
| `apps/desktop/src/renderer/sekmeler/baglantilar/TelegramKarti.tsx` | Telegram bot/eşleme/PIN kartı (Telegram askıda, kod duruyor) |
| `apps/desktop/src/renderer/sekmeler/canli/EylemKarti.tsx` | Eylem öneri kartı: komut birebir, Yürüt/Reddet |
| `apps/desktop/src/renderer/sekmeler/canli/UzaktanIstekKarti.tsx` | Telefondan gelen çalıştırma isteği için İzin ver/Reddet kartı |
| `apps/desktop/src/renderer/sekmeler/canli/UzaktanIstekler.tsx` | Bekleyen uzaktan istekleri host'tan çekip listeler |
| `apps/desktop/src/renderer/sekmeler/finans/FinansOzeti.tsx` | Finans üstü: veri durumu, dilim sayaçları, para birimi toplamları |
| `apps/desktop/src/renderer/sekmeler/Musteriler.tsx` | Müşteriler sekmesi: Showcase tam kesit yansıması salt-okunur liste ve yenileme |
| `apps/desktop/src/renderer/sekmeler/musteriler/MusteriDetay.tsx` | Seçili müşteri detayı: özet, varlıklar, ödemeler, teklifler ve yerel teknik bağlar |
| `apps/desktop/src/renderer/sekmeler/OnayKutusu.tsx` ve `onay/onay.css` | Öneri kartları, onaylı önizleme, makbuz ve açık kart sayacı |
| `apps/desktop/src/renderer/sekmeler/onay/KartGovdesi.tsx` | Öneri kartı gövdesi: yedi türün kanıt satırı (`kayit_duzeltme` için `KayitKartGovdesi`), dönem, tutar, takvim adımı rozeti |
| `apps/desktop/src/renderer/sekmeler/onay/IslemKartGovdesi.tsx` | `odeme_silme` / `teklif_duzeltme` kart gövdesi: hedef alacak ya da teklif, sebep ve yeni değerler |
| `apps/desktop/src/renderer/sekmeler/onay/KayitKartGovdesi.tsx` | `kayit_duzeltme` kart gövdesi: ilişki, hizmet güncellemeleri ve yeni hizmetler özeti |
| `apps/desktop/src/renderer/sekmeler/onay/GirdiFormu.tsx` | Bakım kartı girdi formu: tutar, tarih, dekont, kısmi tahsilat, erteleme; yalnız önizleme isteği açar |
| `apps/desktop/src/renderer/sekmeler/onay/onayMantik.ts` | Saf: tür/eylem etiketleri, aciliyet sırası, rozet toplamı, kuruş ve yüzde ayrıştırma, girdi kurma |
| `apps/desktop/src/renderer/sekmeler/onay/onizlemeGosterim.ts` | Saf: onay diyaloğu alan etiketleri ve para biçimi, kart hata kodlarının Türkçe metni |
| `apps/desktop/src/renderer/sekmeler/musteriler/BakimSeridi.tsx` | Müşteri detayında 12 aylık bakım görünümü tablosu ve bekçi rozeti |
| `apps/desktop/src/renderer/sekmeler/musteriler/bakimYerlesim.ts` | Saf: ay listesi ve dört satır (dönem, alacak, bitiş, ödeme) yerleşimi |
| `apps/desktop/src/renderer/sekmeler/musteriler/bakimGosterim.ts` | Bakım rozet, ihlal, takvim adımı ve kalem türü etiket/tonları; Müşteriler, Vadeler, Onay ortak |
| `apps/desktop/src/renderer/sekmeler/musteriler/TeknikBaglar.tsx` | Yerel teknik bağları listeleme, ekleme, karar ve silme |
| `apps/desktop/src/renderer/sekmeler/musteriler/netlestirme/Netlestirme.tsx` | Aday kuyruğu, toplu karar, taslak, onay ve makbuz |
| `apps/desktop/src/renderer/sekmeler/musteriler/netlestirme/KartFormu.tsx` ve `netlestirme.css` | Taslak soruları ve uyarlanabilir üç sütun |
| `apps/desktop/src/renderer/sekmeler/musteriler/eksikler/Eksikler.tsx` | Müşteriler > Eksikler: müşteri başına eksik alan blokları, salt-okunur teklif/ödeme eksikleri; gönderim `musteri.eksikKartAc` → Onay kutusu |
| `apps/desktop/src/renderer/sekmeler/musteriler/eksikler/EksikHizmetSatiri.tsx` | Tek hizmet satırı: güncel değerler ve yalnız eksik alanların girdileri |
| `apps/desktop/src/renderer/sekmeler/musteriler/eksikler/YeniKayitFormu.tsx` | Yeni hizmet alanları (alan adı, sunucu, mail) ve "Yeni müşteri + hizmet" formu |
| `apps/desktop/src/renderer/sekmeler/musteriler/eksikler/EksikIslemleri.tsx` | Eksikler: açık alacak silme (sebep zorunlu) ve teklif düzeltme (toplam, para birimi, geçerlilik, durum) → `musteri.eksikIslemAc` |
| `apps/desktop/src/renderer/sekmeler/musteriler/eksikler/islemMantik.ts` | Saf: işlem kartı parametreleri ve doğrulaması |
| `apps/desktop/src/renderer/sekmeler/musteriler/eksikler/eksikMantik.ts` | Saf: taslak durumları, canlı sahiplik denetimi (`sahiplikSorunlari`), `musteri.eksikKartAc` parametrelerinin kurulması |
| `apps/desktop/src/renderer/sekmeler/musteriler/eksikler/eksikler.css` | Eksikler görünümü stilleri |
| `apps/desktop/src/renderer/sekmeler/musteriler/VarlikTablosu.tsx` | Müşteri varlıkları tablosu: sahiplik rozetleri, "Müşteri öder" kuralı, silinmiş satır |
| `apps/desktop/src/renderer/sekmeler/musteriler/OdemeTablosu.tsx` | Müşteri ödemeleri ve teklifleri tabloları (salt okunur, silinmiş satır işaretli) |
| `apps/desktop/src/renderer/sekmeler/musteriler/musteriGosterim.ts` | Müşteri ekranı saf etiket, ton, kesit zamanı, para toplamı ve arama yardımcıları |

## Sekmeler: gorev/, hesaplar/, ortamlar/, projeler/, yetenek/
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/sekmeler/gorev/BeklemeBilgisi.tsx` | Bekleyen görevin nedeni, sırası ve atanmış hesabı |
| `apps/desktop/src/renderer/sekmeler/gorev/DiffGorunumu.tsx` | Salt metin diff; HTML yorumlanmaz |
| `apps/desktop/src/renderer/sekmeler/gorev/KomutMenusu.tsx` | Claude komutları menüsü (/compact, /context...): seçim yanıt kutusunu doldurur |
| `apps/desktop/src/renderer/sekmeler/gorev/KosuBilgiKarti.tsx` | Görev kartı: kullanım satırı, bağlam özeti rozeti, ara mesaj/kesme sayacı, MCP uyarısı, yapılacaklar, tarayıcı satırı |
| `apps/desktop/src/renderer/sekmeler/gorev/TarayiciGoruntusu.tsx` | Tarayıcının son ekran görüntüsü (`gorev.tarayiciGoruntu`, blob: URL; kayıt modunda ve boş sonuçta gösterilmez) |
| `apps/desktop/src/renderer/sekmeler/gorev/kosuBilgisi.css` | KosuBilgisi, KomutMenusu ve ModelEffortSecimi stilleri |
| `apps/desktop/src/renderer/sekmeler/gorev/kosuBilgisi.ts` | `usage` ve `bilgi` olaylarını daraltır, token/maliyet metni |
| `apps/desktop/src/renderer/sekmeler/gorev/GorevKarti.tsx` | Görev kartı: adım çubuğu, canlı akış, rapor, diff, çıktılar, devam eylemleri |
| `apps/desktop/src/renderer/sekmeler/gorev/GorevAkisi.tsx` | Görev canlı akışı (terminaldeki Claude Code gibi): metin, düşünce, araç, alt ajan girintisi, onay, soru; son 12 satır + Tümünü göster; kayıt modunda gizli |
| `apps/desktop/src/renderer/sekmeler/gorev/gorevAkisi.css` | GorevAkisi stilleri (monospace, girinti `akis-d0..d4`, durum renkleri) |
| `apps/desktop/src/renderer/sekmeler/gorev/akisTurleri.ts` | Akış satırı sözleşmesi (`AkisSatiri`, `AKIS_GORUNEN_SATIR`, `AKIS_EN_DERIN`) |
| `apps/desktop/src/renderer/sekmeler/gorev/akisSatirlari.ts` | Saf üretici: koşu olayları → akış satırları (araç başla/bitti birleşir, `ustAraId` derinliği, kayıt modunda yalnız koşu satırı; `hassas: true` işaretli olay görülünce tüm olaylar içeriksiz, kurtarılabilir içeriksiz hata uyarı notu) |
| `apps/desktop/src/renderer/sekmeler/gorev/akisGecmisi.ts` | `gorev.akis` geçmişini sayfa sayfa çeker (en çok 5000, imleç `sonrakiOnceId`), canlı tamponla id üzerinden birleştirir; `useAkisGecmisi` kart yerel durumu (tampon başı kesiti geçince `bayat`, yeniden çeker); `useKararliOlaylar` |
| `apps/desktop/src/renderer/sekmeler/gorev/YanitKutusu.tsx` | Bitmiş göreve yanıt kutusu (`gorev.yanitla`): aynı konuşma sürer; isteğe bağlı model/effort |
| `apps/desktop/src/renderer/sekmeler/gorev/MudahaleKutusu.tsx` | Süren göreve ara mesaj (`gorev.mesaj`, yalnız Claude) ve Durdur ve yönlendir (`gorev.yonlendir`) |
| `apps/desktop/src/renderer/sekmeler/gorev/ModelEffortSecimi.tsx` | Kapalı `<details>` model / düşünme seçici; açılınca `calisan.liste` bir kez |
| `apps/desktop/src/renderer/sekmeler/hesaplar/BaglantiDurumu.tsx` | Hesap bağlantı testi sonucu ve neden metni |
| `apps/desktop/src/renderer/sekmeler/hesaplar/EtiketDuzenleyici.tsx` | Hesap etiketi satır içi düzenleme formu |
| `apps/desktop/src/renderer/sekmeler/hesaplar/HesapDurumu.tsx` | Hesap kartı durum bölümü: sağlık, gözlem kaynağı, kota paneli |
| `apps/desktop/src/renderer/sekmeler/hesaplar/Ipucu.tsx` | Hover/odak/Esc ile açılan erişilebilir ipucu |
| `apps/desktop/src/renderer/sekmeler/hesaplar/KotaPaneli.tsx` | Pencere bazlı kota çubukları ve sıfırlanma metni |
| `apps/desktop/src/renderer/sekmeler/hesaplar/SaglayiciSecici.tsx` | Logolu sağlayıcı süzgeç düğmeleri |
| `apps/desktop/src/renderer/sekmeler/ortamlar/CoolifyPanelleri.tsx` | Kurum başına Coolify panel ve uygulama kartları |
| `apps/desktop/src/renderer/sekmeler/ortamlar/Envanter.tsx` | MCP envanteri ve hijyen uyarıları |
| `apps/desktop/src/renderer/sekmeler/ortamlar/Kesif.tsx` | Alan adı keşif tablosu ve işlemleri |
| `apps/desktop/src/renderer/sekmeler/ortamlar/kesifDurumu.ts` | Keşif görünüm ve arama yardımcıları |
| `apps/desktop/src/renderer/sekmeler/ortamlar/Gozlem.tsx` | Gözlem künyesi: kaynak, zaman, güven, eski veri uyarısı |
| `apps/desktop/src/renderer/sekmeler/ortamlar/OrtamOzeti.tsx` | Ortam özet sayaç şeridi ve okunamayan panel uyarısı |
| `apps/desktop/src/renderer/sekmeler/projeler/CalistirKarti.tsx` | Proje çalıştırma profilleri, süreç durumu, log, repo klonla |
| `apps/desktop/src/renderer/sekmeler/projeler/CanliSatiri.tsx` | Canlıyı/Demoyu/Coolify'ı aç düğmeleri ve gözlem |
| `apps/desktop/src/renderer/sekmeler/projeler/ComposePortlari.tsx` | docker compose servis → port eşlemesi, salt okuma |
| `apps/desktop/src/renderer/sekmeler/projeler/CoolifyBagiSatiri.tsx` | Projenin Coolify panelini seçme satırı |
| `apps/desktop/src/renderer/sekmeler/projeler/DefterFormu.tsx` | Elle proje defteri girdisi ekleme/düzenleme formu |
| `apps/desktop/src/renderer/sekmeler/projeler/IpucuKarti.tsx` | Salona/arşive/geri çağır ipucu sorusu kartı |
| `apps/desktop/src/renderer/sekmeler/projeler/KlasorSatiri.tsx` | Proje klasör yolu, durum rozeti, "Değiştir" |
| `apps/desktop/src/renderer/sekmeler/projeler/ProjeDefteri.tsx` | Proje defteri zaman çizelgesi, üst çipler, form |
| `apps/desktop/src/renderer/sekmeler/projeler/SenkronDurumu.tsx` | GitHub envanter senkron özeti ve çözüm önerisi |
| `apps/desktop/src/renderer/sekmeler/projeler/UzlastirmaRozetleri.tsx` | Yerel git, GitHub push, kişisel katkı rozetleri |
| `apps/desktop/src/renderer/sekmeler/yetenek/YetenekSatiriGorunumu.tsx` | Yetenek satırı: sağlayıcı sütunları, kanıt düzeyi, gerekçe |

## Tasarım (`src/renderer/tasarim/`)
| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/tasarim/Durum.tsx` | Ortak `BosDurum`, `Yukleniyor`, `HataSeridi` (boş, yükleniyor, hata durumları; `.t-bos`, `.t-iskelet`, `.t-hata-seridi`) |
| `apps/desktop/src/renderer/tasarim/Ikon.tsx` | Satır içi 16x16 çizgi ikonları ve ton → ikon eşlemesi |

## Adı başka yerde de geçen dosyalar
Ana anlatım `masaustu.md` içinde yalın adla; ad tek olmadığı için burada tam yolla.

| dosya | ne yapar |
|---|---|
| `apps/desktop/src/index.ts` | Paket barrel'ı; Electron yüklemez (main girişi `apps/desktop/src/main/index.ts`) |
| `apps/desktop/src/main/cerceve.ts` | İstemci NDJSON çerçeveleme; host `ipc/cerceve.ts` ile aynı 1 MB satır sınırı |
| `apps/desktop/src/main/uzaktanOturum.ts` | Görev kartı "claude.ai'de aç": koşu kimliği doğrulama, host yanıtını çözme, yalnız kimliksiz `https://claude.ai/code/` adresine izin |
| `apps/desktop/src/main/pencereDurumu.ts` | Tam ekrana giriş/çıkışı `ofis:pencereDurumu` ile renderer'a iter (`tamEkranBagla`); açılış durumu `kopru.ts` `pencereDurumuSor` |
| `apps/desktop/src/renderer/kabuk/pencereDurumu.ts` | `<html>` `data-platform` ve `data-tam-ekran` özniteliklerini köprüden yazar; `kabuk.css` 84px trafik ışığı boşluğu yalnız macOS ve tam ekran dışında |
| `apps/desktop/src/main/sabitler.ts` | Electron'suz sabitler (ilk pencere başlığı; barrel ve testler için) |
| `apps/desktop/src/main/yasam.ts` | Uygulama yaşam döngüsü ve tray menüsü, Electron'suz saf mantık |
| `apps/desktop/src/renderer/durum/uzlastirma.ts` | Host kalıcı durumuyla uzlaştırma: bekleyen onay, açık eylem, görev listesi |
| `apps/desktop/src/renderer/durum/kaynakDurumu.ts` | `kaynak.durum` yoklaması (`useKaynakDurumu`, görünürken 30 sn), `KaynakSaglayici`, `useKaynak`, `useBellekKademesi`, `scrollbackSec` |
| `apps/desktop/src/renderer/main.tsx` | Renderer girişi (React kökü) |
| `apps/desktop/src/renderer/ortak/hatirlatma.ts` | `hatirlatma.liste` yanıtının tolere edici ayrıştırıcısı (askıda: ilaç) |
| `apps/desktop/src/renderer/ortak/kota.ts` | Üst bar kota gösterim mantığı: pencere metni, kaynak tarihi, bayat değer |
| `apps/desktop/src/renderer/sahne/kediCizici.ts` | Ofis kedisi Kraker'i sahneye yerleştirir: durum makinesi + görünüm + ipucu hapı; kare yalnız yürürken |
| `apps/desktop/src/renderer/sahne/depo.ts` | Sahne araç çubuğu durumu (zustand); kare döngüsü `getState()` ile okur |
| `apps/desktop/src/renderer/sahne/kur/kedi.ts` | Kraker'in görünümü: gri Scottish Fold, poz başına tek birleşik mesh ve minder |
| `apps/desktop/src/renderer/sahne/kur/patron.ts` | Patron görünümü: ilkel geometriden tek birleşik mesh |
| `apps/desktop/src/renderer/sahne/mantik/kedi.ts` | Kedi durum makinesi: %60 patron süiti ağırlıklı gezinti, minderde uyku, gece ve azaltılmış harekette uyur (Three'siz) |
| `apps/desktop/src/renderer/sahne/mantik/odaSecimi.ts` | Odaya tıklama: zemin noktası → oda → panel hedefi (Three'siz) |
| `apps/desktop/src/renderer/sahne/mantik/ortam.ts` | Boşta ortam jestleri (etrafa bakma, kupadan yudum) |
| `apps/desktop/src/renderer/sahne/mantik/parilti.ts` | Çalışan karakter yanıp söner (gömlek → parıltı rengi nabzı; azaltılmış harekette sabit) |
| `apps/desktop/src/renderer/sahne/mantik/patron.ts` | Patron Odası'ndaki patron yerleşimi (Three'siz) |
| `apps/desktop/src/renderer/sahne/mantik/sabitler.ts` | Sahne sabitleri ve performans bütçesi (Three'siz) |
| `apps/desktop/src/renderer/sahne/mantik/yol.ts` | Yürüyüş yolu ve yol üzerinde konum (navGraph) |
| `apps/desktop/src/renderer/sekmeler/terminal/gunGruplari.ts` | Görevler > Ofisten açılanlar: oturumları son etkinlik gününe göre gruplar (Bugün, Dün · gün adı, haftanın günü, eskisi tarihle; canlı oturum Bugün'de; saf mantık) |
| `apps/desktop/src/renderer/sekmeler/terminal/terminalGruplari.ts` | Terminal görünümü grupları: aynı projenin/kişisel konunun Claude ve kabuk sekmeleri tek grupta, tek grup açık (saf mantık) |
| `apps/desktop/src/renderer/sekmeler/terminal/kabukSekmeleri.ts` | `useKabukSekmeleri`: açık zsh sekmeleri `Uygulama`'da tutulur (içerik yalnız bellekte) |
| `apps/desktop/src/renderer/sekmeler/terminal/KabukPaneli.tsx` | Düz zsh paneli: xterm, bağlantı, kayıt perdesi; RC/Sürdür/ek yok, Shift+Enter satır sonu |
| `apps/desktop/src/renderer/sekmeler/terminal/YeniTerminalMenusu.tsx` | "+" menüsü: hedef + "Claude terminali" (`terminal.secim` → `terminal.baslat`, soru yok) / "Kabuk (zsh)" (`terminal.kabukBaslat`) |
| `apps/desktop/src/renderer/sekmeler/terminal/YeniProjeOnayKarti.tsx` | GM `yeni_proje` önerisinin aynı ekrandaki `.kserit` onay kartı: kimlik, ad, kurum, klasör uyarısı, `ofis.yaml` farkı, onayla/kişisel/ret |
| `apps/desktop/src/renderer/sekmeler/terminal/TerminalGorunumu.tsx` | Tam genişlik Terminal görünümü (`panel-terminal`): projeye göre gruplu Claude + zsh sekmeleri (tek açık grup), hiç terminal yoksa varsayılan hedefte zsh (bellek kritikken denenmez, boş durum "+" ile onaylı açılışı söyler); boş Claude terminali yalnız "+" ile; × ile kapatılan Claude sekmesi görünüm açık kaldıkça geri eklenmez |
| `apps/desktop/src/renderer/sahne/mantik/ziyaretci.ts` | Dış CLI ziyaretçilerinin giriş terminallerindeki yerleri (Three'siz) |
| `apps/desktop/src/renderer/sahne/varlik/amblem/index.ts` | Paketli amblem (yalnız meanval; Vite `?inline`), PNG bayt çözümü; diğerleri `sahne.amblem` ile |
| `apps/desktop/src/renderer/sekmeler/Gorevler.tsx` | Görevler sekmesi: `gorev.liste` görüntüsü + olay akışı |
| `apps/desktop/src/renderer/sekmeler/Ortamlar.tsx` | Ortamlar sekmesi: Coolify panelleri, arama, onay bekleyen kartlar |
| `apps/desktop/src/renderer/sekmeler/projeler/pano.ts` | Proje kartının canlı/demo/Coolify satırı ve klasör yolu |
| `apps/desktop/src/renderer/tasarim/Rozet.tsx` | Durum rozeti, nokta ve sayaç şeridi (ikon + metin) |

## Fatura renderer

| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/sekmeler/finans/FaturaKuyrugu.tsx` | Fatura kuyruğu, host'ta sınıf süzgeci, kart açma (`fatura.kartAc` kimliğiyle Onay kutusu), fatura varsayılanı ve alacak işareti (`fatura.ayarKaydet`, `fatura.gerekli`) |
| `apps/desktop/src/renderer/sekmeler/finans/faturaGosterim.ts` | Fatura etiketleri |
| `apps/desktop/src/renderer/sekmeler/finans/fatura.css` | Kuyruk özet düzeni |
| `apps/desktop/src/renderer/sekmeler/onay/FaturaFormu.tsx` | Fatura eylem formu (toplu "fatura gerekmez" gerekçesi dahil) |
| `apps/desktop/src/renderer/sekmeler/onay/faturaMantik.ts` | Fatura girdisi doğrulama |
| `apps/desktop/src/renderer/sekmeler/onay/FaturaTaslakMetni.tsx` | Kopyalanabilir fatura taslağı; toplu kartta adet, toplam, tarih aralığı, kalan |
| `apps/desktop/src/renderer/sekmeler/musteriler/FaturaTablosu.tsx` | Müşterinin faturaları |

## Ek iş fiyatlandırması renderer

| dosya | ne yapar |
|---|---|
| `apps/desktop/src/renderer/sekmeler/IsKabulKabugu.tsx` | İş kabul ve ek iş modu geçişi |
| `apps/desktop/src/renderer/sekmeler/ekis/EkIsModu.tsx` | İş türü seçici (Ek iş / Yeni site); ek işte kapsam ve fiyat kartı girişi |
| `apps/desktop/src/renderer/sekmeler/finans/Tarife.tsx` | Etkin tarife ve kararlar |
| `apps/desktop/src/renderer/sekmeler/finans/Kalibrasyon.tsx` | Kalibrasyon ve katalog onayı |
| `apps/desktop/src/renderer/sekmeler/onay/FiyatKartlari.tsx` | Fiyat, katalog, taksit kartları ve yeni site kartı gövdesi (form: `SiteKartFormu`) |
| `apps/desktop/src/renderer/sekmeler/musteriler/EkIsler.tsx` | Müşteriye ait fiyat kararları |
| `apps/desktop/src/renderer/sekmeler/ekis/SiteIsiFormu.tsx` | Yeni site işi: müşteri (isteğe bağlı), backend, kalemler → `siteIsi.kartAc` |
| `apps/desktop/src/renderer/sekmeler/ekis/KalemListesi.tsx` | Ek iş ve yeni site formlarının ortak kalem düzenleyicisi |
| `apps/desktop/src/renderer/sekmeler/finans/kalibrasyonTaslagi.ts` | Nötr, rakamsız kalibrasyon başlangıç taslağı; sahibe özgü rakamlar host `onDolgu`'dan (ofis.yaml `fiyat.kalibrasyonOnDolgu`) |
| `apps/desktop/src/renderer/sekmeler/finans/kalibrasyonFormu.ts` | Saf: kalibrasyon taslağı ↔ form alanları, taslak/`onDolgu`'dan ön doldurma, boş isteğe bağlı alan null |
| `apps/desktop/src/renderer/sekmeler/onay/kdv.ts` | Saf: faturalı işte gösterilen "+KDV · Toplam" satırı (tutarlar KDV hariç) |
| `apps/desktop/src/renderer/sekmeler/onay/SiteKartFormu.tsx` | Yeni site kartı formu: müşteri varsa "Showcase'e ana teklif yaz" (başlık, geçerlilik, şirketli müşteri seçimi `musteri.liste`) ve ikinci düğme yalnız yerel onay; yoksa yalnız yerel onay |
| `apps/desktop/src/renderer/sekmeler/onay/FaturaliKutusu.tsx` | "Faturalı iş" kutusu ve KDV satırı (fiyat ve site formlarının ortağı) |
| `apps/desktop/src/renderer/ortak/kurGosterim.ts` | Saf: kur, döviz ve TL tahsilat metni ("100 $ · 5.063 TL alındı · kur 50,63 (TCMB 24 Kas)"; müşteri detayı ödeme satırı `tahsilat`), elle kur ayrıştırma |
| `apps/desktop/src/renderer/sekmeler/finans/Kurlar.tsx` | Finans özetinde küçük Kurlar listesi (`kur.liste`: son TCMB bültenleri ve elle girilen kurlar; kayıt modunda gizli) |
| `apps/desktop/src/renderer/sekmeler/finans/TumKayitlar.tsx` | Finans özetinde "Tüm kayıtlar": 30 gün sınırı olmayan açık alacaklar (ay gruplu), yenileme takvimi, tahsilat geçmişi (`musteri.finansDokumu`; kayıt modunda çizilmez) |
| `apps/desktop/src/renderer/sekmeler/finans/dokumMantik.ts` | Saf: döküm arama süzgeci, ay grupları, para birimi başına toplam |
| `apps/desktop/src/renderer/sekmeler/finans/hataOzeti.ts` | Saf: yenileme hata geçmişi; son başarıdan eski hatalar çözülmüş, aynı mesaj tek satır |
| `apps/desktop/src/renderer/sekmeler/onay/BackendSorusu.tsx` | Bakım kartında tarife: "Backend var mı?" (100 $ / 200 $), panel bağı notu, birim uyumsuzluğu |
| `apps/desktop/src/renderer/sekmeler/musteriler/YerelBilgi.tsx` | Müşteri detayında yerel backend işareti ve hizmet başına "ödeyecek" etiketi (`musteri.yerel*`) |
| `apps/desktop/src/renderer/sekmeler/Kisisel/useGorevYazim.ts` | Google Tasks yazımı: iyimser tamamlama, ekle/güncelle/sil RPC'leri, hata ve liste tazeleme |
| `apps/desktop/src/renderer/sekmeler/Kisisel/GorevSatiri.tsx` | Görev satırı: tamamla kutusu, satır içi düzenle, `<dialog>` onaylı sil, hata kutusu |
| `apps/desktop/src/renderer/sekmeler/Kisisel/GorevEkle.tsx` | "+ Görev" formu: başlık, gün, birden çok Google liste seçimi |
