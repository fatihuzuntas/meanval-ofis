# Harita: `packages/host/src/` dosya dosya ayrıntı
Son doğrulama: 25 Kas 2026 · Ana harita: `host.md`. Burada yalnız ana haritada ayrı satırı olmayan dosyalar var (dizin başına tablo). Gömülü terminal dosyaları (`terminal/`, `baslat/terminal.ts`, `ipc/kancaYetki.ts`): `terminal.md` § Dosya dizini.
Testler: `packages/host/test/<aynı dizin adı>/` (bkz. `host.md`). **Askıda:** Telegram dosyaları (`telegram/`, `baglanti/telegramDogrula.ts`, `baslat/telegramYetki.ts`) kod olarak duruyor, geliştirilmiyor (`TELEGRAM_ACIK=false`). İstisna: `telegram/onayJetonu.ts`, `telegram/onayKartlari.ts`, `telegram/oturum.ts`, `telegram/uzaktanIstekler.ts` Cep onaylarında etkin (`mobil/onaylar.ts`; bkz. `cep.md` Dosyalar).

## adapters/agy
| Yol | Ne yapar |
|---|---|
| `packages/host/src/adapters/agy/agyAdaptor.ts` | `AgyAdaptor`: `agy -p` stream-json koşusu, oturumluk ayar, iptal, resume |
| `packages/host/src/adapters/agy/argumanlar.ts` | agy argv kurucu; oturum kimliği ve zaman aşımı doğrulama |
| `packages/host/src/adapters/agy/ayarlar.ts` | Oturumluk `--settings` dosyası, kalkan ask kuralları, kapalı komut listesi |
| `packages/host/src/adapters/agy/olayAyristir.ts` | agy stream-json satırını olaya çevirir; ask/deny ret ayrımı |
| `packages/host/src/adapters/agy/talimat.ts` | agy prompt ve talimat hazırlar; CLAUDE.md'yi 24 kB'a kesip gömer |
| `packages/host/src/adapters/agy/yokla.ts` | Tokensız yoklama: `agy models`, `/usage`, `/credits` kota pencereleri |

## adapters/claude
| Yol | Ne yapar |
|---|---|
| `packages/host/src/adapters/claude/alanlar.ts` | Bilinmeyen JSON değerinden güvenli nesne/metin/dizi/sayı okuyucuları |
| `packages/host/src/adapters/claude/claudeAdaptor.ts` | `ClaudeAdaptor`: SDK koşusu, izin köprüsü, kota yoklaması, isteğe bağlı akış girdisi, `interrupt()` ve akış sonunda tek `done` |
| `packages/host/src/adapters/claude/akisTurlari.ts` | `AkisTurlari`: akış girdisinde tur muhasebesi (mesaj sayısı kadar result = koşu sonu), yumuşak kesme, katlanmış mesajda boşta kapanış |
| `packages/host/src/adapters/claude/girdi.ts` | `GirdiKuyrugu`: SDK kullanıcı mesajları için asenkron kuyruk, kesilen turun sonuna dek yönlendirmeyi bekletir |
| `packages/host/src/adapters/claude/kullanim.ts` | `get_usage` ile kota pencereleri ve ek kullanım, `result` ile tur farkı veya kümülatif koşu kullanımı |
| `packages/host/src/adapters/claude/olay.ts` | `ClaudeOlayEsleyici`: SDK mesajlarını koşu olaylarına eşler, ilk `init` için tek `started` ve kesilmiş tur için `bilgi/kesildi` üretir; alt ajan/iş akışı üst kimliği (`ustAraId`, `akisAdi`), `task_progress` → `bilgi/ilerleme` (5 sn kısma) |
| `packages/host/src/adapters/claude/uzaktan.ts` | Remote Control (spike 12): oturum adı, NONESSENTIAL bayraksız ortam, `enableRemoteControl` aç/kapat (fırlatmaz), claude.ai adres süzgeci, `UzaktanKosu` |
| `packages/host/src/adapters/claude/tarayici.ts` | Claude in Chrome: çalışan tarayıcı ayarı (`claudeTarayiciAyari`), sabit profil ∩ güncel YAML (`tarayiciKesisimi`, `tarayiciSinirla`), güvenli olay özeti, güvenilir araçtan son adres, ekran görüntüsü ayıklama |
| `packages/host/src/adapters/claude/sdk.ts` | Claude SDK sözleşme tipleri: akış girdisi, `interrupt`, araç izni, kanca yanıtı, MCP kaynağı |
| `packages/host/src/adapters/claude/yoklamaYardimci.ts` | Claude hesap yoklamasının girdi, kota, model listesi ve sorgu kapatma yardımcıları |

Sahne tarafında `packages/yerlesim/src/girdi.ts` ofis YAML'ını ve envanteri yerleşim girdisine dönüştürür (bkz. `paketler.md`).

Müdahale akışı `packages/host/test/orkestrasyon/mudahaleClaude.test.ts` ile sahte Query üzerinden doğrulanır.

## adapters/codex
| Yol | Ne yapar |
|---|---|
| `packages/host/src/adapters/codex/akis.ts` | `CodexAkisi`: olay akışı durumu, rapor, kullanım, ret toplama, sonuç |
| `packages/host/src/adapters/codex/argumanlar.ts` | `codex exec --json` / `exec resume` argv kurucu (erişim profiline göre) |
| `packages/host/src/adapters/codex/ayristir.ts` | Codex `--json` satırını normalize olay gövdelerine çevirir |
| `packages/host/src/adapters/codex/codexAdaptor.ts` | `CodexAdaptor`: exec taşıyıcısı, süreç grubu iptali, app-server kota |
| `packages/host/src/adapters/codex/mcpProfili.ts` | Kalkanlı koşuya yalnız Blender MCP sunucusunu ekleyen profil |
| `packages/host/src/adapters/codex/stdin.ts` | Codex stdin metni: talimat + proje kuralları + prompt (resume'da yalnız prompt) |

## adapters/demo
| Yol | Ne yapar |
|---|---|
| `packages/host/src/adapters/demo/demoAdaptor.ts` | Sahte, 0 token demo adaptörü; senaryoyu normalizer'dan geçirir |
| `packages/host/src/adapters/demo/senaryo.ts` | Demo senaryo satırı `{tMs, olay}` tipi ve doğrulayıcısı |

## adapters/ortak
| Yol | Ne yapar |
|---|---|
| `packages/host/src/adapters/ortak/hesapDizini.ts` | Koşuya hesap yapılandırma dizinini sabitler ve doğrular |
| `packages/host/src/adapters/ortak/kancaOrtami.ts` | Kalkanlı koşu için Git kanca ortam değişkenlerini kurar/denetler |
| `packages/host/src/adapters/ortak/normalizer.ts` | `Normalizer`: seq/ts atar, redakte eder, şema doğrular |
| `packages/host/src/adapters/ortak/onayZamani.ts` | `OnayZamani`: çoklu onay beklerken son karar saatini yeniden başlatır |
| `packages/host/src/adapters/ortak/projeTalimati.ts` | Proje CLAUDE.md'sinin sınırlı başını (24 kB) güvenle okur |
| `packages/host/src/adapters/ortak/saglayiciTipi.ts` | Sağlayıcı tablosu girdi tipi, `CliSaglayiciId`, `RuntimeBinleri` |
| `packages/host/src/adapters/ortak/satirOkuyucu.ts` | Bayt tabanlı satır okuyucu; 1 MB satır sınırı aşılınca fırlatır |

## baglanti, baslat, calistir, cikis, defter
| Yol | Ne yapar |
|---|---|
| `packages/host/src/baglanti/telegramDogrula.ts` | Bot token'ını `getMe` ile doğrular (askıda: Telegram) |
| `packages/host/src/baslat/kesif.ts` | Keşif kompozisyonu: RDAP kapısı + DNS + servis + `kesif.*` RPC; 60 sn tik, ilk 2 dk boş, kapanışta süren taramayı iptal eder |
| `packages/host/src/baslat/artefaktAday.ts` | Koşu çıktılarından artefakt adaylarını bulur (atlanan dizinler, derinlik 6) |
| `packages/host/src/baslat/amblem.ts` | `sahne.amblem` işleyicisi: `<ofis.yaml dizini>/amblemler/<anahtar>.png` (≤256 KB, `O_NOFOLLOW`, sembolik bağ ve PNG olmayan dosya null; kayıt modunda null); kaydı `baslat/sahne.ts` |
| `packages/host/src/baslat/ozellikYoklama.ts` | Prompt'suz CLI özellik yoklaması: sürüm, yardım, eklenti, MCP listesi |
| `packages/host/src/baslat/showcase.ts` | Ağ sarmalı, Showcase istemcisi, finans servisi ve müşteri yansıması kompozisyonu; `arkaPlanDenetle` (finans + müşteri arka planı) |
| `packages/host/src/baslat/musteri.ts` | Müşteri yansıması kompozisyonu: kesit istemcisi + `IzlenenMusteri` + `musteri.*` RPC; arka plan yalnız hedef + `ofis.showcase.defter` varken |
| `packages/host/src/baslat/oneri.ts` | Onay kutusu kompozisyonu (`m5Kur` içinden): bağ servisi + `musteri.bag*`, öneri servisi + uygulayıcı + `oneri.*`, Coolify envanteri; 60 sn tik (ilk 2 dk boş), kasa FQDN dikişi `kasaFqdnleri` |
| `packages/host/src/baslat/netlestirme.ts` | Netleştirme masası kompozisyonu (`m5Kur` içinden): ağsız kaynak bağları (repo, Coolify, keşif, yerel klasör, kasa FQDN) + `showcaseBagiAl` + `netlestirme.*` RPC; açılışta sıfır iş |
| `packages/host/src/baslat/eksik.ts` | Eksikler kompozisyonu (`m5Kur` içinden): `EksikServisi` + `musteri.eksikler`, `EksikKartServisi` + `musteri.eksikKartAc` |
| `packages/host/src/baslat/ikiEkran.ts` | `ikiEkranKur` (Faz 5.3-5.4): host içi olay dinleyicisi (`dinle`) → `GorevBildirimi` + `UyanikTut`, 30 sn denetim; `baslat/index.ts` `baslat` içinde yığına eklenir |
| `packages/host/src/baslat/telegramYetki.ts` | Telegram PIN oturumlu tam yetki kompozisyonu (askıda: Telegram) |
| `packages/host/src/calistir/compose.ts` | Compose dosyası seçer, yayınlanan host portlarını okur |
| `packages/host/src/calistir/composePort.ts` | `docker compose ps` ile çalışan servislerin gerçek yayın portları |
| `packages/host/src/calistir/klon.ts` | `gh repo clone` ile atomik klonlama; mevcut klasörü ezmez |
| `packages/host/src/cikis/tersEsleme.ts` | Kayıt modunda sahne çıkışındaki takma adları gerçek kimliğe çevirir |
| `packages/host/src/defter/hata.ts` | `DefterHatasi`: proje defteri hata kodları ve Türkçe mesajları |

## musteri (müşteri yansıması)
| Yol | Ne yapar |
|---|---|
| `packages/host/src/showcase/kesitSemasi.ts` | Showcase tam kesit (`GET /api/office/v1/ledger`) yanıtının zod 4 şeması, sürüm 1–5 (v2: revizyon, tanımlayıcı, bitiş kaynağı; v4: fatura; v5: teklif türü, üst teklif, `pricing_ref`, ödemenin teklif bağı; eskide null); `counts`, kimlik tekilliği ve bağ bütünlüğü |
| `packages/host/src/showcase/defterYazmaSemasi.ts` | SÖZLEŞME-W istek/makbuz/hata şemaları (changeset, hizmet ekle/güncelle, bitiş teyidi); `DEFTER_YAZMA_YOLLARI` |
| `packages/host/src/showcase/defterYazma.ts` | `DefterYazmaIstemcisi`: SÖZLEŞME-W/F/P POST uçları (P: `teklifTaslak`, `teklifTaksit`), yalnız `ofis.showcase.defterYazma`; `belirsiz` kuralı `istemci.ts` ile aynı, makbuz ↔ istek eşleşmesi |
| `packages/host/src/musteri/bagDegeri.ts` | Saf bağ değeri normalizasyonu (`bagDegeriNormalize`, `repoNormalize`): proje, repo `sahip/ad`, `<panel>:<uuid>`, mutlak klasör, fqdn, panel etiketi |
| `packages/host/src/musteri/bagDepo.ts` | `BagDepo`: göç 018 `musteri_bagi` CRUD; (müşteri, tür, değer) tekil |
| `packages/host/src/musteri/bagServis.ts` | `MusteriBagServisi`: normalizasyon, ekle/karar/sil, okuma anında gösterim (proje adı, Coolify durumu, sicil bitişi) |
| `packages/host/src/musteri/bagRpc.ts` | `musteriBagiMetotlariKaydet`: `musteri.baglar/bagEkle/bagKarar/bagSil`; kayıt modunda gizli liste, yazım `kayit_modu` |
| `packages/host/src/musteri/yerelDepo.ts` | `MusteriYerelDepo`: backend (elle → onaylı panel bağı → bilinmiyor) ve hizmetin ödeyecek etiketi (göç 024) |
| `packages/host/src/musteri/yerelRpc.ts` | `musteri.yerel/yerelKaydet`; yazımdan sonra bakım taraması; kayıt modunda gizli okuma, yazım `kayit_modu` |
| `packages/host/src/musteri/istemci.ts` | `KesitIstemcisi`: yalnız defter token'ı (`ledger:read`), tünelsiz HTTPS, 4 MB gövde sınırı; hata kaydı yalnız kod/HTTP durumu/bekleme |
| `packages/host/src/musteri/depo.ts` | `MusteriDepo`: göç 017 tabloları; `kesitUygula` tek işlemde nesil yazar, kaybolan satıra `silindi_at`; hedef değişince eski hedefin satırları silinir |
| `packages/host/src/musteri/gorunum.ts` | Saf liste/detay görünümü: sonraki yenileme, açık alacak, sahiplik belirsizliği; `odemeYonuBelirle` |
| `packages/host/src/musteri/finansDokumu.ts` | Saf `finansDokumuGovdesi`: tüm açık alacaklar (gecikmiş önce, vade artan), etkin hizmet bitişleri, tahsilatlar (ödeme günü en yeni önce, tarihsizler sonda); para birimi toplamları kırpmadan önce |
| `packages/host/src/musteri/butce.ts` | `listeyiSigdir`/`detayiSigdir`/`dokumuSigdir`: 700 KB yanıt bütçesi (IPC 1 MiB çerçeve), aşınca dizilerin sonundan atar, `kirpildi` |
| `packages/host/src/musteri/servis.ts` | `MusteriServisi`: 60 dk zamanlayıcı, tek uçuş, 429 beklemesi, hedef revizyonu; ağsız `liste`/`detay`/`finansDokumu`/`odemeYonu`; isimsiz `musteri.guncellendi` |
| `packages/host/src/ekler/gorevDizini.ts` | Görev ek dizini `<veri>-ekler/gorev/<gorevId>`: `gorevEkDizininiHazirla` (kök, `gorev`, görev dizini sırayla bağsız), `ekDosyasiBagla` (sabit bağ, EXDEV'de kopya), `eskiGorevEkleriniTasi` (açılış göçü), `eskiEkYolunuCevir`/`profilEkYollari` (`profilOku` süzgeci), `gorevEkleriniSupur` (bağlı köke sapmayan süpürme, 30 günlük saklama) |
| `packages/host/src/eksik/hesap.ts` | Saf `eksikGovdesi`: yansımadan eksik alanlar (ilişki, sağlayıcı, tutar, dönem, hesap sahibi, ödeyen, yansıtma; teklif ve ödeme eksikleri, pasif hizmetin açık ödemesi salt-okunur); silinmiş ve arşivli dışarıda, revizyonsuz satır `yazilabilir: false` |
| `packages/host/src/eksik/servis.ts` | `EksikServisi.eksikler()`: ağsız, bütçeyle kırpar, bekleyen kartı `acikKartId` olarak ekler |
| `packages/host/src/eksik/rpc.ts` | `eksikOkumaKaydet`: `musteri.eksikler` (`ui`); kayıt modunda `gizli` boş liste |
| `packages/host/src/eksik/kartAc.ts` | `EksikKartServisi.kartAc`: müşteri başına tek `kayit_duzeltme` kartı, aynı hedefteki bekleyen kart geçersizlenir; `acikEksikKartlari` |
| `packages/host/src/eksik/kartRpc.ts` | `eksikKartMetoduKaydet`: `musteri.eksikKartAc` (`ui`, `adIcermez: true`); kayıt modunda `kayit_modu` |
| `packages/host/src/eksik/islemKartAc.ts` | `musteri.eksikIslemAc`: tek açık alacak silme (`odeme_silme`) ya da teklif düzeltme (`teklif_duzeltme`) kartı; açılış anlığı, dedupe `eksik-islem:o|t:<id>` |
| `packages/host/src/eksik/islemOnizleme.ts` | İşlem kartı önizlemesi: `odeme_sil` / `teklif_guncelle` isteği, açılış anlığı bayatlık denetimi, başarılı silmede `odeme_yansima.silindi_at` (`islemMakbuzuIsle`) |
| `packages/host/src/eksik/onizleme.ts` | `kayitPlaniKur`/`kayitOnizle`: kart + güncel yansıma → tek `kayit_changeset` (yalnız değişen alanlar; sahiplik, açık alacak, arşiv ve alan adı tekilliği denetimi) |
| `packages/host/src/finansCalisani/index.ts` | `ofis-finans` süreç içi MCP sunucusu kurucusu `finansMcpKur` (her koşuya yeni `createSdkMcpServer`, SDK tembel `import()`); dışa aktarımlar |
| `packages/host/src/finansCalisani/tipler.ts` | Ortak tipler: servis kapıları (`FinansServisleri`, `MusteriKapisi`, `UygulayiciKapisi`) ve koşu bağlamı `FinansKosu` |
| `packages/host/src/finansCalisani/semalar.ts` | Araç girdi şemaları (zod; MCP'ye ham şekil, işleyicide tam şema) |
| `packages/host/src/finansCalisani/araclar.ts` | Okuma araçları ve araç kaydı; kayıt modunda çalışmaz, yanıt üst sınırı `ARAC_YANIT_AZAMI` |
| `packages/host/src/finansCalisani/yazimAraclari.ts` | Yazım araçları: her biri Onay kutusu kartı açar; `odeme_sil` / `fatura_toplu_gerekmez` kalkan kartına düşer |
| `packages/host/src/finansCalisani/yazim.ts` | Yazım hattı: kart aç → önizle → onay satırına koşu/görev damgası → uygula; `FINANS_DOGRUDAN_YAZIM`, koşu başına `KOSU_YAZIM_TAVANI` = 40; doğrudan yazım yalnız UI kökenli görev + `tam` erişim + bu koşuda `musteri_detay` ile okunan müşteri; değilse kart açılır, istenen eylem kanıt özetine yazılır |
| `packages/host/src/finansCalisani/hiz.ts` | `YazimKuyrugu`: tek kuyruk, yazımlar arası ≥ 3,5 sn; `crm_hiz_siniri` / 429'da 60 sn bekle, 3 deneme |
| `packages/host/src/finansCalisani/zincir.ts` | `proje_tahsilati` zinciri: ana teklif → kabul → `proje_taksidi` → ödenen her taksite `odeme_odendi` → faturasızsa fatura gerekmez; işlem kaydı (`env_snapshot` `finans_zincir`) ile kaldığı yerden sürer, müşteri başına tek zincir, yalnız TRY, taksit eşlemesi makbuz anahtarıyla; `bekleyen_makbuz`'ta durur |
| `packages/host/src/finansCalisani/toplu.ts` | `fatura_toplu_gerekmez`: kart `oneriId` + `kalemOzeti` ile sabitlenir, kalemler tek tek finans kuyruğundan (hız aralığı, 429 bekleme) yazılır |
| `packages/host/src/finansCalisani/kanca.ts` | `finansKaynakli`: finans koşusunda bağlı `ofis-finans` araçlarının PreToolUse girdisine SDK kaynağı ekler (kalkan muafiyeti yalnız bu kaynakla) |
| `packages/host/src/finansCalisani/tarih.ts` | `tahsilat_tarihi_oner`: alan adı hizmetinin ilk dönem başlangıcı, yoksa ilk commit + 14 gün |
| `packages/host/src/finansCalisani/talimat.ts` | `FINANS_TALIMATI`: ücret/bakım kuralları (fiyat rakamı yok) |
| `packages/host/src/baslat/finansCalisani.ts` | `finansCalisaniKur` / `finansCalisaniniBagla`: adaptörler servislerden önce kurulduğu için çözücü geç bağlanır; finans profili değilse, `'is'` hassasiyetinde ya da kayıt modunda MCP yüklenmez |
| `packages/host/src/eksik/tahsilatOnizleme.ts` | `proje_taksidi` / `odeme_odendi` kart önizlemesi: teklif kabul, silinmemiş, bağlı ödeme yok, toplam eşit, vade aralığı; ödeme açık, tarih ≤ bugün |
| `packages/host/src/eksik/kayitMetni.ts` | Onay satırı metni: Showcase alanlarının Türkçe etiketi ve değeri, para birimli tutar |
| `packages/host/src/musteri/rpc.ts` | `musteriMetotlariKaydet`, `musteriSonucSozlesmesi`; kayıt modunda gizli liste, detay ve finans dökümü |

## ag (keşif), kesif
| Yol | Ne yapar |
|---|---|
| `packages/host/src/ag/kesifKapisi.ts` | `KesifKapisi`: izinli köklere (RDAP, TCMB kur bülteni) sırsız https GET (`jsonGetir`, ham `govdeGetir`; başlıklar seçenekle); özel adres reddi, adrese sabitleme, en çok 2 yönlendirme, 256 KB/8 sn sınırı; `kesifIstegiYap` taşıyıcısı |
| `packages/host/src/ag/whoisKapisi.ts` | `WhoisKapisi`: yalnız `whois.trabis.gov.tr:43` (`.tr`), özel adres reddi, adrese sabitleme, 8 sn/16 KiB, istekler arası 2 sn; `whoisIstegiYap` TCP taşıyıcısı (`node:net` lint muafiyeti) |
| `packages/host/src/ag/ozelAdres.ts` | Saf `ozelAdresMi`: özel/ayrılmış IPv4 ve IPv6 aralıkları (v4-eşlemeli ve NAT64 gömülü v4 dahil) |
| `packages/host/src/ag/kesifDns.ts` | `DnsCozucu` ve `sistemDnsCozucu`: `Resolver` sarmalı (3 sn, 2 deneme); HTTP yok |
| `packages/host/src/kesif/alanAdi.ts` | Saf `alanAdiNormalize`, `kayitliAlan` (eTLD+1; `IKI_SEVIYELI_SONEKLER`), `PLATFORM_SONEKLERI`, `tld` |
| `packages/host/src/kesif/rdapKokleri.ts` | IANA RDAP bootstrap yerel alt kümesi: `RDAP_BOOTSTRAP_TARIHI`, `rdapKoku`, `RDAP_KOK_URLLERI` |
| `packages/host/src/kesif/rdap.ts` | `RdapToplayici` (`SicilToplayici`; aynı köke 1500 ms aralık) ve saf `rdapAyristir` (expiration, registrar fn) |
| `packages/host/src/kesif/whois.ts` | `WhoisToplayici` (`SicilToplayici`, RDAP'sız `.tr`) ve saf `whoisAyristir` (`Expires on`, Registrar `Organization Name`, `No match`) |
| `packages/host/src/kesif/dnsToplayici.ts` | `DnsToplayici`: kayıtlı alan NS/MX/A/AAAA, alt ad A/AAAA/CNAME; `ipGrubu` |
| `packages/host/src/kesif/kaynaklar.ts` | Saf `adaylariTopla`: elle, proje `canli`, Coolify FQDN, Showcase hizmetlerini kayıtlı alana göre gruplar |
| `packages/host/src/kesif/takvim.ts` | Saf tarama sıklığı: `sonrakiTarama`, `vadesiGeldi` (haftalık/günlük, hata geri çekilmesi), `uyariBelirle` |
| `packages/host/src/kesif/depo.ts` | `KesifDepo`: `kesif_alan` ve `kesif_gozlemi`; doğrulanmış bitiş okuma sorgusunda korunur |
| `packages/host/src/kesif/hata.ts` | `KesifHatasi`: keşif hata kodları ve Türkçe mesajları |
| `packages/host/src/kesif/servis.ts` | `KesifServisi`: liste, tek uçuşlu arka plan tarama, tik, elle ekle/sil, isimsiz `kesif.guncellendi` olayı |
| `packages/host/src/kesif/rpc.ts` | `kesifMetotlariKaydet`, `kesifSonucSozlesmesi`; kayıt modunda gizli liste ve yazım reddi |

## oneri (Onay kutusu)
| Yol | Ne yapar |
|---|---|
| `packages/host/src/oneri/depo.ts` | `OneriDepo`: göç 018 `musteri_oneri`; `dedupe_key` tekil (reddedilen dönmez, yalnız `gecersiz` yeniden açılır), kart görünümü |
| `packages/host/src/oneri/kesifFarki.ts` | Saf fark kuralları: bitis_ileri, bitis_farkli, kayit_sirketi_degisti, ns_degisti, a_bizden_cikti, alan_dustu; `kesifKartiGecerliMi` |
| `packages/host/src/oneri/sahiplikSinyali.ts` | Saf sahiplik/bağ sinyalleri: kasa fatura → payer=biz, Coolify IP → account_owner=biz, bulut → sor; alt ad, Coolify repo, paylaşılan IP bağ önerileri |
| `packages/host/src/oneri/servis.ts` | `OneriServisi`: liste, ret, `kesifGozlemi` (keşif geri çağrısı), `sinyalTara`, koşulu kalkan kartı `gecersiz`, isimsiz `oneri.guncellendi` |
| `packages/host/src/oneri/uygula.ts` | `OneriUygulayici`: önizleme `approval` açar, onaylı tek POST (bitiş teyidi / sahiplik), 409 → `onizleme_bayat`, belirsiz → `bekleyen_makbuz` + `makbuzAl`; yerel bağ/bilgi onaysız |
| `packages/host/src/oneri/topluGonder.ts` | Toplu "fatura gerekmez" sıralı yürütücü: kalem anahtarı `<anahtar>:<sıra>`, kalıcı ilerleme, kesin ret sürer, belirsizde `makbuzAl` kaldığı yerden |
| `packages/host/src/oneri/rpc.ts` | `oneriMetotlariKaydet`: `oneri.liste/onizle/uygula/reddet/makbuzAl`; kayıt modunda gizli liste, diğerleri `kayit_modu`; kancalar `onizlemeOncesi` (beklenir) ve `uygulamaSonrasi` (uygula/makbuz sonrası), hataları yutulur |

## netlestirme (Netleştirme masası)
| Yol | Ne yapar |
|---|---|
| `packages/host/src/netlestirme/kanit.ts` | Saf `kararliJson`, `kanitOzetiHesapla` (yalnız kalıcı olgular; zaman/kalan gün hariç), `kisaOzet` |
| `packages/host/src/netlestirme/puan.ts` | Saf öncelik puanı (`uyePuaniHesapla`, `kumePuaniHesapla`, `siraKarsilastir`): ≤60 gün > canlı > Showcase eksik > ortak repo > yalnız GitHub |
| `packages/host/src/netlestirme/klasorTara.ts` | Kabuksuz yerel klasör taraması (proje kökü derinlik 1, en çok 300 dizin, `.git/config` origin ve worktree `.git` dosyası → `commondir`) |
| `packages/host/src/netlestirme/kumele.ts` | Saf union-find kümeleme: yalnız kanıtlı kenarlar (Coolify↔FQDN/repo, klasör↔repo/worktree, `ofis.yaml`, Showcase/bağ); paylaşılan IP ve ad benzerliği birleştirmez (`ilgiliOlabilir`) |
| `packages/host/src/netlestirme/taslak.ts` | Saf varsayılan taslak (`varsayilanTaslak`: kendi kurumu `ic_marka`, ortak repo yalnız öneri, sahiplik `bilinmiyor`/`dogrulanacak`), `onerileriHesapla`, `dogrulanmaYuzdesi` |
| `packages/host/src/netlestirme/onizleme.ts` | Saf SÖZLEŞME-W §2.4-A changeset gövdesi kurucu (`changesetHazirla`, `OnizlemeHatasi`); yerel `not`/`sonraSor` sızmaz, kesit v1 `yansima_eski` |
| `packages/host/src/netlestirme/depo.ts` | `NetlestirmeDepo`: göç 019 `netlestirme_adayi`/`netlestirme_karti`; elenen aynı kanıtla dönmez, kanıt değişince `yeniden_acildi=1`, yeni üye elenmiş kümeyi `yeniKanit` ile açar (eski üye elendi kalır); makbuz bekleyen kartın üyeleri kümede sabit; erteleme/eleme bekleyen onayı düşürür |
| `packages/host/src/netlestirme/yazim.ts` | `NetlestirmeYazici`: `onizle` (küme karara açık, `kesit_surumu = 2`, 64 KiB, `approval`; üyeler dondurulur), `onayReddet`, `yaz` (`showcaseBagiAl`, tek POST, başarıda bağlar `onayli` + yalnız dondurulan üyeler `esitle`, 409 → `taslak`), `makbuzAl` (küme başına tek uçuş) |
| `packages/host/src/netlestirme/servis.ts` | `NetlestirmeServisi`: ağsız `yenile`, `kuyruk`, `kart`, `taslakKaydet`, `ertele`, `topluEle`, `geriAl`, isimsiz `netlestirme.guncellendi` |
| `packages/host/src/netlestirme/butce.ts` | Kart yanıtı bütçesi (`kartiSigdir`, `kartliSonucuSigdir`): üye ≤100, ilgili ≤50, 700 KB; kırpılırsa `uyeKirpildi` (önizleme ve yazım tam listeyle çalışır) |
| `packages/host/src/netlestirme/rpc.ts` | `netlestirmeMetotlariKaydet`: 11 `netlestirme.*` metodu (`ui`, `adIcermez: false`); kayıt modunda listeler `gizli`, yazımlar `kayit_modu` |

## finans, git, github, intake
| Yol | Ne yapar |
|---|---|
| `packages/host/src/finans/kayitGorunumu.ts` | Finans ve vade görünümünü kayıt modu için maskeler |
| `packages/host/src/finans/tarih.ts` | Europe/Istanbul takvim günü ve tarih-only yardımcıları |
| `packages/host/src/git/anlikGoruntu.ts` | Koşu öncesi `HEAD` ve `stash create` anlık görüntüsü (geri alma) |
| `packages/host/src/git/bekci.ts` | Ajan yazarken host Git erişimini kilitleyen depo nöbeti |
| `packages/host/src/git/commitGoruntusu.ts` | Commit öncesi dosya durum görüntüsü; geçici indeksi blob'lardan kurar |
| `packages/host/src/github/eslestir.ts` | Remote'u `owner/repo`ya indirger; kurum önerisi, sahip/rol/katkı rozeti |
| `packages/host/src/github/kartlar.ts` | Depo kayıtlarını proje eşlemeleriyle birleştirip envanter kartı üretir |
| `packages/host/src/github/katkiKapsami.ts` | GraphQL ile katkı verilen repoları ve eksik commit'leri toplar |
| `packages/host/src/github/org.ts` | GitHub organizasyonlarını tarayıp envanter partisi üretir |
| `packages/host/src/intake/dogrulama.ts` | Saf iş kabul taslağı doğrulaması: tutar, taksit, tarih, kabul tamam mı |
| `packages/host/src/intake/maskeIstisna.ts` | Tutar maskesinin tarih, saat, süre, e-posta istisnaları |
| `packages/host/src/intake/onizleme.ts` | Okunur önizleme satırları ve Showcase kayıt gövdesi (saf) |
| `packages/host/src/intake/satirlar.ts` | Taslaktan insan dilinde önizleme satırları üretir |
| `packages/host/src/intake/sayiSozcukleri.ts` | Sözcükle yazılan sayıları (Türkçe) tokenize edip maskeler |
| `packages/host/src/intake/talimat.ts` | Araçsız alan çıkarımı için sistem talimatı ve kullanıcı istemi |
| `packages/host/src/intake/tarih.ts` | İş kabul için İstanbul takvim günü işlemleri |
| `packages/host/src/intake/taslak.ts` | Boş taslak, alan açıklamaları, soru grupları, eksik alan seçimi |

## kalkan, mobil, orkestrasyon
| Yol | Ne yapar |
|---|---|
| `packages/host/src/kalkan/desenler.ts` | Dış eylem (push, deploy vb.) komut ve betik desenleri, önek eşleme |
| `packages/host/src/kalkan/kabuk.ts` | Kabuk komutunu çalıştırmadan sözcüklere ve alt komutlara ayırır |
| `packages/host/src/mobil/coolifyNobeti.ts` | Coolify kesinti/iyileşme geçişlerini tek nötr push'ta toplar |
| `packages/host/src/mobil/gorevler.ts` | Cep `gorev.tamamla` / `gorev.ekle` / `gorev.guncelle` / `gorev.sil` işleyicileri; Bugün paketindeki Google görev kimliği `g:` + base64url(sha256(kaynakId \n extId))[0..22] |
| `packages/host/src/mobil/soru.ts` | `MacSoru`: Cep sorusunu araçsız Claude ile yanıtlar (Mac-önce; kapılar: tek soru, saatte 30, kayıt modu, `GmRouter.soruKapisi`); metin yazılmaz |
| `packages/host/src/mobil/isEkleri.ts` | Cep `is.ek` parçalarını ek deposuna yazar (`EkServisi.yukle`, kimlik `cep-<telId>`); `is.gonder`/`is.yanitla` eklerinin tamlık denetimi (`gecersiz_yuk` + yeniden gönder); kesin retle bağsız ekleri bırakır (`EkServisi.birak`) |
| `packages/host/src/mobil/ozelRapor.ts` | `ozelRaporAlintisi`: telefondan verilmiş `ozel` görevin `is.sonuc` özeti rapor.md'nin son `## Koşu` bölümündeki ilk `### Rapor`dan (bayrak `OZEL_OZET_GONDER`); `ozelGorevMu` |
| `packages/host/src/mobil/masaIsleri.ts` | Masaüstü görevleri telefonda (Faz 5, bayrak `MASA_ISLERI_GONDER`): `is.liste` (en çok 30, hassas/kayıt modunda `gizli` satır), canlı `is.olay`, bitiş/limit push'u (yalnız `kullanici` kaynağı), fotoğrafsız yanıt (`kabul`; PIN oturumu istenmez, 4 Ara); terminal satırları `mobil/terminalIsleri.ts` (`terminal.md` §2b) |
| `packages/host/src/mobil/isDurdur.ts` | Cep `is.durdur`: metinsiz `gorev.iptal`, metinli `gorev.yonlendir` (PIN, hassas değil, kayıt modu kapalı, süren koşu); bayat istek (`sonKosuDegisimi` > zarf zamanı) reddi |
| `packages/host/src/mobil/isYaniti.ts` | Bitmiş göreve telefondan yanıtın ortak yolu: bayat denetimi (`sonKosuDegisimi` > zarf zamanı ya da `gordu`), ek çözme, orkestra `gorev.yanitla`, hata eşleme |
| `packages/host/src/mobil/olayObegi.ts` | `OlayObegi`: önemli görev olaylarını 300 ms öbekleyip tek `is.olay` gönderir; `gorevCozucu`, `onemsizKosuOlayi` |
| `packages/host/src/mobil/kotaOzeti.ts` | Telefona `kota.ozet` (bayrak `KOTA_GONDER`): hesap başına sağlık, limit bitişi, pencereler; hesap etiketi gitmez (opak `claude-1`) |
| `packages/host/src/mobil/pushKur.ts` | `PushPlanlayici` kurulumu, tür bazlı anlık push izni `pushIzni('is'\|'onay')` (`mobil.push.is/onay`), nötr `bitisMetni` |
| `packages/host/src/orkestrasyon/bekleme.ts` | Kuyrukta/limitte bekleyen koşunun nedenini zamanlayıcı kararından okur |
| `packages/host/src/orkestrasyon/hesapAta.ts` | `calisan.hesapAta`: çalışana elle kalıcı hesap atar (YAML yazar) |

## ortamlar (coolify, hijyen, mcp-envanter)
| Yol | Ne yapar |
|---|---|
| `packages/host/src/ortamlar/coolify/ayristir.ts` | Coolify uygulama ve deploy yanıtlarını zod ile ayrıştırır |
| `packages/host/src/ortamlar/coolify/envanter.ts` | `CoolifyEnvanteri`: sunucular, sunucu ↔ uygulama, sunucu alan adları, git alanları; 6 saatte bir sıralı GET, `env_snapshot(coolify_envanter)`, `bizimIpler` |
| `packages/host/src/ortamlar/coolify/envanterAyristir.ts` | Saf envanter ayrıştırıcısı: yalnız seçilen alanlar (sentinel/logdrain/ssh/webhook/basic-auth/compose sırları yazılmaz) |
| `packages/host/src/ortamlar/coolify/eskiMcp.ts` | Eski global `coolify-mcp` kayıtlarını `.claude.json`dan okur (salt okuma) |
| `packages/host/src/ortamlar/coolify/kayitGorunumu.ts` | Coolify panel görünümünü kayıt modunda takma adlara indirir |
| `packages/host/src/ortamlar/coolify/mcpPaketi.ts` | Gömülü Coolify MCP çalıştırma komutu ve ortamı |
| `packages/host/src/ortamlar/coolify/mcpSunucu.ts` | Projeye bağlı panel için `coolify-ofis` stdio MCP tanımı |
| `packages/host/src/ortamlar/hijyen/mcp.ts` | MCP hijyen yardımcıları: `.env` adı, düz sır, coolify-mcp adları |
| `packages/host/src/ortamlar/hijyen/toml.ts` | Codex `config.toml` içindeki MCP sunucu tablolarını ayrıştırır |
| `packages/host/src/ortamlar/mcp-envanter/okuyucu.ts` | MCP yapılandırmalarını salt okur; ham sunucu kaydı kurar |
| `packages/host/src/ortamlar/mcp-envanter/surec.ts` | `ps` okuma, süreç grubu öldürme, artık süreç sayımı |
| `packages/host/src/ortamlar/mcp-envanter/yoklayici.ts` | Stdio MCP sunucusunu JSON-RPC ile yoklar (initialize, tools/list) |

## simdi, telegram, yasam, yetenek
| Yol | Ne yapar |
|---|---|
| `packages/host/src/simdi/baglar.ts` | Süreçleri koşu, oturum ve proje uygulamasına bağlar (Şu An) |
| `packages/host/src/simdi/coolifyEsleme.ts` | Projeyi Coolify uygulamasına uuid/ad ile eşler (ağsız) |
| `packages/host/src/telegram/durumSablonu.ts` | `/durum` yanıtı: Şu An'dan sabit metin (askıda: Telegram) |
| `packages/host/src/telegram/gelenTipler.ts` | Gelen dinleyici tipleri ve geliştirme dizini yardımcıları (askıda: Telegram) |
| `packages/host/src/telegram/jeton.ts` | Tek kullanımlık opak eylem jetonları (askıda: Telegram) |
| `packages/host/src/telegram/onayJetonu.ts` | Onay kartı jetonları, bellek içi; Cep onaylarında ETKİN (`mobil/onaylar.ts` `OnayJetonDeposu`, jeton eylemden önce tüketilir) |
| `packages/host/src/telegram/onayKartlari.ts` | Onay kartı kurucuları (`kalkanKarti`, `planKarti`, `coolifyKarti`, `uzaktanKarti`); Cep onaylarında ETKİN (`mobil/onaylar.ts`) |
| `packages/host/src/telegram/pin.ts` | PIN biçimi ve tuzlu özet üretimi/doğrulama (askıda: Telegram) |
| `packages/host/src/yasam/canli.ts` | Proje kartı canlı satırı; yalnız https adres açılabilir |
| `packages/host/src/yasam/gitGozlemiTazele.ts` | Kabul anında hedef projenin git gözlemini yeniler |
| `packages/host/src/yetenek/surumKaynagi.ts` | Sağlayıcı sürümü: `runtime.json` ile `--version` yoklamasından yeni olan |

## Adı başka dizinde de geçen dosyalar
Ana anlatım `host.md` dizin satırında yalın adla; ad tek olmadığı için burada tam yolla.

| Yol | Ne yapar |
|---|---|
| `packages/host/src/adapters/agy/index.ts` | agy adaptör barrel'ı: `AgyAdaptor`, argv, ayarlar, olay ayrıştırıcı, `agyGirdisi` |
| `packages/host/src/adapters/agy/kota.ts` | Tokensız agy kota ayrıştırma: `/usage`, `/credits` JSON çıktısı (ajan turu başlatmaz) |
| `packages/host/src/adapters/agy/tablo.ts` | agy sağlayıcı tablosu girdisi `agyGirdisi` |
| `packages/host/src/adapters/claude/kota.ts` | `claudeKota`: Claude kota yanıtından kota olayları ve etkin pencere |
| `packages/host/src/adapters/claude/profil.ts` | `claudeCalisanAyari`: çalışan ayarı, koşu profiline sabitleme, koşuya bağlı Coolify paneli MCP'si |
| `packages/host/src/adapters/claude/tablo.ts` | Claude sağlayıcı tablosu girdisi `claudeGirdisi` |
| `packages/host/src/adapters/codex/index.ts` | Codex adaptör barrel'ı: `CodexAdaptor`, argv, ayrıştırıcı, kota, `codexGirdisi` |
| `packages/host/src/adapters/codex/kota.ts` | `kotaOku`: `codex app-server` stdio JSON-RPC ile kota okuma, sürüm ayıklama |
| `packages/host/src/adapters/codex/tablo.ts` | Codex sağlayıcı tablosu girdisi `codexGirdisi`, varsayılan hesap profili |
| `packages/host/src/adapters/demo/index.ts` | Demo adaptör barrel'ı: `DemoAdaptor`, senaryo yükleyici |
| `packages/host/src/adapters/ortak/index.ts` | Ortak adaptör barrel'ı: `Adaptor` sözleşmesi, `Normalizer`, `HamKayit`, `SatirOkuyucu` |
| `packages/host/src/ag/loopback.ts` | Saf loopback adres/ad denetimi (IPv6 açma); `fetchSarmal.ts` yeniden dışa aktarır |
| `packages/host/src/artifacts/index.ts` | Artefakt barrel'ı: `ArtifactDeposu`, `mimeKokla` |
| `packages/host/src/baglanti/servis.ts` | Bağlantılar servisi: bot token'ı, sohbet eşleme, PIN, Coolify token'larını doğrulayıp Keychain'e yazar |
| `packages/host/src/baslat/projeler.ts` | Proje servisleri kompozisyonu: GitHub envanteri ve ÇALIŞTIR |
| `packages/host/src/baslat/yasam.ts` | Yaşam döngüsü kompozisyonu: pano + öneri motoru, 6 saatte bir tarama |
| `packages/host/src/bildirim/index.ts` | Bildirim barrel'ı: `MacKanali`, `bildirimMetotlariKaydet` |
| `packages/host/src/bildirim/gorevBildirimi.ts` | `GorevBildirimi` (Faz 5.3): `onay.bekliyor` → `onay_bekliyor`, kullanıcı görevinin `gorev.bitti`'si → `gorev_bitti` nötr Mac bildirimi; `ofis.macBildirim` süzgeci |
| `packages/host/src/calistir/komut.ts` | Profil komutunu çalıştırılabilir satıra çevirir; AI sağlayıcı CLI'ını başlatmayı reddeder |
| `packages/host/src/defter/servis.ts` | Proje defteri servisi: otomatik + elle satırları birleştirir, revizyon denetimli yazım |
| `packages/host/src/cikis/sozluk.ts` | Kayıt modu sözlüğü: etkin ofis.yaml'dan gerçek ad → takma ad (ek iş kimlik sözlüğü ayrı: `kimlik/sozluk.ts`) |
| `packages/host/src/intake/cikarim.ts` | İş Kabul araçsız Claude çıkarımı `IntakeCikarimi`, `jsonAyikla` (ek iş kapsam çıkarımı ayrı: `kapsam/cikarim.ts`) |
| `packages/host/src/kimlik/sozluk.ts` | Kimlik sözlüğü kaynağı ve `sozlukKur` (müşteri, bağ, proje, repo; Türkçe katlama, en uzun terim önce, ≥ 3 karakter) |
| `packages/host/src/kapsam/cikarim.ts` | `KapsamCikarimi`: sızıntı kapısı, tek tur, bir kez yeniden isteme; `form` nedenleri |
| `packages/host/src/finans/hesap.ts` | `finansGorunumuHesapla`: saf finans görünümü; para birimi ayrı, ayrık dilimler |
| `packages/host/src/finans/index.ts` | Finans modülü barrel'ı |
| `packages/host/src/finans/istemci.ts` | Showcase salt-okuma finans istemcisi (`finance-summary`, `finance:read`) |
| `packages/host/src/git/calistir.ts` | `gitCalistir`: host git alt süreci; kabuksuz, sınırlı çıktı ve süre |
| `packages/host/src/git/index.ts` | Git kapısı barrel'ı: profiller, atıf taraması, koşu kancası, anlık görüntü, onaylı push |
| `packages/host/src/git/profil.ts` | Host git'in iki profili: tarama/anlık görüntü (depo programı çalışmaz) ve onaylı yazım |
| `packages/host/src/github/index.ts` | GitHub envanter barrel'ı (`EnvanterDeposu` vb.) |
| `packages/host/src/github/kayitModu.ts` | Kayıt modu envanter görünümü: repo/sahip/org/yol/kurum adlarını gizler |
| `packages/host/src/github/uzlastirma.ts` | `eksikRepolariDogrula`: haritada olmayan repoları GitHub'da doğrular; repo adı denetimi |
| `packages/host/src/google/loopback.ts` | OAuth dönüşü için tek seferlik 127.0.0.1 loopback dinleyicisi |
| `packages/host/src/hesaplar/baglanti.ts` | Hesaplar ekranı yardımcıları: bağlantı testi eşleme, hesap evi, etiket |
| `packages/host/src/hesaplar/index.ts` | Hesaplar modülü giriş fabrikası (`baslat/` çağırır) |
| `packages/host/src/hesaplar/kayit.ts` | ofis.yaml `hesaplar` kaydı; yazım onaylı özete bağlı |
| `packages/host/src/hesaplar/komut.ts` | Giriş `.command` dosyası: Terminal'de `claude auth login` / `codex login` |
| `packages/host/src/intake/finans.ts` | İş Kabul finans gizliliği: istem beyaz listesi, tutar maskesi, model güncellemesi süzgeci |
| `packages/host/src/intake/kanit.ts` | İş Kabul taslak alanlarının kanıt alıntısı doğrulaması |
| `packages/host/src/intake/maske.ts` | Varsayılan red tutar maskesi: NFKC, tarih/telefon dışı rakam dizileri |
| `packages/host/src/ipc/tipler.ts` | IPC sunucusunun dışa açık tipleri ve işleyici hatası |
| `packages/host/src/kalkan/kurallar.ts` | `ofisKurallari`: koşu talimatına eklenen erişim/kalkan kuralları metni |
| `packages/host/src/config/tarayiciOnayi.ts` | Onay bandı: çalışan/sorumlu `tarayici` kipi gevşetmesi ve hesap `chromeCihazi` ekleme/değişimi onaya düşer |
| `packages/host/src/kalkan/tarayiciKarar.ts` | `tarayiciKarari`: Chrome aracı kararı (cihaz sabitleme, ödeme/güvenlik/silme kartı, javascript_tool kartı, batch tek tıklama kuralı, tabId'siz navigate reddi, dosya yükleme realpath, hassas özet) |
| `packages/host/src/kalkan/tarayiciBaglam.ts` | `TarayiciBaglami`: koşu başına sekme adresi/başlığı/kategorisi; yalnız güvenilir araç sonucundan sekme bağlamı, teyitsiz gezinme ve geri yükleme |
| `packages/host/src/kalkan/tarayiciSezgi.ts` | Adres/başlık/gövde/girdi sözlükleri (sorgu ve hash dahil, çok dilli), Luhn kart no ve IBAN denetimi; en iyi çaba |
| `packages/host/src/kisisel/hatirlatma/durum.ts` | Hatırlatma örneği durumu, süreler, geç alma/atlama kuralları (askıda: ilaç) |
| `packages/host/src/kisisel/kfinans/rapor.ts` | Kişisel finans yerel raporu: ay × para birimi × kategori, önceki ay farkı |
| `packages/host/src/kisisel/notlar/bildirim.ts` | `notBildirimleriKur`: not bildirimlerini kurar |
| `packages/host/src/kisisel/notlar/index.ts` | Notlar barrel'ı: kasa göçü, RPC, servis |
| `packages/host/src/kisisel/notlar/tipler.ts` | Notlar iç tipleri: kasa erişimi (AAD), harici görev bağı |
| `packages/host/src/kisisel/takvim/gorunum.ts` | Takvim kaynak önceliği (Mac Takvim), panel listesi, günlük özet bloğu (saf) |
| `packages/host/src/kisisel/takvim/gorevYazma.ts` | Google Tasks yazımı (ekle/güncelle/sil) ve `calendar_task` önbelleğinin anında güncellenmesi; `@default` listesinin kaynağa eşlenmesi |
| `packages/host/src/kisisel/takvim/servis.ts` | Takvim servisi: 15 dk artımlı senkron, kaynak önceliği, Google bağlantısı |
| `packages/host/src/orkestrasyon/cozum.ts` | Kime çözümü: seçilen çalışanı yapılandırmadan koşu profiline çevirir |
| `packages/host/src/orkestrasyon/index.ts` | Orkestrasyon barrel'ı |
| `packages/host/src/orkestrasyon/komut.ts` | Yanıt yolundaki Claude slash komutları: izin/yasak listesi, `komutAyristir`, `komutDogrula`, `komutHedefiDogrula` (bitmiş görevin son adımı, bekleyen soru yok), ham komut metni |
| `packages/host/src/orkestrasyon/kosu.ts` | `kosuBaslat`: adaptör olayları, tavan ve onay bekleyişi, `CalisanKosu` üzerinden ara mesaj/yumuşak kesme ve rapor kaydı |
| `packages/host/src/orkestrasyon/kuyruk.ts` | Kuyruk ve sınırlar: çalışan başına FIFO, sağlayıcı ve genel eşzamanlılık |
| `packages/host/src/orkestrasyon/motor.ts` | `OrkestraMotoru`: kuyruk ve koşu yaşam döngüsü, `devamKosusu` ile aynı oturumda yanıt metni ve isteğe bağlı yeni profil |
| `packages/host/src/orkestrasyon/plan.ts` | GM planı: router girdisi, JSON ayrıştırma, host doğrulaması, zincir talimatı |
| `packages/host/src/orkestrasyon/profilDegisim.ts` | Model/effort değişikliğinde yeni `SabitProfil`, tavan hesabı ve yetenek kapıları |
| `packages/host/src/orkestrasyon/rapor.ts` | `raporEkle`: koşu çıktısını, kullanıcının yanıtını ve redakteli ara mesajları görev raporuna ekler |
| `packages/host/src/orkestrasyon/rpc.ts` | Orkestrasyonun RPC kayıtları, `gorev.mesaj` ve `gorev.yonlendir` dahil |
| `packages/host/src/orkestrasyon/servis.ts` | `OrkestraServisi`: görev başlatma, devam, yanıt, ara mesaj ve yönlendirme girişleri; kota ve oturum kapıları |
| `packages/host/src/orkestrasyon/tavan.ts` | Tavanlar: görev tavanı, ofis günlük Claude tavanı, zaman aşımı bekçisi |
| `packages/host/src/orkestrasyon/yanit.ts` | Yanıt, ara mesaj ve yönlendirme prompt'ları; devam koşusuna `yanit.txt` (0600), izinli Claude slash komutu için ham metin |
| `packages/host/src/orkestrasyon/gorevAkis.ts` | `gorev.akis` RPC'si: görevin koşularındaki `KOSU_OLAY_TURLERI` olayları (event⋈run⋈step, indeksli), `onceId`/`sinir` ile geriye sayfa (önce yalnız id, payload birincil anahtarla 50'lik öbeklerle, bütçe dolunca okuma durur), artan sıra, 768 KB bayt bütçesi (aşınca `dahaVar`; tek büyük olay kırpılır, sığmayan atlanır; `sonrakiOnceId` taranan en küçük id, boş sayfada da ilerler); her olay `olayCikisi` (abonelik çerçevesiyle aynı kayıt modu görünümü), hassas görevde okumada da boşaltma + `hassas: true` işareti, kayıt modunda hassas görev boş |
| `packages/host/src/orkestrasyon/uzaktanOturum.ts` | Remote Control adres deposu (bellek, koşu bitince silinir) ve `gorev.uzaktanAdres` RPC'si (kayıt modu, hassas görev ya da redaksiyon değişikliğinde null) |
| `packages/host/src/orkestrasyon/tarayiciGoruntu.ts` | Tarayıcının son ekran görüntüsü deposu (koşu dizininde 0600, yalnız `is` görevinde ve kayıt modu kapalıyken) ve `gorev.tarayiciGoruntu` RPC'si |
| `packages/host/src/orkestrasyon/yonlendir.ts` | `gorev.mesaj` ve `gorev.yonlendir`: etkin koşu, hassasiyet ve kayıt modu denetimleri, yumuşak kesme veya aynı oturumda yeni koşu |
| `packages/host/src/ortamlar/coolify/istemci.ts` | `CoolifyIstemcisi`: v4 API salt-okuma istemcisi, yol izin listesi |
| `packages/host/src/ortamlar/coolify/servis.ts` | `OrtamlarServisi`: Coolify panel taraması ve rapor |
| `packages/host/src/ortamlar/hijyen/projeler.ts` | Proje git hijyeni ve ayar yedeği uyarıları |
| `packages/host/src/ortamlar/hijyen/rapor.ts` | `hijyenRaporuOlustur`: MCP/ayar hijyen raporu |
| `packages/host/src/ortamlar/mcp-envanter/index.ts` | MCP envanteri + sıfır token yoklama girişi |
| `packages/host/src/ortamlar/mcp-envanter/maske.ts` | Sır minimizasyonu: argv, URL ve hata metni maskeleme |
| `packages/host/src/ortamlar/mcp-envanter/tipler.ts` | MCP envanteri sözleşme tipleri |
| `packages/host/src/ozet/brifing.ts` | Günlük brifing: dünden beri iş görev/koşu/onay sayıları, yalnız SQLite |
| `packages/host/src/ozet/gorunum.ts` | Günlük özet parçaları, kurum/proje görünümü; kişisel blok kayıt modunda yazılmaz |
| `packages/host/src/ozet/haftalik.ts` | Haftalık değerlendirme: son 7 gün, yalnız `is` görevleri, SQLite'tan |
| `packages/host/src/ozet/kuyruk.ts` | `gunlukOzetKuyrugaAl`: günlük özeti outbox'a koyar (`gunluk_ozet`) |
| `packages/host/src/rutinler/index.ts` | Rutinler barrel'ı |
| `packages/host/src/surec/gozlem.ts` | Süreç gözlemi: yalnız `ps`/`lsof` okur, sinyal göndermez |
| `packages/host/src/surec/uyanikTut.ts` | `UyanikTut` (Faz 5.4): aktif koşu ya da ön planı `zsh`/`-zsh` dışı canlı zsh kabuğu varken macOS'ta `/usr/bin/caffeinate -i -w <host pid>`; Claude CLI terminalleri sayılmaz; `ofis.uyanikTut: false` kapatır |
| `packages/host/src/simdi/kaynak.ts` | "Şimdi" panosu veri kaynağı yardımcıları (`simdi/` dizininde) |
| `packages/host/src/zamanlayici/gunluk.ts` | Günlük özet zamanlayıcı anı hesabı (`zamanlayici/` dizininde) |
| `packages/host/src/telegram/baglanti.ts` | Telegram bağlantı durumu: Keychain sırları, getUpdates sağlığı (askıda: Telegram) |
| `packages/host/src/telegram/gelen.ts` | Tek getUpdates long-poll döngüsü, allowlist, tekilleştirme (askıda: Telegram) |
| `packages/host/src/telegram/istemci.ts` | Telegram Bot API istemcisi, FetchSarmal üzerinden (askıda: Telegram) |
| `packages/host/src/telegram/komut.ts` | `/durum` ve `/çalıştır` komutları (askıda: Telegram) |
| `packages/host/src/yasam/git.ts` | `gitEtkinligi`: proje kökü ve `for-each-ref` ile son git etkinliği |
| `packages/host/src/yasam/pano.ts` | Projenin kurumuna ait paneller, klonlu proje görünümü |
| `packages/host/src/yasam/uzlastirma.ts` | YAML ile envanter proje uzlaştırması, kayıt modunda gizleme |
| `packages/host/src/yetenek/coolifyKanit.ts` | Claude için Coolify kanıtı: koşuya yalnız gömülü `coolify-ofis` MCP girer |
| `packages/host/src/yetenek/durum.ts` | Probe kaydından görünür yetenek durumu türetme |
| `packages/host/src/yetenek/gozlem.ts` | Gerçek koşu gözlemi: başarılı `tool_use` → `denendi` kanıtı |
| `packages/host/src/yetenek/index.ts` | Yetenek barrel'ı |


## Yıllık bakım

| Dosya | Görev |
|---|---|
| `packages/host/src/bakim/donem.ts` | Kökten UTC dönem hesabı ve sınır indeksi |
| `packages/host/src/bakim/bekci.ts` | Müşteri kapsamı, erteleme ve yıllık ücret ihlalleri |
| `packages/host/src/bakim/takvim.ts` | Üç vade kaleminin takvim pencereleri |
| `packages/host/src/bakim/plan.ts` | Bekçi ve takvimden bakım kartı ve fiyat önerisi (karar → önceki yıl → tarife (backend biliniyor, para birimi uyumlu) → satır); döviz kartında bugün geçerli `kur` |
| `packages/host/src/bakim/depo.ts` | Tarama izi, fiyat kararı ve kart uzlaştırma |
| `packages/host/src/bakim/servis.ts` | Tarama, 09.00 tiki, yeni kesit, durum ve şerit; `dovizGerekli` (kur çekimi gerekli mi), `kesitSurumu` |
| `packages/host/src/bakim/gorunum.ts` | Hizmet adımları ve on iki aylık müşteri şeridi |
| `packages/host/src/bakim/onizleme.ts` | Bakım kartı girdisinden onaylanabilir değişiklik; döviz alacağının TL tahsilatı (`settlement`: kur elle ya da son bülten, güncel olmayan bültende kur elle istenir, %99 tam / altı kısmi / %105 üstü ret; kesit v6) |
| `packages/host/src/bakim/rpc.ts` | `bakim.*` yöntemleri ve kayıt modu |
| `packages/host/src/baslat/bakim.ts` | M5 bakım kurulumu, katalog tarifesi kaynağı, `musteri.yerel*` ve `kur.liste` kaydı, 60 saniyelik tik (peşinden günlük kur); `kurGetiricisi` (TCMB köküne `KesifKapisi`) |
| `packages/host/src/kur/tcmb.ts` | TCMB bülteni: arşiv adresi (`tcmbAdresi`), XML çözümü (`tcmbCoz`: USD/EUR Döviz Satış, birim 1, kur 10^4 tamsayı) |
| `packages/host/src/kur/servis.ts` | `KurServisi`: `doviz_kuru` önbelleği; `gecerli` (o güne girilmiş elle kur, yoksa günden önceki son TCMB bülteni, 14 gün, 4 günden eski `eski`; elle kur sonraki günlere geçmez), `guncelMi` (arada çekilemeyen iş günü bülteni yok), `hazirla` (geri yürüme; USD+EUR tam bülten), `gunluk` (günde en çok 2 deneme), `elleKaydet` (onay anına göre; geç makbuz yeniyi ezmez), `liste` |
| `packages/host/src/kur/rpc.ts` | `kur.liste` (yalnız `ui`; kayıt modunda `gizli`) |
| `packages/host/src/oneri/istekler.ts` | Kalıcı onay isteğinin şeması, revizyon hedefi ve gönderimi (`kayit_changeset`: Eksikler müşteri başına atomik changeset) |
| `packages/host/src/oneri/onizleme.ts` | Keşif ve sahiplik kartı önizlemeleri |
| `packages/host/src/showcase/odemeYazmaSemasi.ts` | Y1–Y3 istek ve makbuz şemaları |
| `packages/host/src/migrations/021_bakim.ts` | Kesit v3 alanları, fiyat kararları ve bekçi izi |

## Fatura

| Dosya | Görev |
|---|---|
| `packages/host/src/fatura/kuyruk.ts` | Saf kuyruk: alacak başına belge, tahsil, tek sınıf ve doğrulama nedeni; sınıf özeti |
| `packages/host/src/fatura/plan.ts` | Saf kart planı: `fatura_taslagi` (alacak başına, birleşebilir liste) ve `fatura_kesim` |
| `packages/host/src/fatura/onizleme.ts` | Fatura kartı girdisinden Showcase isteği ve değişiklik alanları |
| `packages/host/src/fatura/depo.ts` | Tarama izi, kart başlangıç günü, elle kart (başarılı eylemde tüketilir) ve kart uzlaştırma (makbuz revizyonu yansımadan kart yeniden açılmaz) |
| `packages/host/src/fatura/servis.ts` | Hazırlık (v4), tarama, günlük tik, kuyruk ve elle kart açma |
| `packages/host/src/fatura/gorunum.ts` | `fatura.kuyruk` gövdesi, süzgeç ve bayt bütçesi |
| `packages/host/src/fatura/rpc.ts` | `fatura.*` yöntemleri (kuyruk, kart, ayar, alacak işareti) ve kayıt modu |
| `packages/host/src/fatura/topluPlan.ts` | Saf toplu "fatura gerekmez" kartı: varsayılanla muaf ödenmiş alacaklar, kimliğe göre ilk 50, küme özeti anahtar |
| `packages/host/src/fatura/isaret.ts` | Alacağın etkin "fatura gerekli" kararı: varsayılan, elle işaret, faturalı ek iş; kuyruk ve müşteri sayacı ortak |
| `packages/host/src/baslat/fatura.ts` | M5 fatura kurulumu, eşitleme sonrası tarama ve tik |
| `packages/host/src/showcase/faturaYazmaSemasi.ts` | SÖZLEŞME-F (F1–F4) istek ve makbuz şemaları |
| `packages/host/src/migrations/022_fatura.ts` | Kesit v4 fatura yansıması, ödeme fatura bağı, tarama izi ve elle kart |

## Ek iş fiyatı

| Dosya | Görev |
|---|---|
| `packages/host/src/fiyat/sayi.ts` | Tamsayı bölme (yarım yukarı), basamağa yuvarlama, medyan |
| `packages/host/src/fiyat/bant.ts` | Hücre kalemleri, efor bandı bulma ve bant bedeli |
| `packages/host/src/fiyat/ozet.ts` | Kararlı JSON, sırasız girdi özeti (sha256) ve katalog özeti (onay hash'i) |
| `packages/host/src/fiyat/katalogOner.ts` | Kalibrasyon eksikleri ve sürüm 1 türetimi: senaryo → karmaşıklık oranı → yok; senaryo kontrolü |
| `packages/host/src/fiyat/motor.ts` | `fiyatHesapla`: satır → aciliyet → asgari bedel (null: yok) → yuvarlama; alt/üst senaryo ve dayanak |
| `packages/host/src/fiyat/siteMotor.ts` | `siteFiyatHesapla`: panelsiz/panelli bant, kalemsizde bant ortası, efor (bant ortası × saatlik) taban/tavanla, yuvarlama sonra kırpma |
| `packages/host/src/fiyat/siteDepo.ts` | `site_fiyat_karari`: aç, onayla (tutar, faturalı), reddet, liste |
| `packages/host/src/fiyat/emsal.ts` | Emsal kuralı (kabul, tek kalem, asgarisiz, yıl çarpanı) ve karar kaydı tipi |
| `packages/host/src/fiyat/kalibrasyonOnerisi.ts` | Aylık öneri: hücre başına ≥ 3 örnek, ≥ 500 bp sapma |
| `packages/host/src/fiyat/depo.ts` | Kalibrasyon taslağı, katalog sürümleri (öneri, onay, ret) ve fiyat kararları |
| `packages/host/src/fiyat/servis.ts` | Hazırlık (v5), katalog önerisi ve `plan` onayı, hesap, kararlar, aylık tarama, müşteri sonucu |
| `packages/host/src/fiyat/rpc.ts` | `fiyat.*` yöntemleri ve kayıt modu |
| `packages/host/src/showcase/teklifYazmaSemasi.ts` | SÖZLEŞME-P (P1 ek iş taslağı, P2 taksit) istek ve makbuz şemaları |
| `packages/host/src/migrations/023_fiyat.ts` | Kesit v5 teklif/ödeme alanları, kalibrasyon, katalog, kararlar ve aylık tarama izi |
| `packages/host/src/migrations/024_fiyat_modeli.ts` | Yerel müşteri/hizmet/alacak bilgisi, fatura varsayılanı, site fiyat kararı, `fiyat_karari.faturali`, bakım kaynağı `tarife` |
| `packages/host/src/migrations/025_kur_ana_teklif.ts` | Döviz kuru önbelleği (`doviz_kuru`, `kur_durumu`), kesit v6 TL tahsilatı yansıması, site kararının ana teklif bağı |
| `packages/host/src/kimlik/desenler.ts` | URL, e-posta, FQDN, telefon (TR ve uluslararası), IPv4 desen eşleşmeleri |
| `packages/host/src/kimlik/maske.ts` | `kimlikMaskele` (desen → sözlük → tutar maskesi), `geriCevir`, `sizintiVarMi` |
| `packages/host/src/kapsam/sema.ts` | Kapsam çıktısı izin listesi; fazla alan sayımı, kanıt denetimi, metin tutar süzgeci |
| `packages/host/src/kapsam/talimat.ts` | Sistem talimatı ve istem (kalem kodu + tanım; fiyat, saat, tarife yok) |
| `packages/host/src/ekis/servis.ts` | `EkIsServisi`: `kapsam` (maske → çıkarım → yerel geri çevirme → bakım işareti), `kartAc` (bakım → motor → karar → kart; tekrar aynı kart) |
| `packages/host/src/ekis/bakimKapsami.ts` | Saf bakım kapsamı kararı (kapsamda, soru, dışında) ve satır ayrımı |
| `packages/host/src/ekis/bakimDurumu.ts` | `bakimTamamMi`: müşterinin bakım rozeti (tamam, değil, bilinmiyor); bilinmiyorsa kart açılışı ve P1 önizlemesi erteler |
| `packages/host/src/ekis/sablon.ts` | Teklif bölüm başlıkları (kalem etiketi × adet), bakım sorusu ve kart kanıt özeti |
| `packages/host/src/ekis/onizleme.ts` | `fiyatKartiOnizle`: P1 ek iş taslağı (etiket kuralı, `pricing_ref`, üst teklif `ana/kabul`, arşivsiz müşteri, bakım kapsamı yeniden denetimi), P2 taksit (toplam eşitliği, `taksit-NN` anahtarları, vade 2015-01-01 … bugün+1830), yerel katalog onayı |
| `packages/host/src/ekis/yazim.ts` | `FiyatKartYazimi`: onay anında karar `onaylandi` ya da katalog `etkin`, makbuzda `teklif_yazildi`, retle karar/öneri kapanışı |
| `packages/host/src/ekis/kartlar.ts` | `FiyatKartTaramasi`: eşitleme sonrası müşteri sonucu, taksit kartı (`TAKSIT_KARTI_ACIK` kapalıyken açılmaz, bekleyen kapanır) ve aylık `katalog_guncelleme` kartı |
| `packages/host/src/ekis/rpc.ts` | `ekIs.*` yöntemleri ve kayıt modu |
| `packages/host/src/ekis/siteServis.ts` | `SiteIsiServisi.kartAc`: etkin katalogla site önerisi → yerel karar → `site_fiyati` kartı (Showcase yok, v5 gerekmez) |
| `packages/host/src/ekis/siteRpc.ts` | `siteIsi.kartAc` yöntemi ve kayıt modu |
| `packages/host/src/baslat/fiyat.ts` | M5 fiyat kurulumu (`faturaKur` deseni): `fiyat.*`, fiyat kartı dikişi, eşitleme sonrası tarama |
| `packages/host/src/baslat/ekis.ts` | Ek iş kurulumu: kimlik sözlüğü kaynağı, `ekIs.*` ve `siteIsi.kartAc`; çıkarım `baslat/intake.ts` `ekIsCikarimKur` |
| `packages/host/src/vade/macHedefi.ts` | Mac'e adsız, tutarsız ve eylemsiz vade bildirimi |

## Kaynak izleyici

| Dosya | Görev |
|---|---|
| `packages/host/src/kaynak/olcum.ts` | Saf `basincDuzeyiAyristir`, `takasAyristir` ve `kaynakOlc` (`/usr/sbin/sysctl` ≤ 2 sn, `statfs`, RSS; fırlatmaz, bilinmeyen null) |
| `packages/host/src/kaynak/kademe.ts` | Saf kademe ve histerezis: bellek baskısı/takas (kritikten çıkış 60 sn kesintisiz) ve disk 5/10 GiB + 1 GiB dönüş payı |
| `packages/host/src/kaynak/gunluk.ts` | `KaynakGunlugu`: bellekte en çok 500 kayıt / son 2 saat (kişisel veri, yol ve termId yok) |
| `packages/host/src/kaynak/izleyici.ts` | `KaynakIzleyici` (`KaynakKoruma`): 30 sn unref ölçüm, duvar saati sıçraması (> 120 sn), PTY duraklama sayacı, disk girişinde WAL checkpoint |
| `packages/host/src/kaynak/rpc.ts` | `kaynakMetotlariKaydet`: `kaynak.durum` (`ui`, kayıt modunda açık) |
| `packages/host/src/kaynak/index.ts` | Kaynak izleyici modülü barrel'ı |
| `packages/host/src/baslat/arkaPlan.ts` | `arkaPlanYoneticisiKur`: arka plan zamanlayıcı denetimi (showcase, envanter, hatırlatma) ve `config.degisti`/`config.onayBekliyor` tepkisi (`baslat/index.ts` yardımcısı) |
| `packages/host/src/baslat/kaynak.ts` | `kaynakKur`: `KaynakIzleyici` + `db.walCheckpoint()` + `kaynak.durum` kompozisyonu |

## Yönetici (root) komutu

Akış `akislar.md` §11; kullanıcı belgesi `docs/yonetici-komutlari.md`.

| Dosya | Görev |
|---|---|
| `packages/host/src/yonetici/index.ts` | `yoneticiKur`: istek deposu + kök yardımcı köprüsü + günlük + soket (kurulum yan etkisiz; dinleme `soket.dinle`) |
| `packages/host/src/yonetici/istekler.ts` | `YoneticiIstekleri`: bellek içi istekler (en çok 3 bekleyen, saatte 20, 2 dk ömür), yasak karakter, kayıt modu reddi, karar → yardımcı |
| `packages/host/src/yonetici/soket.ts` | `YoneticiSoketi`: 0600 `yonetici.sock` (`soketDizini`), bağlantı başına tek NDJSON istek, kanca token atfı, kopmada iptal; `yoneticiSoketYolu` |
| `packages/host/src/yonetici/yardimci.ts` | `KokYardimci`: `sudo -n /Library/PrivilegedHelperTools/meanval-kok durum\|calistir`, zod çıktı, kopya açık anahtarla erken imza denetimi |
| `tools/meanval-kok/main.swift` | Kök yardımcının alt komutları ve host ile JSON sözleşmesi |
| `packages/host/test/yonetici/kokYardimci.test.ts` | Kök yardımcının Swift test derlemesi, imza vektörü, retler ve kabuk sınırları |
| `packages/host/src/yonetici/rozetler.ts` | Kart risk rozetleri (kalıcı silme, `curl\|sh`, kullanıcıya ait yürütülebilir, güven çapası); `kalkan/kabuk.ts` ayrıştırıcısı |
| `packages/host/src/yonetici/gunluk.ts` | `YoneticiGunlugu`: içeriksiz günlük (istekId, komut özeti 12 hex, ilk sözcük, sonuç, süre) |
| `packages/host/src/yonetici/istemci.ts` | `ofis-yonetici` CLI (esbuild → `dist/paket/ofis-yonetici.mjs`): `soketYoluBul` (`OFIS_YONETICI_SOCK`, yoksa kanca soketinin dizini), retlerde çıkış 77 |
| `packages/host/src/mobil/yonetici.ts` | `MobilYonetici` (bayrak `YONETICI_CEP_GONDER`, açık; 13 Ara): `yonetici.liste`, içeriksiz push, `yonetici.karar`, `yonetici.anahtar` → `<veri>/yonetici/bekleyen.pub` |
| `packages/host/src/baslat/yonetici.ts` | `yoneticiAcilisKur`: açılış kablolaması (token atfı, terminal proje adı), bind sonrası dinleme; üretimde `sariciYaz` → `~/.local/bin/ofis-yonetici` (imzasız kullanıcı dosyasına dokunmaz) |
