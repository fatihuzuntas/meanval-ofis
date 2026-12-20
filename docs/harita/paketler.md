# Harita — Diğer paketler, uygulamalar, araçlar ve belgeler
Son doğrulama: 27 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller.

Genel: pnpm workspace (`apps/*`, `packages/*`, `tools/*`). Her TS paketi `exports["."]`: koşul `@ofis/kaynak` → `src/index.ts`, `default` → `dist/index.js` (`@ofis/cep` hariç; Vite uygulaması). Tek paket komutu kalıbı: `pnpm --filter <ad> typecheck|test|build`. Kök vitest: `vitest.config.ts` + `vitest.ortak.ts` (paket `vitest.config.ts` dosyaları `paketYapilandirmasi(...)` çağırır).
Kısaltma: `C/` = `packages/contracts/src/`, `R/` = `packages/role/src/`. Adı başka pakette de geçen dosyalar tabloda kısaltmalı ya da tam yolla.

## Paket özeti

| Paket (`package.json` adı) | Giriş | Testler | Tek paket test | Ne zaman bakılır |
|---|---|---|---|---|
| `@ofis/contracts` (`packages/contracts`) | `packages/contracts/src/index.ts` | `packages/contracts/test/` | `pnpm --filter @ofis/contracts test` | RPC/olay/şema/ofis.yaml/redaksiyon değişimi |
| `@ofis/mobil-protokol` (`packages/mobil-protokol`) | `packages/mobil-protokol/src/index.ts` | `packages/mobil-protokol/test/` | `pnpm --filter @ofis/mobil-protokol test` | Cep ↔ röle ↔ Mac şifreli zarf, eşleme, push kripto |
| `@ofis/role` (`packages/role`) | `packages/role/src/index.ts`, çalışma: `packages/role/src/main.ts` | `packages/role/test/` | `pnpm --filter @ofis/role test` | Cep rölesi (sunucu, kuyruk, push, soru) |
| `@ofis/sahne-model` (`packages/sahne-model`) | `packages/sahne-model/src/index.ts` | `packages/sahne-model/test/` | `pnpm --filter @ofis/sahne-model test` | Olay → karakter/balon/yürüyüş mantığı (three'siz) |
| `@ofis/yerlesim` (`packages/yerlesim`) | `packages/yerlesim/src/index.ts` | `packages/yerlesim/test/` (+ `__snapshots__/`) | `pnpm --filter @ofis/yerlesim test` | Bina/oda/kat yerleşimi, navGraph |
| `@ofis/cep` (`apps/cep`) | `apps/cep/index.html` → `apps/cep/src/main.tsx` | `apps/cep/test/` | `pnpm --filter @ofis/cep test` | Meanval Cep PWA (telefon) |
| `@ofis/sahte-cli` (`tools/sahte-cli`) | `tools/sahte-cli/src/index.ts`; bin: `sahte-claude`/`sahte-codex`/`sahte-agy` → `tools/sahte-cli/bin/` | `tools/sahte-cli/test/` | `pnpm --filter @ofis/sahte-cli test` | Sahte sağlayıcı CLI (ağsız test) |
| `tools/ofis-mac` (npm paketi değil) | `tools/ofis-mac/Sources/ofis-mac/main.swift` | yok | — | EventKit takvim/anımsatıcı okuma yardımcısı |
| `skills/yayin-oncesi` (Claude Code skill, npm paketi değil) | `skills/yayin-oncesi/SKILL.md`; betikler `skills/yayin-oncesi/scripts/` | yok (betikler `bash -n` ile denetlenir) | — | Yayın öncesi kontrol skill’i; `~/.claude/skills/` altına kopyalanır, SEO rol şablonu buna yönlendirir |

Not: `@ofis/host` → `docs/harita/host.md`, `@ofis/desktop` → `docs/harita/masaustu.md`, RPC listesi → `docs/harita/rpc.md`, veri → `docs/harita/veri-ofis-db.md`, `docs/harita/veri-kisisel.md`. İki tsconfig çalıştıran typecheck: mobil-protokol (`tsconfig.json` + `tsconfig.tarayici.json`), cep (`tsconfig.json` + `tsconfig.sw.json`).

## `packages/contracts` — tek şema kaynağı (zod)
Dosyalar `packages/contracts/src/` altında düz (alt dizin yok). Barrel: `packages/contracts/src/index.ts` (her modülü `export *`).

| Dosya | Tanımlar |
|---|---|
| `rpcMetot.ts` | `MetodSemasi`: bütün RPC metot adları (enum; `BAGLANTI_`/`BRIFING_`/`DEFTER_`/`HAFTALIK_`/`KESIF_`/`MOBIL_`/`MUSTERI_`/`MUSTERI_BAGI_`/`ONERI_`/`NETLESTIRME_METOTLARI` dizileri burada birleşir) — yeni RPC adı buraya |
| `rpc.ts` | İstek/yanıt zarfı, el sıkışma, `PROTOKOL_SURUMU`, hata kodları, `SONUC_SOZLESMELERI` (metot → sonuç şeması + kayıt modu sunumu), `KISISEL_METOTLAR` |
| `uzaktan.ts` | Remote Control: `gorev.uzaktanAdres` parametre ve sonuç şemaları |
| `gorevAkis.ts` | `gorev.akis` parametre/sonuç şemaları (`sonrakiOnceId` imleci) ve sonuç sözleşmesi (`GOREV_AKIS_SONUC_SOZLESMESI`, kayıtta verilir) |
| `tarayici.ts` | Claude in Chrome sözleşmeleri: tarayıcı kipi, `ChromeCihaziSemasi`, araç adı yardımcıları, adres sadeleştirme, `gorev.tarayiciGoruntu` şemaları |
| `olaylar.ts` | Ofis olay akışı (`OlaySemasi`, `type` ayırıcılı; koşu dalları `kosu.ts` ile eş) |
| `ofisYaml.ts`, `ofisYamlKurallar.ts` | `ofis.yaml` (surum 4) şeması; kurum ve çapraz referans kuralları |
| `redact.ts`, `sunum.ts`, `semaKumeleri.ts` | Redaksiyon, kayıt modu sunumu, şemalardan türetilen enum/alan adı kümeleri |
| `gorev.ts`, `kosu.ts`, `gorevSorusu.ts`, `calistir.ts`, `plan.ts`, `uzaktanIstek.ts` | Görev/koşu yaşam döngüsü, adaptör giriş-çıkış, ajanın seçenekli sorusu (`done.soru`, Claude AskUserQuestion ayrıştırma, `secimMetni`), ÇALIŞTIR, GM (router) planı, telefondan gelen çalıştırma isteği |
| `intake.ts`, `intakeTaslaklar.ts`, `m1a.ts` | İş Kabul taslağı; yarım taslak listesi; M1a onay/kayıt/kurulum RPC şemaları (`intake.durum`, `intake.onayHazirla` ...) |
| `finans.ts`, `finansEtiketleri.ts`, `kfinans.ts`, `abonelik.ts` | Finans görünümü + tek vade takvimi, ekran etiketleri, kişisel finans raporu, kasa fatura/abonelik |
| `ilan.ts` | İş ilanı: `IlanAyariSemasi` (`kisisel.ilan`), `ILAN_METOTLARI` (5), `ILAN_SEMALARI`, `ILAN_HATA_KODLARI`, `IlanGuncellendiOlaySemasi`, `ilanSirketAdresiHatasi` (LinkedIn/http/kimlik bilgili adres ret) |
| `kaynak.ts` | Kaynak izleyici: `KAYNAK_METOTLARI` (`kaynak.durum`), `KAYNAK_HATA_KODLARI` (`disk_dolu`, `bellek_kritik`), `KaynakKademesiSemasi`, `KaynakGunlukTuruSemasi`, `KaynakDurumParamsSemasi`, `KaynakDurumSonucuSemasi` |
| `takvim.ts`, `hatirlatma.ts`, `not.ts`, `simdi.ts`, `brifing.ts`, `haftalik.ts`, `rutin.ts` | Takvim + Google bağlantısı, hatırlatma (`ILAC_ACIK` = false), notlar/yapılacaklar, "Şimdi" (süreç/çalışan/uygulama/oturum), brifing, haftalık, AI rutini/telafi |
| `yasam.ts` | Proje yaşam döngüsü: proje panosu, durum değiştir (salon/arşiv), klasör yolu ayarla |
| `envanter.ts`, `git.ts`, `ortamlar.ts`, `defter.ts`, `ek.ts` | GitHub envanteri, git kapısı (kanca onayı, atıf bulgusu, push kartı), Ortamlar (Coolify), proje defteri, dosya ekleri (parça yükleme sınırları) |
| `kesif.ts` | Keşif: alan adı sicili (RDAP; `.tr` whois) ve DNS gözlemi RPC'leri (`KESIF_METOTLARI`, `KESIF_SEMALARI`), `AlanAdiSemasi`, uyarı eşiği 45 gün |
| `bakim.ts` | `BAKIM_METOTLARI`, `BAKIM_SEMALARI`, bakım kartı verileri ve `OneriGirdisiSemasi` (fatura girdileri `fatura.ts`'ten, fiyat girdileri `fiyat.ts` `FIYAT_GIRDILERI`'nden) |
| `fatura.ts` | Fatura kuyruğu RPC'leri (`FATURA_METOTLARI`, `FATURA_SEMALARI`: kuyruk, kartAc, ayar, ayarKaydet, gerekli), fatura varsayılanı, toplu "fatura gerekmez" kartı (`fatura_toplu_muaf`, `FATURA_TOPLU_AZAMI`), sınıf ve neden enumları, `FATURA_GIRDILERI`, fatura kartı verileri, `FATURA_HATA_KODLARI`; belge türü ve durumu `musteri.ts`'te (`FaturaBelgeTuruSemasi`, `FaturaDurumuSemasi`) |
| `fiyat.ts` | Ek iş fiyatı: `FIYAT_METOTLARI`, `FIYAT_SEMALARI`, kalem/karmaşıklık/efor bandı/düzeltme sözlükleri, `REFERANS_SENARYOLAR` (fiyatsız), kalibrasyon ve katalog şemaları (senaryo isteğe bağlı, site bantları, bakım tarifesi, KDV oranı), motor girdi/sonucu, kart verileri (`ek_is_fiyati`, `katalog_guncelleme`, `teklif_taksidi`; `site_fiyati` `siteFiyat.ts`'te), `FIYAT_GIRDILERI` (site kartından Showcase ana teklifi `showcase_ana_teklif` dahil), `FIYAT_HATA_KODLARI`, `TAKSIT_KARTI_ACIK` (kapalı); TL değeri yok |
| `ekIs.ts` | İş Kabul ek iş modu: `EK_IS_METOTLARI`, `EK_IS_SEMALARI` (`ekIs.kapsam`, `ekIs.kartAc`), kapsam kalemi (bakım işaretli, yerel metin), kart açma sonucu (`kart`, `bakim_kapsaminda`, `kalibrasyon_gerekli`, `efor_gerekli`), `EK_IS_HATA_KODLARI`; kalem girdisi `FiyatGirdisiSemasi`'nden (fiyat alanı yok) |
| `siteFiyat.ts` | Yeni site bedeli: `SITE_ISI_METOTLARI`, `SITE_ISI_SEMALARI` (`siteIsi.kartAc`), backend `var/yok`, dayanak (`bant_ortasi/efor/bant_tabani/bant_tavani`), `site_fiyati` kart verisi |
| `kur.ts` | Döviz kuru ve TL tahsilat: 10^4 ölçekli kur (`KUR_OLCEK`, `KurE4Semasi`), `KurBilgisiSemasi` (bakım kartlarının `kur` alanı), `karsilikKurus`/`tlKarsiligi` (yarım yukarı, Showcase ile aynı), tahsilat eşikleri (`TAHSILAT_TAM_ESIK_BP`, `TAHSILAT_BANT_BP`), `kur.liste` şemaları |
| `musteriYerel.ts` | Müşterinin yalnız Ofis'teki bilgisi: `MUSTERI_YEREL_METOTLARI`, `MUSTERI_YEREL_SEMALARI` (`musteri.yerel`, `musteri.yerelKaydet`), backend durumu ve kaynağı, ödeyecek etiketi |
| `musteriEksik.ts` | Eksikler: `MUSTERI_EKSIK_METOTLARI` (`musteri.eksikler`, `musteri.eksikKartAc`), `MUSTERI_EKSIK_SEMALARI`, `EksikAlanSemasi`, eksik müşteri/hizmet/teklif şemaları, `YeniHizmetSemasi` (`alan_adi/sunucu/mail`), saf `sahiplikSorunlari` (Showcase birleşik satır kurallarının portu; host ve renderer paylaşır), `KayitDuzeltmeVerisiSemasi` (`kayit_duzeltme` kart verisi) |
| `musteri.ts` | Müşteri yansıması RPC'leri (`MUSTERI_METOTLARI`, `MUSTERI_SEMALARI`: liste, detay, eşitle, finans dökümü `MusteriFinansDokumuSonucuSemasi`), sahiplik enumları (`HesapSahibiSemasi`, `OdeyenSemasi`, `YansitmaKipiSemasi`, `MusteriIliskisiSemasi`), `MusteriKimligiSemasi`; ödeme yönü `OdemeYonuSemasi` `finans.ts`'te |
| `musteriBagi.ts` | Müşteri bağı RPC'leri (`MUSTERI_BAGI_METOTLARI`, `MUSTERI_BAGI_SEMALARI`: baglar, bagEkle, bagKarar, bagSil), `MusteriBagiTuruSemasi`, gösterim alanları |
| `musteriIslem.ts` | Eksikler işlem kartları: `MUSTERI_ISLEM_METOTLARI` (`musteri.eksikIslemAc`), `MUSTERI_ISLEM_SEMALARI`, `OdemeSilmeVerisiSemasi`, `TeklifDuzeltmeVerisiSemasi` (isteğe bağlı açılış anlığıyla) |
| `oneri.ts` | Onay kutusu RPC'leri (`ONERI_METOTLARI`, `ONERI_SEMALARI`), kart türleri (fiyat kartları `FiyatOneriTuruSemasi`, `FiyatEylemiSemasi` `fiyat.ts`'ten) ve `OneriVerisiSemasi` (tür ayırıcılı; `kayit_duzeltme` kartı `musteriEksik.ts`'ten), `OneriGuncellendiOlaySemasi`, `ONERI_HATA_KODLARI` |
| `netlestirme.ts` | Netleştirme masası RPC'leri (`NETLESTIRME_METOTLARI`, `NETLESTIRME_SEMALARI`), `NetlestirmeTaslakSemasi`, `NetlestirmeKartiSemasi`, `NetlestirmeKartDurumuSemasi`, `NetlestirmeGuncellendiOlaySemasi`, `NETLESTIRME_HATA_KODLARI` |
| `hesap.ts`, `calisan.ts`, `yetenek.ts`, `baglanti.ts` | Hesaplar (ekle/kaldır/etiket/bağlantı testi), salt-okuma çalışan listesi, yetenek/probe/"Kim ne yapabilir", Bağlantılar (Telegram/PIN/Coolify token) |
| `politika.ts`, `bildirim.ts`, `kalkan.ts`, `uzlastirma.ts` | Bildirim politikası kabul kartı, Mac bildirim kanalı (host↔main), kalkan: eylem önerisi/kartı + `onay.coz`, bağlantı uzlaştırması (D7/D8: bekleyen onay, açık eylem, görev listesi) |
| `sahne.ts` | `sahne.yerlesim` sözleşmesi |
| `terminal.ts` | Gömülü Claude terminali: 11 `terminal.*` + 2 `kanca.*` (`TERMINAL_METOTLARI`), hata kodları, kanca olay ve kalkan olgu şemaları, itme çerçeveleri `terminal.veri/durum/sahne`; bkz. `terminal.md` |
| `mobil.ts` | `ofis.yaml` `mobil` bölümü + masaüstü mobil RPC'leri (`MOBIL_METOTLARI`) |
| `C/git.ts` | Git kapısı: kanca onay isteği, atıf bulgusu, push kartı, anlık görüntü |
| `C/kosu.ts` | Koşu sözleşmesi: adaptörlerin ortak giriş/çıkış şemaları (tek kaynak) |

Yeni RPC: ad `rpcMetot.ts` (ya da `*_METOTLARI`) → şema → sonuç `rpc.ts` `SONUC_SOZLESMELERI` (kişisel: `KISISEL_METOTLAR`) → host işleyicisi (`docs/harita/rpc.md`).
Testler: `packages/contracts/test/*.test.ts` (ofisYaml, rpc, redact, sunum, sunumSema, mobil, baglanti, defter, kesif, musteri, not, olaylar, hesap, bildirim, m13, kotaKredi vb.).

## `packages/mobil-protokol` — Cep protokolü (yalnız WebCrypto; tarayıcı + Node)
Giriş `PROTOKOL_SURUMU = 1` (`packages/mobil-protokol/src/index.ts`).

| Dosya (`packages/mobil-protokol/src/`) | Ne yapar |
|---|---|
| `zarf.ts`, `muhur.ts` | Uçtan uca zarf (imza), mühür (X25519 + HKDF + AES-GCM) |
| `yukler.ts` | Şifreli yük birlikleri ve tür sınıfları (telefon→Mac `is.gonder`, `is.ek`, `onay.karar`, `calistir.iste`, `gorev.tamamla`, `gorev.ekle`, `gorev.guncelle`, `gorev.sil` ...; Mac→telefon `is.durum`, `proje.liste`, `bugun.paket` ...) |
| `anahtar.ts`, `kimlik.ts`, `b64.ts`, `kanonik.ts` | Anahtar üret/içe-dışa aktar, kimlik biçimi, base64url, kanonik JSON |
| `esleme.ts` | QR + SAS eşleme |
| `http.ts`, `ws.ts`, `role.ts` | İmzalı HTTP, röle WS çerçeveleri (Mac-önce `soru.*` dahil), röle HTTP gövde şemaları + push düz metni |
| `packages/mobil-protokol/src/isYanit.ts` | `is.yanitla` yükü (bitmiş telefon işine yanıt; `IS_YANIT_SINIRI`), `is.sonuc.soru` şeması (`IsSorusuSemasi`) ve `isSecimMetni` |
| `packages/mobil-protokol/src/isEk.ts` | Telefon→Mac `is.ek` fotoğraf parçası, `ekler` kimlik listesi, `EK_TEL_*` sınırları ve `IsGonderYukuSemasi` |
| `packages/mobil-protokol/src/terminalEkran.ts` | Gömülü terminal telefonda: `terminal.ekran.iste`, `terminal.tus` (`TERMINAL_TUSLARI`), `terminal.kapat` (telefon→Mac, `anlik`) ve canlı `terminal.ekran` (Mac→telefon, ≤ 80 satır × 300 karakter) |
| `packages/mobil-protokol/src/yonetici.ts` | Yönetici (root) komutu: `yonetici.liste` (Mac→tel; özet alanı yok), `yonetici.karar` (64 bayt imza), `yonetici.anahtar` (32 bayt açık anahtar); `yoneticiOnayMetni` (imzalanan metin `meanval-kok/v1/onay`), `parmakIzi`, `YASAK_KARAKTER`, `komutGecerliMi`/`cwdGecerliMi` (Cc/Cf/Zl/Zp/Cs/Co, boşluk dışı Zs ve açık liste yasak; NFC; cwd mutlak), `yoneticiRozetleri` (Cep ve host ortak risk rozetleri); vektörler `packages/mobil-protokol/test/vektorler/yonetici-onay.json`, karakter kuralı `yonetici-karakter.json` (Swift `meanval-kok` de kullanır) |
| `packages/mobil-protokol/src/masaIs.ts` | Faz 5 yükleri: `is.durdur` (telefon→Mac), `is.liste` (`MasaIsiSemasi`), `kota.ozet`; `IS_ASAMALARI` |
| `packages/mobil-protokol/src/soru.ts` | Soru isteği şemaları, ortak sistem istemi (`SORU_SISTEM_ISTEMI`), Mac-önce süreleri (8 sn kabul, 60 sn yanıt), ret nedeni ve SSE `kaynak` şeması |
| `webpush.ts`, `vapid.ts` | Web Push şifreleme (RFC 8291/8188), VAPID JWT |
| `pushUc.ts` | Push abonelik uç noktası şeması `PushUcSemasi` (https; geliştirmede loopback http), `yukler.ts` yeniden dışa verir |
| `ttl.ts`, `tekrar.ts`, `hatalar.ts` | Yük sınıfı/TTL, tekrar oynatma koruması, hata kodları |
| `packages/mobil-protokol/src/anahtar.ts` | X25519/Ed25519/P-256 anahtar üretimi, içe/dışa aktarma (WebCrypto) |
| `packages/mobil-protokol/src/esleme.ts` | QR + SAS eşleme yükleri ve doğrulaması |

Testler: `packages/mobil-protokol/test/` (`zarf`, `esleme`, `semalar`, `isEk`, `soru`, `webpush`, `vapid`, `temel`).

## `packages/role` — Cep rölesi (tek bulut parçası; Docker)
README: `packages/role/README.md` (ortam değişkenleri, yerel çalıştırma). Docker: `packages/role/Dockerfile` (+ `Dockerfile.dockerignore`). Betik: `pnpm --filter @ofis/role vapid-uret`.

| Yol (`packages/role/src/`) | Ne yapar |
|---|---|
| `main.ts`, `sunucu.ts`, `ayar.ts`, `log.ts`, `db.ts` | Giriş, node:http + ws (`/v1/ws`) kurulumu, ortam→ayar, log, `role.db` şeması (`SEMA`) |
| `http/` (`yonlendirici`, `imza`, `hiz`, `statik`, `yanit`) | `/v1/*` rotaları, imza doğrulama, hız sınırı, PWA statik sunum |
| `ws/` (`yonetici`, `baglanti`) | WS bağlantıları |
| `kuyruk/` (`depo`, `teslim`) | Şifreli zarf kuyruğu (`zarf` tablosu), teslim/yön denetimi |
| `cihaz/` (`depo`, `esleme`) | Cihaz kaydı, QR eşleme sahiplik doğrulaması |
| `push/` (`depo`, `gonderici`, `zamanlayici`) | Web Push planı (`push_plan`) ve gönderimi |
| `soru/` (`servis`, `macYolu`, `istemci`, `gemini`, `anthropic`, `sse`, `butce`, `istem`) | Soru-cevap modülü (ayrı `soru.db`, günlük token tavanı; metin diske yazılmaz) |
| `araclar/vapidUret.ts` | VAPID anahtar üretici |
| `R/log.ts` | İzinli alanlı röle logu; gövde, metin, IP yazılmaz |
| `R/http/hiz.ts` | Bellek içi token kovası hız sınırı, istemci adresi |
| `R/http/imza.ts` | İmzalı telefon istekleri: `X-Cep-*` başlıkları, saat ve tekrar penceresi |
| `R/http/statik.ts` | PWA statik sunumu: yol geçişi reddi, `sw.js` önbelleksiz, SPA yedeği |
| `R/http/yanit.ts` | `RoleHatasi`, güvenlik başlıkları (CSP), JSON/hata yanıtı yazıcıları |
| `R/ws/baglanti.ts` | Tek WS bağlantısı: merhaba → meydan → kanıt → hazır, nabız |
| `R/kuyruk/depo.ts` | `KuyrukDeposu`: şifreli zarf kuyruğu, birleştirme, süre dolumu, bayt sınırı (toplam ve sayfa başına `SAYFA_BAYT_EN_COK` 4 MB) |
| `R/cihaz/depo.ts` | `CihazDeposu`: cihaz kaydı (bekliyor → etkin → iptal), tek etkin telefon |
| `R/push/depo.ts` | `PushDeposu`: zamanlı şifreli push planı, cihaz başına atomik değişim |
| `R/push/gonderici.ts` | `PushGonderici`: VAPID'li Web Push gönderimi, izinli uç denetimi |
| `R/soru/servis.ts` | `SoruServisi`: doğrulanmış soru akışı, bütçeye yalnız token sayısı |
| `R/soru/macYolu.ts` | `MacSoruYolu`: Mac çevrimiçiyse soru önce WS ile Mac'e (`soru.sor`); ilk parçadan önce ret/süre/kopma → API yolu, sonra → SSE hata; bütçeye işlemez |
| `R/soru/istemci.ts` | Sağlayıcıdan bağımsız soru adaptör arayüzü (`SoruIstemcisi`), hata tipleri |
| `R/soru/gemini.ts` | Gemini adaptörü: SDK'sız fetch + SSE (`streamGenerateContent`), ret/kullanım eşlemesi, 4 MB yanıt sınırı |
| `R/soru/anthropic.ts` | Anthropic SDK adaptörü (araçsız, düşük çaba); arayüzü geriye dönük yeniden dışa aktarır |
| `R/soru/istem.ts` | Sistem istemi: `@ofis/mobil-protokol` `SORU_SISTEM_ISTEMI` yeniden dışa verimi (`ÖNERİLEN İŞ:` satırı) |
| `R/soru/sse.ts` | Server-Sent Events yazıcısı: `kaynak`, `parca`, `bitti`, `hata` olayları |

Testler: `packages/role/test/` (`esleme`, `kuyruk`, `push`, `soru`, `macSoru`, `gemini`, `ws`, `hiz`, `statik`, `kanarya`, `ayar`; yardımcı `yardimci.ts`).
### Röle veritabanları
Kaynak: `packages/role/src/db.ts` (`SEMA`, `PRAGMA user_version` = 1), `packages/role/src/soru/butce.ts` (`SEMA`). Yabancı anahtar kısıtı yok; ilişkiler mantıksal (kolon adından). İndeksler: `zarf_alici (alici, no)`, `zarf_birlesim (alici, birlesim)`, `push_plan_sonraki (durum, sonraki)`.

`role.db` (8 tablo):
```mermaid
erDiagram
  ayar {
    text anahtar PK
    text deger
  }
  cihaz {
    text id PK
    text ed_pub
    text x_pub
    text durum
    text esleme_id FK
    integer olusturuldu
    integer guncellendi
    text push_endpoint
    text push_durum
    integer push_plan_bitis
  }
  esleme {
    text id PK
    text durum
    integer bitis
    text cihaz_id FK
    text katilim_json
    integer olusturuldu
  }
  zarf {
    integer no PK
    text id UK
    text yon
    text gonderen
    text alici
    text birlesim
    integer bitis
    integer boyut
    text json
  }
  gorulen_zarf {
    text id PK
    integer saklama_bitis
  }
  suresi_dolan {
    text id PK
    text gonderen
    integer zaman
  }
  push_plan {
    text push_id PK
    text cihaz_id FK
    integer zaman
    text govde
    integer ttl_sn
    text aciliyet
    text konu
    integer ertele_dk
    integer ertele_hak
    text durum
    integer sonraki
    integer deneme
    integer gonderildi_at
  }
  http_imza {
    text imza PK
    integer bitis
  }
  esleme |o--o| cihaz : "cihaz_id"
  cihaz |o--o| esleme : "esleme_id"
  cihaz ||--o{ push_plan : "cihaz_id"
```
Kaynak: `packages/role/src/db.ts` `SEMA`. CHECK değerleri: `cihaz.durum` bekliyor/etkin/iptal, `cihaz.push_durum` gecerli/gecersiz_uc, `esleme.durum` acik/katildi/tamam/reddedildi/suresi_doldu, `zarf.yon` tm/mt (Mac kimliği `MAC_KIMLIGI`), `push_plan.durum` bekliyor/ertelendi/gonderildi. `zarf.gonderen/alici` cihaz kimliği ya da Mac kimliği taşır (kısıt yok, çizilmedi); `gorulen_zarf`/`suresi_dolan` `id` değeri zarf kimliğidir (doğrulanmadı, bağ çizilmedi). Tablolar: `ayar` (anahtar/değer), `http_imza` (imza tekrarı).

`soru.db` (ayrı dosya, 2 tablo; soru metni/yanıt yazılmaz, yalnız sayaç):
```mermaid
erDiagram
  soru_gun {
    text gun PK
    integer kullanilan
    integer ayrilan
  }
  soru_saat {
    integer saat PK
    integer sayi
  }
```
Kaynak: `packages/role/src/soru/butce.ts` `SEMA` (günlük token tavanı + saatlik istek sayacı; iki tablo arasında ilişki yok).

## Ortam değişkenleri
Kaynakta ortamdan okunanlar (`rg "OFIS_|SAHTE_|ROLE_"`; `OFIS_*_BEGIN/END` ayraçları ve sabit adlar hariç). Röle: `packages/role/README.md`; `ZORLA=1` aynı sürümü yeniden kurar (`tools/uygulama-guncelle.sh`).

| Ad | Okuyan dosya | Anlamı |
|---|---|---|
| `OFIS_VERI_DIZINI` | `packages/host/src/yollar.ts`, `apps/desktop/src/main/yollar.ts` | Veri dizini (varsayılan `~/Library/Application Support/MeanvalOfis`, geliştirmede `MeanvalOfis-gelistirme`); `--veri-dizini` önce gelir |
| `OFIS_YAML` | `packages/host/src/yollar.ts` | `ofis.yaml` yolu (varsayılan `~/MeanvalOfis/ofis.yaml`) |
| `OFIS_SOCK`, `OFIS_RUN_ID`, `OFIS_KANCA_TOKEN` | `packages/host/src/git/kancaBetikleri.ts` (yazan: `packages/host/src/surec/ortam.ts`) | Git kancası betiğinin host soketine bağlanma bilgisi (soket yolu, koşu, token) |
| `OFIS_SOCK`, `OFIS_KANCA_TOKEN`, `OFIS_TERM_ID` | `packages/host/src/terminal/pty.ts` `terminalOrtami` (yazan; okuyan `packages/host/src/terminal/kancaIstemci.ts` ürettiği `kanca-istemci.mjs`) | Gömülü terminal PTY ortamı: soket yolu, terminal koşusuna bağlı token, terminal kimliği (diğer ortam beyaz listesi: `terminal.md` § Güvenlik); `ofis-yonetici` de bunları okur (token atfı, yönetici soketi aynı dizinde) |
| `OFIS_YONETICI_SOCK` | `packages/host/src/yonetici/istemci.ts` `soketYoluBul` (yazan: `packages/host/src/baslat/yonetici.ts` sarıcısı `~/.local/bin/ofis-yonetici`) | `ofis-yonetici`'nin yönetici soketi; yoksa kanca soketinin dizinindeki `yonetici.sock` |
| `OFIS_SDK_KOKU` | `packages/host/esbuild.config.mjs` | Host paketlenirken Claude SDK kökü (bağımlılık yoksa) |
| `OFIS_RENDERER_URL`, `OFIS_GELISTIRME_BETIK_OZETI` | `apps/desktop/src/main/index.ts` (yazan: `apps/desktop/scripts/gelistir.mjs`) | Geliştirme: Vite renderer adresi ve satır içi betik özeti (yalnız paketlenmemiş uygulama, yerel http) |
| `OFIS_DENEME_BILDIRIMI` | `apps/desktop/src/main/index.ts` | `1` ise deneme bildirimi gösterilir |
| `OFIS_HOST_VERI` | `tools/uygulama-guncelle.sh` | Otomatik kurulumun host veri dizini (varsayılan `~/Library/Application Support/MeanvalOfis`) |
| `OFIS_GUNCELLEME_KAPALI` | kullanıcının kendi git kancası (repo kanca göndermez) | Doluysa commit sonrası otomatik kurulum atlanır |
| `SAHTE_SENARYO` | `tools/sahte-cli/bin/sahte.mjs` | Sahte sağlayıcının oynatacağı JSONL senaryo yolu (zorunlu) |
| `SAHTE_SAHIP_PID` | `tools/sahte-cli/bin/sahte.mjs` | Sahip süreç ölünce sahte süreç kendini kapatır |
| `SAHTE_ARGV_DOSYASI`, `SAHTE_ENV_DOSYASI`, `SAHTE_STDIN_DOSYASI` | `tools/sahte-cli/bin/sahte.mjs` | Testin görmesi için argv / ortam anahtarları / stdin'i dosyaya yazar |
| `SAHTE_KANARYA`, `SAHTE_KANARYA_DOSYASI` | `tools/sahte-cli/bin/sahte.mjs` | Sır sızıntısı kanaryası: argv/stdin/env'de geçerse sonuç dosyasına yazılır |
| `ROLE_PORT`, `ROLE_ADRES`, `ROLE_VERI_DIZINI`, `ROLE_GENEL_URL`, `ROLE_PWA_DIZINI`, `ROLE_GELISTIRME`, `ROLE_GUVENILIR_VEKIL` | `packages/role/src/ayar.ts` `OrtamSemasi` | Röle dinleme/dizin/PWA/geliştirme/vekil ayarları |
| `ROLE_MAC_ANAHTARI`, `ROLE_VAPID_ACIK`, `ROLE_VAPID_GIZLI`, `ROLE_VAPID_KONU`, `ROLE_PUSH_IZINLI_KOKLER` | `packages/role/src/ayar.ts` | Mac kimlik anahtarı, Web Push VAPID çifti ve izinli push kökleri |
| `ROLE_SORU_SAGLAYICI`, `ROLE_GEMINI_API_KEY`, `ROLE_ANTHROPIC_API_KEY`, `ROLE_SORU_MODEL`, `ROLE_GUNLUK_TOKEN_TAVANI`, `ROLE_SORU_CIKTI_TAVANI`, `ROLE_SORU_SAATLIK`, `ROLE_SAAT_DILIMI` | `packages/role/src/ayar.ts` (`soruSaglayiciSec`) | Soru modülü: sağlayıcı seçimi (açık seçim > Gemini > Anthropic; anahtar yoksa kapalı), model ve bütçe sınırları |
| `ROLE_ZARF_EN_BUYUK`, `ROLE_KUYRUK_EN_COK` | `packages/role/src/ayar.ts` | Zarf boyut ve kuyruk uzunluğu sınırları |

## `packages/sahne-model` — olay → görsel durum (three'siz)
Dosyalar `packages/sahne-model/src/`: `model.ts`+`cikti.ts`+`yuk.ts` (olay akışı → karakter/proje durumu, olay yükü okuma), `yonetmen.ts` (sunum kuyruğu, balon süresi, teslim kapısı), `gorsel.ts`+`balon.ts` (durum → poz/ekran, balonlar), `yuruyus.ts` (yerleşimden yürüyüş süresi), `ziyaretci.ts` (dış CLI ziyaretçileri), `terminal.ts` (gömülü terminal kanca olayı → geçici sahne durumu: istasyon, bekleme, alt ajan; `terminalSahnesi`), `demo.ts` (JSONL demo oynatıcı, `fixtures/demo/tanitim.jsonl`).

| Yol | Ne yapar |
|---|---|
| `packages/sahne-model/src/ziyaretci.ts` | Dış CLI ziyaretçileri: kimliksiz, sabit yuva, taşan sırada bekler |
Testler: `packages/sahne-model/test/` (`model`, `yonetmen`, `demo`, `m7`, `kahve`, `canliAktarim`, `limitSirasi`, `terminal`).

## `packages/yerlesim` — saf deterministik bina yerleşimi
Giriş (`packages/yerlesim/src/index.ts`): `layout()`, `yolBul`, `onerilenOfis`, `yedekOfis`, `ofisYamlGirdisi`, `katPlaniSec`, `patronKoltugu`, `salonDekorlari`, ölçütler. Dosyalar `packages/yerlesim/src/`: `layout.ts`+`tipler.ts`+`sabitler.ts` (ana `layout()`, tipler, metre ölçüleri), `girdi.ts`+`cozum.ts`+`kimlikler.ts`+`odaSecimi.ts` (yaml/envanter → girdi, oda/kanat çözümü, `prestijliMi`), `kat.ts`+`kanatlar.ts`+`anaBina.ts`+`seritDp.ts`+`yanBina.ts` (kat planı, kanat dizilimi, şerit DP, ortak alan), `patron.ts`+`salonDekor.ts`+`podYolu.ts` (patron odası, Bekleme Salonu, Yeni İş podları), `navGraph.ts`+`olcut.ts`+`tohum.ts` (Dijkstra yol, ölçütler, önerilen ofis tohumu `GM_ID`; `yedekOfis` canlı sahnenin nötr yedeği).

| Yol | Ne yapar |
|---|---|
| `packages/yerlesim/src/cozum.ts` | Girdi çözümü: kim hangi oda/kanat/ortak alanda; prestij kuralı |
| `packages/yerlesim/src/odaSecimi.ts` | Aktif proje sorumlusunun odası: kurum kanadı ya da ortak oda |
| `packages/yerlesim/src/patron.ts` | Patron odası: satır 0 kuzeybatı, iki kat geniş, oturansız |
| `packages/yerlesim/src/sabitler.ts` | Metre ölçüleri: koridor, oda, kapı, pod, bölge, raf |
| `packages/yerlesim/src/tipler.ts` | Yerleşim girdi/çıktı tipleri (1 birim = 1 m) |
Testler: `packages/yerlesim/test/` (`layout`, `navGraph`, `kat`, `patron`, `girdi`, `prestij`, `saglamlik`, `kurumTasma`, `ortakAlan`, `suitOlcusu`), anlık görüntüler `packages/yerlesim/test/__snapshots__/` (yerleşim değişince güncellenir), yardımcılar `packages/yerlesim/test/yardimci/`.

## `apps/cep` — Meanval Cep PWA (React 19, Vite; telefon)
Akışlar ve ekran ağacı: `docs/harita/cep.md`. Derleme: `vite build` + `vite build -c vite.sw.config.ts` (service worker ayrı). Dev: `pnpm --filter @ofis/cep dev`. Röle bu çıktıyı (`apps/cep/dist`) sunar.

Dosyalar: `docs/harita/cep.md` § Dosyalar (tek kaynak; ekran, bileşen, çekirdek, sw, stil, public, test dizinleri orada).

Yeni Mac→Cep yük türü: `packages/mobil-protokol/src/yukler.ts` + `apps/cep/src/cekirdek/durum.ts` + `apps/cep/src/cekirdek/isleyici.ts` (+ host tarafı `docs/harita/host.md`).

## `tools/` ve `fixtures/`
- `tools/sahte-cli` (`@ofis/sahte-cli`): senaryo JSONL, `SAHTE_SENARYO=<yol>` (okuyan `tools/sahte-cli/bin/sahte.mjs`); `tools/sahte-cli/bin/` (`claude`, `codex`, `agy` taklitçileri), `tools/sahte-cli/src/saglayicilar.mjs`, `tools/sahte-cli/senaryolar/` (`claude-basit`, `codex-basit`, `agy-basit`, `hata-cikisi`, `uzun-surer`), `tools/sahte-cli/test/`. Ayrıntı `tools/sahte-cli/README.md`.
- `tools/ofis-mac`: `tools/ofis-mac/Sources/ofis-mac/main.swift` takvim + anımsatıcı OKUMA (stdout tek JSON, surum 1; komutlar `durum`, `izin-iste takvim|animsatici`, `takvim|animsatici [--gun N]`). `swift build` bozuk; paketleme `swiftc` yedeği: `apps/desktop/scripts/paketMac.mjs` (`swiftcIleDerle`), testi `apps/desktop/test/paketMac.test.ts`. Host `execFile` ile çağırır; TCC izni yalnız MeanvalOfis.app açıkken.
  - `tools/ofis-mac/Package.swift`: SwiftPM manifesti (`swift build -c release`; Info.plist gömülür).
- `tools/meanval-kok/main.swift` yönetici komutlarını işler (`calistir`, `durum`, `iptal`, `kur`, `kaldir`). Kurulu yol `/Library/PrivilegedHelperTools/meanval-kok`, durum dizini `/var/db/meanval-kok/`. `apps/desktop/scripts/paketMac.mjs` ikiliyi `MeanvalOfis.app/Contents/Resources/meanval-kok` olarak paketler. Belge `docs/yonetici-komutlari.md`.
  - `tools/meanval-kok/Dogrulama.swift` imzalanan metni hesaplar ve Ed25519 imzasını doğrular.
  - `tools/meanval-kok/Durum.swift` kök durumunu, nonce defterini ve özet günlüğünü saklar.
  - `tools/meanval-kok/Surec.swift` komutu ayrı süreç grubunda verilen süre ve çıktı sınırlarıyla çalıştırır.
- `tools/uygulama-guncelle.sh` (main commit → paketle → `/Applications`; `docs/harita/masaustu.md`), `tools/showcase-token.mjs` (Showcase servis ucu token'ı üretir, Keychain'e yazar).
- `fixtures/providers/` (`claude/`, `codex/`, `agy/`: gerçek çıktı kayıtları, adaptör ayrıştırma testleri), `fixtures/gh/` (`gh` çıktı örnekleri), `fixtures/demo/tanitim.jsonl` (demo betiği).

## `docs/` — hangi belge ne için
- `docs/kurulum.md` (macOS kurulum), `docs/yonetici-komutlari.md` (telefondan imzalı yönetici komutu: güven modeli, kurulum, iptal), `docs/is-ilani.md` (iş ilanı takibi), `docs/sablonlar/` (rol çalışanı iş tanımı şablonları), `docs/YAPAY-ZEKA-REHBERI.md` (kavramlar, güvenlik modeli; kodla doğrula), `docs/harita/` (bu dizin).
