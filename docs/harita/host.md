# Harita: `packages/host/src/` (detached Node 24 host)
Son doğrulama: 27 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller.
Dosya dosya ayrıntı: `host-dosyalar.md` (adaptör alt dizinleri ve küçük modüller).

Testler: `packages/host/test/<aynı dizin adı>/` (kök dosya testleri `test/<ad>.test.ts`; uçtan uca `test/entegrasyon/`, `test/senaryo/`). Ortak sözleşmeler (şema, RPC adı, `TELEGRAM_ACIK` `baglanti.ts`, `ILAC_ACIK` `hatirlatma.ts`): `packages/contracts/src/`; tüm RPC adlarının tek listesi `rpcMetot.ts` `MetodSemasi`.
**Askıda:** Telegram (`TELEGRAM_ACIK=false`, `telegram/anahtar.ts` `telegramAcikMi`) ve ilaç (`ILAC_ACIK=false`, `kisisel/hatirlatma/anahtar.ts` `ilacAcikMi`) kapalı; kod duruyor, geliştirme yok. Yerine Meanval Cep (`mobil/`). Cep vade push'u: `mobil/bugun.ts` `VADE_SAATLI_GONDER` (şu an kapalı).

## Kök dosyalar
| Yol | Ne yapar | Semboller | Test |
|---|---|---|---|
| `packages/host/src/main.ts` | Host girişi: kilit, config, db, sunucu, kompozisyon | `hostBaslat`, `HostSecenekleri`, `CalisanHost` | `test/main.test.ts`, `mainTur3.test.ts` |
| `packages/host/src/index.ts` | Paket barrel'ı | `HOST_PAKETI` | `test/iskelet.test.ts` |
| `packages/host/src/db.ts` | `node:sqlite` sarmalı, tek yazar | `Db`, `dbAc` | `test/db.test.ts` |
| `packages/host/src/olayYazici.ts` | `event` tablosuna olay yazar, abonelere yayar | `OlayYazici` (`yaz`, `onayYaz`, `abone`, `dinle`, `sonOlayId`) | `test/olayYazici.test.ts` |
| `packages/host/src/yollar.ts` | Veri dizini, soket, db yolları | `yollariBelirle`, `OfisYollari` | `test/yollar.test.ts` |
| `packages/host/src/tekOrnek.ts` | Tek host kilidi, canlı soket yoklaması | `soketYokla`, `BaskaHostCanliHatasi` | `test/tekOrnek.test.ts` |
| `packages/host/src/kapanisBekcisi.ts` | Kapanışta takılmayı sınırlar | `takilmadanCik` | `test/kapanisBekcisi.test.ts` |
| `packages/host/src/saglayicilar.ts` | Sağlayıcı kimlik listesi | `SAGLAYICILAR` | - |

## Modül tablosu
| Dizin | Ne yapar | Giriş / önemli semboller | Test (`test/...`) |
|---|---|---|---|
| `packages/host/src/baslat/` | Servis kompozisyonu: hepsini kurar, RPC kaydeder | `index.ts` `servisleriKur`/`Kompozisyon`; `m3.ts` `m3Kur` (kalkan/git)/`yetenekKur`; `m5.ts` `m5Kur` (keşif tikini de kurar); `kesif.ts` `kesifKur`; `orkestrasyon.ts` `orkestraKur`/`gmKur`; `kisisel.ts` `kasaTutucuKur`/`hatirlatmaKatmaniKur`; `projeler.ts` `envanterKur`/`calistirKur`; `sahne.ts` `sahneMetotlariKaydet`; `tamYetki.ts` `baglantilarKur`; `yapilandirma.ts` `configIzleyiciBaslat`/`configMetotlariKaydet`; `tipler.ts` `ServisDikisleri`/`DurdurmaYigini`; `worktree.ts`; `blenderProfili.ts`; `yonetici.ts` `yoneticiAcilisKur`/`sariciYaz` (yönetici soketi, `~/.local/bin/ofis-yonetici` sarıcısı); `bosta.ts` `bostaMi`/`bostaIzleyiciBaslat` (bağlantı yok + aktif koşu yok + çalışan proje uygulaması yok + bekleyen bildirim yok + etkin takvim yok halinin `BOSTA_KAPANMA_MS` = 10 dk sürmesi → host kapanır) | `baslat/`, `entegrasyon/` |
| `packages/host/src/terminal/` | Gömülü Claude terminali: yan etkisiz hedef/hesap seçimi, kabuksuz `claude` PTY'si (node-pty), oturuma özel kanca ve kalkan, 16 ms/32 KiB akış + geri basınç + 2 MiB halka, hesap yalıtımlı geçmiş, tek canlı terminal/depo yazarı/Chrome yuvası; terminal baytı, prompt ve başlık DB/loga yazılmaz. Dosya dosya ayrıntı, akış, güvenlik, sınırlar: `docs/harita/terminal.md` | `servis.ts` `TerminalServisi`; `secim.ts`; `pty.ts`; `akis.ts`; `gecmis.ts`; `kancaRpc.ts`; `yuva.ts`; `depo.ts`; `rpc.ts`; kurulum `baslat/terminal.ts` `terminalKur`; token yetkisi `ipc/kancaYetki.ts` | `test/terminal/` |
| `packages/host/src/ipc/` | 0600 Unix soket JSON-satır RPC, token, abonelik | `sunucu.ts` `IpcSunucusu`; `metotlar.ts` `cekirdekMetotlariKaydet`; `token.ts`; `abonelik.ts` | `ipc/`, `test/sunucu.test.ts`, `test/token.test.ts`, `test/cerceve.test.ts` |
| `packages/host/src/migrations/` | `ofis.db` göçleri 001–026 (026 `terminal_oturumu`; `PRAGMA user_version`); 007 `orkestrasyon/goc.ts` `orkestra007`'de | `index.ts` `MIGRATIONLAR`/`migrationUygula`; tablo listesi aşağıda "Şema" | `test/migrations.test.ts`, `entegrasyon/goc.test.ts` |
| `packages/host/src/orkestrasyon/` | Görev→adım→koşu, kuyruk, kota, hesap, zincir, rapor | `servis.ts` `OrkestraServisi` (`olustur`, `iptal`, `devamEt`); `motor.ts` `OrkestraMotoru`; `kosu.ts` `kosuBaslat`; `kuyruk.ts`; `kota.ts`; `router.ts` `GmRouter`; `zincir.ts`; `rapor.ts` `raporEkle`; `rpc.ts`; `depo.ts`; `profil.ts` `SabitProfil`/`profilYaz` (koşuya sabitlenen `profil.json`); `yetenekKapisi.ts` `kosuYeteneginiDogrula` (yetenekli koşu için hazır probe şartı); `surecKaydi.ts` `pidKaydiYaz`/`kayitliGrubuSonlandir` (`kosular/<runId>/pid.json`); `devam.ts` `acilisKurtar` (yarım koşu `interrupted`, onay `expired`, görev `hata`), `yetimGruplariSonlandir`, `devamEdilebilir`; `kancaTemizligi.ts` `bitmisKancalariTemizle` (bitmiş koşunun git kanca dizini) | `orkestrasyon/`, `senaryo/orkestrasyon*.test.ts` |
| `packages/host/src/adapters/` | Sağlayıcı CLI/SDK sürücüleri, ortak `Adaptor` sözleşmesi | `ortak/sozlesme.ts` `Adaptor`; `claude/claudeAdaptor.ts`; `codex/codexAdaptor.ts`; `agy/agyAdaptor.ts`; `demo/`; `ortak/surecGrubu.ts`; `ortak/normalizer.ts`; `ortak/yetim.ts` `yetimTara`/`yetimleriSonlandir` (ppid=1 yetim torun taraması); tüm dosyalar "Adaptörler" bölümünde | `adapters/{claude,codex,agy,demo,ortak}` |
| `packages/host/src/kalkan/` | Araç/komut kararı, dış eylem reddi, onay kartı, öneri | `karar.ts` `degerlendir`; `servis.ts` `KalkanServisi`; `kancalar.ts` `kalkanKancalariKur`; `disRet.ts`; `oneri.ts`; `rpc.ts` (`onay.coz`) | `kalkan/` |
| `packages/host/src/git/` | Host git: yerel commit, push kartı, atıf tarama, kanca | `yerelCommit.ts`; `push.ts` `pushKartiHazirla`; `atif.ts` `atifTara`; `kanca.ts`; `bekci.ts`; `calistir.ts` `gitCalistir` | `git/`, `entegrasyon/kalkanGit.test.ts` |
| `packages/host/src/github/` | Repo envanteri, katkı, gh istemcisi, senkron | `senkron.ts` `EnvanterServisi`; `ghIstemci.ts`; `tekillestir.ts`; `katki.ts`; `depo.ts`; `rpc.ts` | `github/` |
| `packages/host/src/calistir/` | Proje çalıştırma: algıla, port, compose, log, sağlık, klon | `servis.ts` `CalistirServisi`; `yonetici.ts`; `algila.ts` `profilleriAlgila`; `port.ts`; `uzaktanGuvenlik.ts` `komutDenetle` | `calistir/`, `senaryo/calistir.test.ts` |
| `packages/host/src/hesaplar/` | Sağlayıcı hesapları, hesap dizinleri, giriş durumu | `servis.ts` `HesapServisi`; `dizin.ts`; `giris.ts`; `kayit.ts`; `rpc.ts` | `hesaplar/` |
| `packages/host/src/yetenek/` | CLI/MCP yetenek yoklaması, katalog, profil | `servis.ts`; `cliYoklama.ts`; `katalog.ts`; `probe.ts`; `durum.ts`; `depo.ts` | `yetenek/` |
| `packages/host/src/config/` | `ofis.yaml` çözümleme, onay bandı, onaylı depo, yazıcı | `cozumleyici.ts` `ofisYamlCozumle`; `yukleyici.ts`; `onayBandi.ts` `farkSiniflandir` (+ `coolifyOnayi.ts` panel bağı kuralı, `tarayiciOnayi.ts` Chrome kipi/cihaz gevşetmesi, `ilanOnayi.ts` `kisisel.ilan` şirket adresi/kaynak genişletme = `kalkan_gevsetme`, hesap/konu değişimi = `yetki_genisletme`; onaya dek önceki değer geçerli); `onayliDepo.ts`; `yazici.ts`; `etkinDeger.ts` | `config/` |
| `packages/host/src/cikis/` | Kayıt modu: takma ad, opak ad, sözlük, dışa çıkış süzgeci | `kayitModu.ts`; `cikis.ts` `cikisaHazirla`, `olayCikisi` (abonelik çerçevesi ve `gorev.akis` olay görünümü); `sozluk.ts`; `opakAd.ts`; `gorevGizliligi.ts` | `cikis/`, `test/cikis.test.ts`, `senaryo/kayit*.test.ts` |
| `packages/host/src/intake/` | İş kabul: konuşmadan taslak, kanıt, maske, kayıt | `rpc.ts` `intakeIsleyicileri`; `oturum.ts`; `cikarim.ts`; `kanit.ts`; `kaydet.ts` `IntakeKayit`; `maske.ts` | `intake/`, `senaryo/isKabul.test.ts` |
| `packages/host/src/kurum/` | Kurum eşleme, intake proje üretimi | `esleme.ts` `KurumEsleme`; `intakeProjesi.ts`; `rpc.ts` | `kurum/` |
| `packages/host/src/showcase/` | Meanval Showcase CRM/finans HTTP istemcisi ve şemalar | `istemci.ts`; `finansSemasi.ts`; `kesitSemasi.ts` (tam kesit); `anahtar.ts` (okuma/yazma/defter Keychain adları); `bag.ts` | `showcase/` |
| `packages/host/src/finans/` | Showcase finans özeti, hesap görünümü, yenileme | `zamanlayici.ts` `FinansServisi`; `hesap.ts` `finansGorunumuHesapla`; `istemci.ts`; `depo.ts`; `kayit.ts` | `finans/`, `senaryo/finans.test.ts` |
| `packages/host/src/kisisel/` | Şifreli kasa + kişisel modüller (kapı: `kapi.ts` `cikisKapisi`) | `kasa.ts` `kasaAc`/`KASA_MIGRATIONLARI`; `anahtar.ts`; `kasaDiski.ts`; `yedek.ts`; `abonelik/`; `kfinans/`; `notlar/` (`servis.ts`); `takvim/` (`servis.ts`, `eventkit.ts`, `googleKaynak.ts`); `ilan/` (iş ilanı servisi, depo, içe alma, e-posta/uyarı ayrıştırma); `hatirlatma/` (ilaç, askıda) | `kisisel/` (alt dizinler aynı ad) |
| `packages/host/src/google/` | Google OAuth PKCE, loopback, Takvim/Görev API | `oauth.ts`; `api.ts`; `sirDeposu.ts` (Keychain); `pkce.ts` | `google/` |
| `packages/host/src/baglanti/` | Uygulama içi Bağlantılar: sır yazma (Keychain), bot doğrulama | `servis.ts` `baglantiServisiKur`; `sirYazici.ts`; `telegramEsleme.ts`; `rpc.ts` | `baglanti/` |
| `packages/host/src/yonetici/` | Telefondan imzalı yönetici (root) komutu: `ofis-yonetici` isteğini 0600 `yonetici.sock`'tan alır, Cep onayını bekler, imzalı kararı `sudo -n` ile kök yardımcıya (`meanval-kok`, Swift) iletir; host imza üretemez, günlük içeriksiz | `index.ts` `yoneticiKur`; `istekler.ts` `YoneticiIstekleri` (en çok 3 bekleyen, saatte 20, 2 dk ömür); `soket.ts` `YoneticiSoketi`/`yoneticiSoketYolu`; `yardimci.ts` `KokYardimci` (`durum`, `calistir`); `rozetler.ts`; `gunluk.ts` `YoneticiGunlugu`; `istemci.ts` (esbuild → `ofis-yonetici.mjs`); açılış `baslat/yonetici.ts` | `yonetici/`, `baslat/yonetici.test.ts`, `mobil/yonetici.test.ts` |
| `packages/host/src/mobil/` | Meanval Cep köprüsü: röle WS, şifreli zarf, iş/onay/Bugün, push | `index.ts` `mobilKopruKur`; `baglanti.ts` `RoleBaglantisi`; `gelen.ts` `GelenIsleyici`; `giden.ts` `GidenKutusu`; `dagit.ts` `dagiticiKur`; `isler.ts`; `onaylar.ts`; `bugun.ts`; `pushPlan.ts`; `anliklar.ts`; `esleme.ts`; `depo.ts` `MobilDepo`; `rpc.ts`; `yonetici.ts` `MobilYonetici` (bayrak `YONETICI_CEP_GONDER`, açık; 13 Ara) | `mobil/` |
| `packages/host/src/telegram/` (ASKIDA) | Bot istemci, PIN oturumu, onay köprüsü, uzaktan komut | `gelen.ts`; `istemci.ts`; `onayKoprusu.ts`; `oturum.ts`; `uzaktanIstekler.ts`; `komut.ts` | `telegram/` |
| `packages/host/src/outbox/` | Bildirim kuyruğu ve kanal çalışanı | `depo.ts` (`notification_outbox`); `calisan.ts` `OutboxCalisani`; `politika.ts`; `telegram.ts`; `m5Sablonlari.ts`; `rpc.ts` `outboxMetotlariKaydet` | `outbox/` |
| `packages/host/src/bildirim/` | Mac bildirim kanalı + RPC | `macKanali.ts` `MacKanali`; `kayit.ts` | `bildirim/` |
| `packages/host/src/ozet/` | Günlük brifing, haftalık özet, anlık özet, yaşam döngüsü | `brifing.ts`; `haftalik.ts`; `anlik.ts`; `kuyruk.ts`; `yasamDongusu.ts` | `ozet/` |
| `packages/host/src/vade/` | Fatura/abonelik vadesi üretimi ve kuyruğa alma | `uretici.ts`; `birlestir.ts`; `kuyruk.ts`; `teslimGrubu.ts` | `vade/` |
| `packages/host/src/rutinler/` | Zamanlı rutinler, LaunchAgent, günlük tavan | `servis.ts`; `takvim.ts` `rutinSonraki`; `launchAgent.ts`; `tavan.ts`; `depo.ts` | `rutinler/`, `senaryo/orkestrasyonRutin.test.ts` |
| `packages/host/src/yasam/` | Proje yaşam döngüsü (aktif/bekleme/arşiv), git/canlı gözlem | `servis.ts` `YasamServisi`; `kurallar.ts`; `etkinlik.ts`; `git.ts`; `uzlastirma.ts`; `yol.ts` | `yasam/` |
| `packages/host/src/simdi/` | "Şimdi" panosu: koşular, süreçler, portlar, Coolify eşleme | `servis.ts` `simdiServisiKur`; `surecler.ts`; `kaynak.ts`; `bildirim.ts` | `simdi/` |
| `packages/host/src/surec/` | `ps` gözlemi, süreç ortamı ve uyanık tutma (`caffeinate -i -w <hostPid>`: etkin SDK koşusu ya da ön planı zsh dışı canlı kabuk) | `gozlem.ts` `varsayilanCalistirici`; `ortam.ts` `surecOrtami`; `uyanikTut.ts` `UyanikTut` | `test/ortam.test.ts`, `surec/uyanikTut.test.ts`; dolaylı `simdi/`, `calistir/` |
| `packages/host/src/kaynak/` | Yerel kaynak izleyici (30 sn, unref, boşta kapanmayı etkilemez; boş ofiste — bağlantı, canlı terminal/kabuk, aktif/kuyrukta koşu yok — tik ölçmez, alt süreç 0): tek `sysctl -n` çağrısıyla macOS bellek baskısı/takas (okunamazsa önceki kademe korunur), zaman aşımlı `statfs` boş disk, host RSS, histerezisli kademeler, 500 kayıt / 2 saat bellek halkası, disk uyarı/kritik girişinde `walCheckpoint`, disk/bellek koruma kapıları ve `kaynak.durum` RPC | `olcum.ts` `kaynakOlc`/`basincDuzeyiAyristir`/`takasAyristir`; `kademe.ts` `bellekKademesiGuncelle`/`diskKademesiGuncelle`; `gunluk.ts` `KaynakGunlugu`; `izleyici.ts` `KaynakIzleyici`/`KaynakKoruma`; `rpc.ts` `kaynakMetotlariKaydet`; kurulum `baslat/kaynak.ts` | `test/kaynak/` |
| `packages/host/src/ortamlar/` | `coolify/` (panel, yazma, sağlık), `hijyen/` (MCP/ayar raporu), `mcp-envanter/` | `coolify/paneller.ts`; `coolify/yazma.ts`; `coolify/rpc.ts`; `coolify/mcpSunucu.ts` (proje bazlı `coolify-ofis` MCP), `coolify/mcpPaketi.ts` (gömülü paket komutu), `coolify/eskiMcp.ts` (global ad engeli); `hijyen/rapor.ts`; `mcp-envanter/index.ts` `mcpEnvanterYokla` | `ortamlar/`, `senaryo/coolify.test.ts` |
| `packages/host/src/defter/` | Proje defteri: taş (milestone), otomatik satır, sorgu | `servis.ts` `DefterServisi`; `depo.ts`; `otomatik.ts`; `sorgu.ts`; `rpc.ts` | `defter/` |
| `packages/host/src/kesif/` | Keşif: alan adı sicili (RDAP; `.tr` için whois `whois.ts`) ve DNS gözlemi; tarama sonrası Onay kutusu geri çağrısı `gozlemSonrasi`; kaynaklar elle, proje `canli`, Coolify FQDN, Showcase; 60 sn tikte vadesi gelen tarama (ilk 2 dk boş), model çağrısı yok | `servis.ts` `KesifServisi`; `depo.ts` `KesifDepo`; `kaynaklar.ts` `adaylariTopla`; `alanAdi.ts` `kayitliAlan`; `rdap.ts` `RdapToplayici`/`rdapAyristir`; `rdapKokleri.ts` (IANA bootstrap alt kümesi); `dnsToplayici.ts`; `takvim.ts`; `hata.ts`; `rpc.ts` `kesifMetotlariKaydet` | `kesif/`, `baslat/kesif.test.ts` |
| `packages/host/src/fatura/` | Güncel v4 yansımada fatura kuyruğu (alacak başına belge ve tahsil sınıfı) ve fatura kartları; Showcase yazımı Onay kutusundan, GİB entegrasyonu yok | `servis.ts` `FaturaServisi`; `kuyruk.ts`, `plan.ts`, `onizleme.ts`, `depo.ts`, `gorunum.ts`, `rpc.ts`; `baslat/fatura.ts` | `fatura/`, `packages/host/test/senaryo/fatura.test.ts` |
| `packages/host/src/fiyat/` | Ek iş fiyatı: kalibrasyon taslağı, sürümlü katalog (`plan` onayıyla etkin), saf motor (kuruş/bp tamsayı; etkin katalog yoksa `kalibrasyon_gerekli`), emsal ve aylık kalibrasyon önerisi, fiyat kararları; kodda TL değeri yok, model çağrısı yok | `servis.ts` `FiyatServisi`; `motor.ts` `fiyatHesapla`; `katalogOner.ts`, `emsal.ts`, `kalibrasyonOnerisi.ts`, `bant.ts`, `ozet.ts`, `sayi.ts`, `depo.ts` `FiyatDepo`, `rpc.ts` `fiyatMetotlariKaydet` | `fiyat/` |
| `packages/host/src/ekis/` | İş Kabul ek iş modu: kimlik + tutar maskeli kapsam çıkarımı, bakım kapsamı kontrolü (saf; rozet `tamam` ve katalog `bakimKapsami`), etkin katalogla fiyat kartı (`ek_is_fiyati`), P1/P2 ve katalog onayı önizlemesi, onay anı durum geçişleri, eşitleme sonrası taksit ve aylık katalog kartı; model rakam görmez, Showcase yazımı yalnız kart onayıyla | `servis.ts` `EkIsServisi`; `bakimKapsami.ts` `bakimKarari`/`bakimdanAyir`; `onizleme.ts` `fiyatKartiOnizle`; `yazim.ts` `FiyatKartYazimi`; `kartlar.ts` `FiyatKartTaramasi`; `sablon.ts`; `rpc.ts` `ekIsMetotlariKaydet`; kurulum `baslat/ekis.ts`, `baslat/fiyat.ts` | `ekis/` |
| `packages/host/src/kimlik/` | Dış model isteği için kimlik maskesi: yansıma müşterileri, bağlar, ofis.yaml projeleri ve GitHub repolarından sözlük; URL, e-posta, FQDN, telefon, IPv4 desenleri; rakamsız yer tutucu (`[MUSTERI_A]`), eşleme yalnız bellekte, sızıntı son kapısı | `sozluk.ts` `sozlukKur`/`kimlikKatla`; `desenler.ts` `kimlikDesenleriniBul`; `maske.ts` `kimlikMaskele`/`geriCevir`/`sizintiVarMi` | `kimlik/` |
| `packages/host/src/kapsam/` | Araçsız tek tur kapsam çıkarımı (`IntakeCikarimi` deseni): izin listeli şema, fazla alan (saat, fiyat, efor) atılır ve sayılır, kanıt maskeli metinde birebir geçmeli; sonuç `kapsam` ya da `form` (nedenli) | `cikarim.ts` `KapsamCikarimi`; `sema.ts` `kapsamSemasiKur`/`modelCiktisiniSuz`; `talimat.ts` `kapsamIstemi` | `kapsam/`, `ekis/sizinti.test.ts` |
| `packages/host/src/kur/` | Döviz kuru: TCMB Döviz Satış bülteni (sırsız, parametresiz GET; yalnız döviz portföyünde ya da kursuz TL tahsilat önizlemesinde) ve onaylı ödendi yazımındaki elle kur; bakım kartında TL karşılığı, `kur.liste` | `servis.ts` `KurServisi`; `tcmb.ts`; `rpc.ts` `kurMetotlariKaydet`; kurulum `baslat/bakim.ts`, kancalar `baslat/oneri.ts` `kurKancalari` | `kur/`, `bakim/tahsilatKuru.test.ts` |
| `packages/host/src/bakim/` | Güncel v3/v4 yansımada yıllık bakım bekçisi, 09.00 taraması ve 12 aylık şerit; Showcase işlemleri Onay kutusundan | `servis.ts` `BakimServisi`; `bekci.ts`, `plan.ts`, `onizleme.ts`, `rpc.ts`; `baslat/bakim.ts` | `bakim/`, `packages/host/test/senaryo/bakim.test.ts` |
| `packages/host/src/eksik/` | Müşteri Eksikler: yansımadan eksik alanların ağsız canlı türetimi ve müşteri başına tek düzeltme kartı (`kayit_duzeltme` → atomik `kayit_changeset`); Showcase yazımı Onay kutusundan | `hesap.ts` `eksikGovdesi`; `servis.ts` `EksikServisi`; `rpc.ts` `eksikOkumaKaydet`; `kartAc.ts` `EksikKartServisi`; `kartRpc.ts`; `onizleme.ts` `kayitOnizle`; kurulum `baslat/eksik.ts` | `eksik/`, `oneri/kayitUygula.test.ts` |
| `packages/host/src/finansCalisani/` | Finans çalışanı: ofis.yaml `mcpProfili: finans` Claude koşusuna süreç içi `ofis-finans` SDK MCP sunucusu (okuma + yazım araçları, kart hattından yazım, `proje_tahsilati` zinciri, tahsilat tarihi önerisi, yazım hız kuyruğu); kompozisyon `baslat/finansCalisani.ts` (geç bağlama) | `index.ts` `finansMcpKur`; `araclar.ts`, `yazimAraclari.ts`; `yazim.ts` (`FINANS_DOGRUDAN_YAZIM`, `KOSU_YAZIM_TAVANI`); `hiz.ts` `YazimKuyrugu`; `zincir.ts`; `tarih.ts`; `talimat.ts` `FINANS_TALIMATI` | `finansCalisani/`, `eksik/tahsilatOnizleme.test.ts` |
| `packages/host/src/musteri/` | Müşteri yansıması: Showcase tam kesitinin (`ledger:read`, şema v1–v5; v4 faturaları, v5 teklif türü, üst teklif, fiyat bağı ve ödemenin teklif bağını taşır) yerel kopyası; yazım sonrası `esitleTaze` süren çekimi bekleyip yeniden çeker; 60 dk'da bir çekim, nesil + `silindi_at` işareti, ağsız liste/detay; yalnız yerel müşteri bağları (göç 018); model çağrısı yok | `servis.ts` `MusteriServisi`; `depo.ts` `MusteriDepo`; `istemci.ts` `KesitIstemcisi`; `gorunum.ts`; `butce.ts` (yanıt bayt bütçesi); `rpc.ts` `musteriMetotlariKaydet`; bağlar: `bagServis.ts` `MusteriBagServisi`, `bagDepo.ts`, `bagDegeri.ts`, `bagRpc.ts` | `musteri/`, `senaryo/musteri.test.ts` |
| `packages/host/src/oneri/` | Onay kutusu: keşif farkı, sahiplik ve bağ önerisi kartları (`musteri_oneri`); bakım, fatura ve fiyat kartları (`ek_is_fiyati`, `katalog_guncelleme`, `teklif_taksidi`; fiyat kartları `eylemler` taşımaz, önizleme `H/ekis/`'e gider); Showcase yazımı yalnız `approval` onayıyla (`showcase/defterYazma.ts`); model çağrısı yok | `servis.ts` `OneriServisi`; `uygula.ts` `OneriUygulayici`; `kesifFarki.ts`; `sahiplikSinyali.ts`; `depo.ts` `OneriDepo`; `rpc.ts` `oneriMetotlariKaydet`; kurulum `baslat/oneri.ts` | `oneri/` |
| `packages/host/src/netlestirme/` | Netleştirme masası: yerel gözlemlerden kümeleme, kanıt özeti, öncelik kuyruğu, yerel taslak, onaylı Showcase changeset yazımı ve makbuz kurtarma (`netlestirme_adayi`, `netlestirme_karti`); model çağrısı yok | `kumele.ts`; `kanit.ts`; `puan.ts`; `klasorTara.ts`; `taslak.ts`; `onizleme.ts`; `depo.ts` `NetlestirmeDepo`; `yazim.ts` `NetlestirmeYazici`; `servis.ts` `NetlestirmeServisi`; `rpc.ts` `netlestirmeMetotlariKaydet`; kurulum `baslat/netlestirme.ts` | `netlestirme/` |
| `packages/host/src/ekler/` | Görev ekleri (görsel/dosya) yükleme ve bağlama; görev ekleri veri dizini dışında `<veri>-ekler/gorev/<gorevId>` | `servis.ts` `EkServisi`; `gorevDizini.ts` (bağsız hazırlık, göç, profil yolu süzgeci, süpürme/saklama); `yukleme.ts`; `depo.ts`; `rpc.ts` | `ekler/` |
| `packages/host/src/artifacts/` | Koşu çıktı dosyası toplama, MIME, depo | `toplayici.ts`; `mime.ts`; `depo.ts` | `artifacts/` |
| `packages/host/src/ag/` | Ağ sarmalları (allowlist'li fetch, WS, loopback, keşif RDAP kapısı) | `fetchSarmal.ts`; `wsSarmal.ts`; `loopback.ts`; `kesifKapisi.ts` `KesifKapisi`/`kesifIstegiYap` (yalnız RDAP kökleri, sırsız GET, sabit adres, en çok 2 yönlendirme; ikinci `node:https` lint muafiyeti); `whoisKapisi.ts` `WhoisKapisi` (yalnız `.tr` whois TCP 43; `node:net` lint muafiyeti); `ozelAdres.ts` `ozelAdresMi`; `kesifDns.ts` `sistemDnsCozucu` | `telegram/fetchSarmal.test.ts`, `google/api.test.ts`, `baglanti/`, `ag/` |
| `packages/host/src/zamanlayici/` | Dakikalık tik ve günlük özet anı | `tik.ts` `zamanlayiciBaslat`; `gunluk.ts` | `zamanlayici/` |

## Adaptörler
Sözleşme `packages/host/src/adapters/ortak/sozlesme.ts` (`Adaptor`: `id`, `yetenekler`, `baslat(t, yay)` -> `KosuTutamaci`, `yokla(hesapId)`). Kayıt: `baslat/adaptorler.ts` `adaptorKaydiKur` (claude SDK; codex/agy `runtime.json` mutlak yolları; demo). Sağlayıcı tablosu girdisi her dizinde `tablo.ts` (`claudeGirdisi`/`codexGirdisi`/`agyGirdisi`), toplayıcı `saglayicilar.ts`.

| Yol (`packages/host/src/adapters/...`) | Ne yapar |
|---|---|
| `ortak/sozlesme.ts` | `Adaptor`, `KosuTutamaci` arayüzleri |
| `ortak/normalizer.ts` | `Normalizer`: seq/ts atar, redaksiyon, şema doğrular (tek redaksiyon noktası) |
| `ortak/surecGrubu.ts` | detached süreç grubu yürütücü; iptal SIGTERM, 5 sn, SIGKILL (`IPTAL_BEKLEME_MS`) |
| `ortak/yetim.ts` | ppid=1 yetim süreç taraması ve sonlandırma (`yetimTara`, `yetimleriSonlandir`) |
| `ortak/satirOkuyucu.ts` | bayt tabanlı satır okuyucu, 1 MB satır sınırı (`SatirOkuyucu`) |
| `ortak/hamKayit.ts` | `kosular/<runId>/raw.jsonl` ham çıktı kaydı (`HamKayit`), kişisel içerik yazılmaz |
| `ortak/hesapDizini.ts` | koşuya hesap dizinini sabitleme (`hesapDizininiSabitle`) |
| `ortak/kancaOrtami.ts` | koşu git kanca ortamı (`kosuKancaOrtami`) |
| `ortak/onayZamani.ts` | zaman aşımı sayacı (`OnayZamani`; claude ve `surecGrubu.ts` kullanır) |
| `ortak/projeTalimati.ts` | proje `CLAUDE.md` başını en çok 24 kB okur (`basiniOku`, `PROJE_TALIMAT_SINIRI_BAYT`) |
| `ortak/saglayiciTipi.ts` | `SaglayiciGirdisi`, `AyrismisOlay`, `RuntimeBinleri`, `CliSaglayiciId` tipleri |
| `claude/claudeAdaptor.ts` | `ClaudeAdaptor` (Agent SDK); `claude/sdk.ts` SDK tipleri; `claude/surec.ts` `ClaudeSureci` + yetim tarama; `claude/onay.ts` `ClaudeOnay` (`canUseTool` -> kalkan) |
| `claude/olay.ts` | `ClaudeOlayEsleyici`: SDK mesajı -> normalize olay; `claude/alanlar.ts` güvenli alan okuyucular |
| `claude/kota.ts`, `claude/kullanim.ts` | kota olayı ve kullanım penceresi/kredi ayrıştırma |
| `claude/profil.ts` | çalışan ayarı (`claudeCalisanAyari`, `calisanAyariniSabitle`) |
| `codex/codexAdaptor.ts` | `CodexAdaptor`: `codex exec --json`, süreç ayrı grupta |
| `codex/argumanlar.ts`, `codex/stdin.ts` | argv kurucu (`headlessArgumanlari`, `resumeArgumanlari`) ve stdin metni (iş tanımı + proje kuralları) |
| `codex/ayristir.ts`, `codex/akis.ts` | `--json` satırı -> olay (`codexSatiriAyristir`, `hataSinifla`); `CodexAkisi` rapor/kullanım toplar |
| `codex/kota.ts` | `codex app-server` JSON-RPC ile 0 token kota okuma (`kotaYanitiniYorumla`) |
| `codex/mcpProfili.ts` | Blender MCP profili (`McpProfilDurumu`, `PROBE_OMRU_MS`) |
| `agy/agyAdaptor.ts` | `AgyAdaptor`: `agy -p` stream-json, koşu başına 0600 `--settings` |
| `agy/argumanlar.ts`, `agy/ayarlar.ts`, `agy/talimat.ts` | argv (`agyErisimiDogrula`), kalkan ask kuralları (`AGY_YETENEKLERI`), prompt ve talimat gömme (`promptHazirla`, 24 kB) |
| `agy/olayAyristir.ts` | `agySatirAyristir`, `retTuruAyirt` (ask/deny) |
| `agy/kota.ts`, `agy/yokla.ts` | `/usage` ve `/credits` ile kota; `agyYokla` (`agy models` + kota, token harcamaz) |
| `demo/demoAdaptor.ts`, `demo/senaryo.ts` | `DemoAdaptor` sahte 0 token koşu; `senaryoYukle` JSONL senaryo |
| `*/index.ts` | dizin barrel'ları (`codex/`, `agy/`, `demo/`, `ortak/`; `claude/` barrel'sız). `ortak/index.ts` sözleşme tipleri + `Normalizer`, `HamKayit`, `SatirOkuyucu`, `surecBaslat`/`IPTAL_BEKLEME_MS`, yetim ve `saglayiciTipi` dışa aktarımları |

```mermaid
classDiagram
  class Adaptor {
    <<interface>>
    +id SaglayiciId
    +yetenekler TasiyiciYetenekleri
    +baslat(t, yay) KosuTutamaci
    +yokla(hesapId) Promise~HesapDurumu~
  }
  class KosuTutamaci {
    <<interface>>
    +iptal() Promise
    +onayCoz(reqId, izin) void
  }
  class ClaudeAdaptor
  class CodexAdaptor
  class AgyAdaptor
  class DemoAdaptor
  class Normalizer
  class ClaudeOnay
  class ClaudeSureci
  class CodexAkisi
  Adaptor <|.. ClaudeAdaptor
  Adaptor <|.. CodexAdaptor
  Adaptor <|.. AgyAdaptor
  Adaptor <|.. DemoAdaptor
  Adaptor ..> KosuTutamaci : baslat doner
  ClaudeAdaptor --> ClaudeOnay
  ClaudeAdaptor --> ClaudeSureci
  CodexAdaptor --> CodexAkisi
  ClaudeAdaptor --> Normalizer
  CodexAdaptor --> Normalizer
  AgyAdaptor --> Normalizer
  DemoAdaptor --> Normalizer
```
Kaynak: `packages/host/src/adapters/ortak/sozlesme.ts` `Adaptor`/`KosuTutamaci`; `claude/claudeAdaptor.ts` `ClaudeAdaptor`; `codex/codexAdaptor.ts` `CodexAdaptor`; `agy/agyAdaptor.ts` `AgyAdaptor`; `demo/demoAdaptor.ts` `DemoAdaptor`; `ortak/normalizer.ts` `Normalizer`. `Normalizer`, dört adaptör dosyasında da kullanılır (codex'te `CodexAkisi` üzerinden). `AgyAdaptor`'ın `ClaudeOnay` benzeri ayrı sınıfı yoktur.

## Test düzeni
Testler `packages/host/test/` altındadır; paket vitest ayarı `packages/host/vitest.config.ts` (ortak `vitest.ortak.ts`, `paketYapilandirmasi`). Kapı: `pnpm --filter @ofis/host test`.

| Nereye yazılır | Ne için | Yardımcı |
|---|---|---|
| `test/<src dizin adı>/<ad>.test.ts` | modül birim testi (src ile aynı dizin adı, ör. `test/kalkan/`, `test/orkestrasyon/`, `test/adapters/{claude,codex,agy,demo,ortak}/`) | dizine özgü yardımcı (ör. `test/adapters/codex/yardimci.ts`, `sahteAppServer.mjs`) |
| `test/<ad>.test.ts` (kök) | `src/` kök dosyaları (`db`, `olayYazici`, `yollar`, `tekOrnek`, `main`, `sunucu`, `token`, `cerceve`, `migrations`) | - |
| `test/senaryo/*.test.ts` | çok servisli senaryo (orkestrasyon, kayıt modu, iş kabul, finans, push, coolify, yaşam...) | kendi kurulumu; sahte CLI için `tools/sahte-cli` |
| `test/entegrasyon/*.test.ts` | host'un gerçek açılış/kapanış ve kompozisyon uçtan uca testi (açılış, kapanış, göç, servisler, kalkanGit) | `test/entegrasyon/yardimci.ts` (`hostAc`, `kurulumHazirla`, `sahteleriKur`, `baglan`, `ilkKurulumuOnayla`) |
| `test/yardimci/` | paylaşılan test araçları | `istemci.ts` `Istemci` (NDJSON satır toplayıcı, `idIle`); `testMetotlari.ts` `TEST_METOTLARI`/`tm`/`contractsGenislet` (sunucu testinde `test.*` yer tutucu metot, `vi.mock` ile contracts genişletme); `sahipNobeti.ts` `sahipNobetiKodu`/`aradanBaslat`/`grubuOldur` (test süreçleri yetim kalmasın); `ts-kanca.mjs` |
| `test/lintKurallari.test.ts` | kök `eslint.config.js` kurallarını (ağ yasağı, kişisel import yasağı) bozuk örnekle sınar | `eslint` programatik |
| `test/harita/tazelik.test.ts` | `docs/harita/` tazelik denetimi (tablo/dizin adlarının haritada geçmesi) | - |
| `test/harita/diyagram.test.ts` | haritadaki Mermaid bloklarının yapı denetimi (blok sayısı/türü, ayraç ve `end` dengesi; gerçek ayrıştırıcı yok) | - |
| `tools/harita-kapsam.mjs` | haritada geçmeyen host/desktop/cep kaynak dosyalarını listeler (`pnpm harita:kapsam`; eşik 0) | - |
| `test/fixtures/` | `config/` (`gecerli-v4.yaml` vb.), `eskiIstemci/` örnek veri; sağlayıcı JSONL fixture'ları repo kökündeki `fixtures/providers/` altında | - |

Kural: yeni host dosyası = aynı dizin adıyla test; ağsız (sahte CLI, sahte HTTP); süreç başlatan test `sahipNobeti` kullanır; harita dosyasını güncellemeyi unutma (`tazelik.test.ts` kırar).

## Şema
Tablolar, göçler (007 `orkestrasyon/goc.ts` dahil), ER diyagramları: `docs/harita/veri-ofis-db.md`; şifreli kasa (`KASA_MIGRATIONLARI`): `docs/harita/veri-kisisel.md`. Burada tekrar edilmez (iki yerde tutulan şema eskir).

## RPC grubu -> kayıt dosyası
| Grup | Dosya (`packages/host/src/...`) |
|---|---|
| `gorev.olustur/iptal/devamEt`, `kosu.*`, `calisan.hesapAta`, `hesap.yokla` | `orkestrasyon/rpc.ts` `orkestraMetotlariKaydet` |
| `gorev.liste`, `onay.liste`, `eylem.liste` | `orkestrasyon/uzlastirma.ts` `uzlastirmaMetotlariKaydet` |
| `gm.*` | `orkestrasyon/router.ts` `gmMetotlariKaydet` |
| `onay.coz`, `eylem.yurut/reddet` | `kalkan/rpc.ts` `kalkanMetotlariKaydet` |
| `terminal.*` (16) · `kanca.terminalOlay`, `kanca.kalkanSor` | `terminal/rpc.ts` · `terminal/kancaRpc.ts` (kayıt `baslat/terminal.ts`) |
| `olay.*`, `ofis.*`, `kanca.onayIste` · `calisan.liste` | `ipc/metotlar.ts` `cekirdekMetotlariKaydet` · `ipc/calisanListe.ts` |
| `kaynak.durum` | `kaynak/rpc.ts` `kaynakMetotlariKaydet` (kayıt `baslat/kaynak.ts`) |
| `config.*` · `sahne.yerlesim` | `baslat/yapilandirma.ts` · `baslat/sahne.ts` |
| `hesap.*` (yokla hariç) | `hesaplar/rpc.ts` `hesapMetotlariKaydet` |
| `intake.*` · `kurum.*`, `proje.kurumAta` | `intake/rpc.ts` (M0: `ipc/intakeKayit.ts`) · `kurum/rpc.ts` |
| `proje.durumDegistir/pano/uzlastirma/yolAyarla`, `ipucu.*` | `yasam/rpc.ts` `yasamMetotlariKaydet` |
| `envanter.*` · `calistir.*`, `repo.klonlaCalistir` · `calistir.uzaktan*` | `github/rpc.ts` · `calistir/rpc.ts` · `telegram/uzaktanIstekRpc.ts` |
| `yetenek.*` · `ortam.yenile`, `coolify.*` · `simdi.durum` · `rutin.*` | `yetenek/rpc.ts` · `ortamlar/coolify/rpc.ts` · `simdi/rpc.ts` · `rutinler/rpc.ts` |
| `finans.yenile`, `vade.liste` · `ozet.brifing/haftalik` | `finans/kayit.ts` · `ozet/brifingRpc.ts`, `ozet/haftalikRpc.ts` |
| `bildirim.abone/macSonuc` · `.yenidenDene` · `.politikaKabul` | `bildirim/kayit.ts` · `outbox/rpc.ts` · `baslat/politika.ts` |
| `defter.*` · `ek.yukle` · `baglanti.*` · `mobil.*` | `defter/rpc.ts` · `ekler/rpc.ts` · `baglanti/rpc.ts` · `mobil/rpc.ts` (kayıt `mobil/index.ts`) |
| `kesif.*` | `kesif/rpc.ts` `kesifMetotlariKaydet` (kayıt `baslat/kesif.ts`, `m5Kur` içinden) |
| `musteri.*` | `musteri/rpc.ts` `musteriMetotlariKaydet` (kayıt `baslat/musteri.ts`, `showcaseKur` içinden); `musteri.bag*` `musteri/bagRpc.ts` (kayıt `baslat/oneri.ts`) |
| `musteri.eksikler`, `musteri.eksikKartAc` | `eksik/rpc.ts` `eksikOkumaKaydet`, `eksik/kartRpc.ts` `eksikKartMetoduKaydet` (kayıt `baslat/eksik.ts`, `m5Kur` içinden) |
| `oneri.*` | `oneri/rpc.ts` `oneriMetotlariKaydet` (kayıt `baslat/oneri.ts`, `m5Kur` içinden) |
| `netlestirme.*` | `netlestirme/rpc.ts` `netlestirmeMetotlariKaydet` (kayıt `baslat/netlestirme.ts`, `m5Kur` içinden) |
| `takvim.*`, `google.*` · `not.*` · `kfinans.*` · `abonelik.*` | `kisisel/takvim/rpc.ts` · `kisisel/notlar/rpc.ts` · `kisisel/kfinans/rpc.ts` · `kisisel/abonelik/rpc.ts` |
| `ilan.*` | `kisisel/ilan/rpc.ts` (kayıt `baslat/kisiselMk.ts`) |
| `hatirlatma.*`, `kisisel.ozet` | `kisisel/hatirlatma/depolar.ts` `hatirlatmaMetotlariKaydet` |

## Akış izleri
Diyagramlar: `docs/harita/akislar.md`. Aşağısı kısa sembol izidir.
- **Görev -> adaptör -> rapor:** `gorev.olustur` (`orkestrasyon/rpc.ts`) -> `OrkestraServisi.olustur` (`servis.ts`) -> `OrkestraMotoru` (`motor.ts`; profil `profil.ts` `profilYaz`) + `kuyruk.ts`/`kota.ts` -> `kosu.ts` `kosuBaslat` -> `Adaptor.baslat` -> `Normalizer` -> `OlayYazici.yaz` (`event` + abone: UI, `mobil/index.ts`) -> `rapor.ts` `raporEkle` (`ciktilar/<gorevId>/rapor.md`) -> `zincir.ts` sonraki adım; bildirim `simdi/bildirim.ts` -> `outbox/calisan.ts`.
- **Kesinti ve devam:** açılışta `orkestrasyon/devam.ts` `acilisKurtar` yarım koşuyu `interrupted`, onayı `expired`, görevi `hata` yapar; `yetimGruplariSonlandir` yalnız `pid.json` ile doğrulanan grupları öldürür; devam yeni koşu açar (`servis.ts` `devamEt`).
- **Host açılışı (`main.ts` `hostBaslat`):** `tekOrnek.ts` kilit -> `baslat/yapilandirma.ts` + `config/yukleyici.ts` -> `db.ts` + `migrations/index.ts` -> `ipc/sunucu.ts` -> `baslat/index.ts` `servisleriKur` (sıra kodda: kayıt modu, config, kasa, `m3Kur`, adaptörler, showcase, intake, bildirim + kişisel katman (telegram tam yetki, hatırlatma, `kisiselMkKaydet`), projeler, yetenek, orkestrasyon, ekler, gm, m5, sahne, yaşam, defter, çekirdek RPC, bağlantılar, `mobilKopruKur`) -> token + `dinle` -> `Kompozisyon.baslat()`. Kapanış: `DurdurmaYigini` ters sıra, `kapanisBekcisi.ts`, `baslat/izlenen.ts`; boşta kapanma `baslat/bosta.ts`.
- **Kalkan onay kartı:** `adapters/claude/onay.ts` `ClaudeOnay` -> `kalkan/karar.ts` `degerlendir` -> `KalkanServisi.claudeOnayAc` -> `OlayYazici.onayYaz` (`approval` + `onay.bekliyor`) -> UI `onay.coz` (`kalkan/rpc.ts`) ya da Cep `mobil/onaylar.ts` -> `KalkanServisi.onayCoz`; push izni `git/kancaOnay.ts`, `git/push.ts`.
- **Yönetici komutu:** `ofis-yonetici` (`yonetici/istemci.ts`) -> `yonetici/soket.ts` `YoneticiSoketi` (kanca token atfı `IpcSunucusu.kancaTokenDogrula`) -> `istekler.ts` `YoneticiIstekleri` -> `mobil/yonetici.ts` `MobilYonetici` (`yonetici.liste`, push) -> Cep imzalı `yonetici.karar` -> `KokYardimci.calistir` (`sudo -n meanval-kok calistir`) -> sonuç sokete. Açılış `baslat/yonetici.ts` (bind sonrası dinler; `durum` yalnız bayrak açıkken liste gönderiminde). Ayrıntı `akislar.md` § Yönetici komutu.
- **Cep senkronu:** `mobil/index.ts` `mobilKopruKur` -> `mobil/baglanti.ts` `RoleBaglantisi` -> `gelen.ts` `GelenIsleyici` -> `dagit.ts` `dagiticiKur` (`isler.ts`, `onaylar.ts`, `bugun.ts`, `pushPlan.ts`, `anliklar.ts`); giden `giden.ts` `GidenKutusu`; kopukken `uyanisKuyrugu.ts`; kurtarma `gelen.kurtar`; test `test/mobil/uctanUca.test.ts`.
- **Cep sorusu (Mac-önce):** röle `soru.sor` -> `mobil/soru.ts` `MacSoru` (kapılar, `GmRouter.soruKapisi`) -> `soru.kabul` / `soru.ret` -> `GmRouter.soruYanitla` (araçsız haiku, tek tur) -> `soru.parca`... -> `soru.bitti`; ret ya da 8 sn sessizlikte röle API'ye düşer (`packages/role/src/soru/macYolu.ts`); test `test/mobil/soru.test.ts`, `test/orkestrasyon/routerSoru.test.ts`.
