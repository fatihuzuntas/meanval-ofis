# Harita: kişisel şifreli kasa (kisisel.db) · ofis.yaml · Keychain
Son doğrulama: 27 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller.
Kısaltma: yollar `packages/host/src/` altındadır (aksi yazılmadıkça). RPC ayrıntısı: `docs/harita/rpc.md`; ofis.db: `veri-ofis-db.md`.

## 0. Özet
- `kisisel.db` yolu: `yollar.ts` (`kisiselDb` = `<veri>/kisisel.db`; `<veri>` = `--veri-dizini` / `OFIS_VERI_DIZINI` / `~/Library/Application Support/<ad>`); işletim DB'si ayrı: `ofisDb` = `ofis.db`. Kasa DB'si ofis.db'ye karışmaz.
- Şifreleme: alan düzeyi AES-256-GCM, 32 bayt anahtar Keychain'de (`ofis.kasa`). Blob = `[1 bayt sürüm][12 iv][16 etiket][gövde]`. AAD = `JSON([tablo, sutun, satirId])` (`kisisel/kasa.ts` `ekVeri`/`sifrele`/`coz`). Satır başka satıra kopyalanırsa çözülmez.
- Düz (şifresiz) sütun yalnız sorgu/sıralama içindir (kimlik, tarih, durum, sınıf); içerik her zaman `*_enc`.
- Kasa kapalı/anahtarsız: `KasaKilitli`, `KasaCozmeHatasi` (`kisisel/kasa.ts`). Açılış kararı `baslat/kasa.ts`: `kisiselModulEtkinMi` (`kisisel.ilac|takvim|finans|notlar|ilan.etkin`) ya da `abonelik.etkin` → `kasaGerekliMi`, `kasaKur`. Tutucu/katmanlar: `baslat/kisisel.ts` (`kasaTutucuKur`, `abonelikKasasi`, `hatirlatmaKatmaniKur`), `baslat/kisiselMk.ts` (takvim+notlar+kfinans+ilan kurulumu, `kisiselMkKaydet`; `ilanBagla(terminal)` ile terminal sonradan bağlanır, mevcut kişisel tike `ilan.tik` eklenir).
- Göç listesi tek yerde: `KASA_MIGRATIONLARI` (`kisisel/kasa.ts`; sürüm 5-7 modül dosyalarından gelir). Yeni tablo = yeni modül göçü + bu liste + `Alan`/`ModulTablosu` tipi (+ takvimse `TakvimTablosu`, `kisisel/takvim/tipler.ts`).

## 1. kisisel.db tabloları
| tablo | göç (sürüm) · dosya | şifreli alanlar (AES-GCM) | ne tutar |
|---|---|---|---|
| `kasa_dogrulama` | `kasa.ts` `anahtariDogrula` (göçsüz, ilk açılışta) | `deger` (sabit `'kasa'`) | anahtar doğrulama kaydı (tek satır, id=1) |
| `reminder_plan` | 1 `001_hatirlatma` · `kasa.ts`; depo `kisisel/hatirlatma/plan.ts` | `schedule_enc`, `saglik_enc` | ilaç hatırlatma planı (askıda, `ILAC_ACIK`); slot sabah/ogle/aksam/gece/ek1-4 |
| `reminder_fire` | 1, 3 `003_hatirlatma_uyanis` (`acted_on_wake`), 4 `004_hatirlatma_plan_surumu` (`plan_slot`, `plan_saglik_enc`) · `kasa.ts`; depo `hatirlatma/durum.ts`, Cep ön-açma `hatirlatma/mobilPlan.ts` | `plan_saglik_enc` (plan `saglik_enc` blobunun anlık kopyası) | planlanan tetik + durum (planlandi..kacirildi), UNIQUE(plan_id, scheduled_for) |
| `action_token` | 1 · `kasa.ts`; `jetonDeposu()` → `telegram/jetonDeposuKasa.ts` | yok (token düz) | Telegram "aldım/ertele" tek kullanımlık jetonları |
| `bill` | 2 `002_abonelik` · `kisisel/abonelik/depo.ts` (`BILL_SEMASI`) | `veri_enc` | abonelik/fatura; düz: `org_id` (kurum), kind, cycle, next_due, auto_pay, active |
| `bill_occurrence` | 2 · aynı | yok | dönem bazlı bekliyor/odendi/iptal; PK(bill_id, due_date) |
| `bill_link` | 2; 8 `008_abonelik_bag_donemi` (`yerel_donem`, `yetkili_donem`) · `abonelik/depo.ts`, `kasa.ts` | yok | fatura ↔ dış kayıt (`kaynak`, `kaynak_id`) eşleşmesi: iliski ayni/iliskili, onay oneri/onayli/ret |
| `ilan_tarama` | 9 `009_ilan` · `kisisel/ilan/goc.ts` (`ilanKasaGocu(9)`) | `veri_enc` (sessionId, hesapId, konu) | iş taraması: durum suruyor/bitti/kesildi (tek `suruyor`, kısmi UNIQUE), başlangıç/bitiş, yeni/uygun/başvuru sayıları |
| `ilan_kaydi` | 9 · aynı | `veri_enc` | ilan: `anahtar_hash` PK (`ilanAnahtarHash`), kaynak kariyer_net/kariyer_kapisi/iskur/sirket, puan 0-100, durum yeni/uygun/basvuruldu/belirsiz/vazgecildi/engel/elendi, `elle_isaretli`, `tarama_id` |
| `ilan_zaman` | 9 · aynı | yok | tek satır (id=1): `ertelendi_at` ("Sonra"), `atlanan_at` ("Bu turu atla") |
| `google_baglanti` | 5 `005_takvim` · `kisisel/takvim/goc.ts` (`TAKVIM_SEMASI`) | yok | Google bağlantı durumu (bagli/yeniden_baglan) |
| `google_baglanti_yetki` | 5 · aynı (sonradan, IF NOT EXISTS; kasa açılışında tamamlanır) | yok | görev yazma kapsamı `yazma` 0/1; satır yoksa bilinmiyor (yazabilir sayılır, ilk 403'te 0); jeton yanıtı `scope`undan yazılır |
| `google_baglanti_hesap` | 5 · aynı | `veri_enc` | hesap etiketi/e-posta; PK = `baglanti_id` (1:1, ON DELETE CASCADE) |
| `calendar_source` | 5 · aynı | `veri_enc` (ad, takvim kimliği, sync_token) | kaynak: kind eventkit/google, icerik takvim/gorev, sinif ozel/saglik, telegram_view, durum |
| `calendar_event` | 5 · aynı | `veri_enc` (başlık, ical_uid) | olay; start_at/end_at düz; id yok, UNIQUE(source_id, ext_id, original_start) |
| `calendar_task` | 5 · aynı | `veri_enc` (`baslik`; Google'da opsiyonel `not`, `tamamlandiAt`; göç yok, eski satır yalnız `baslik`) | takvim görevi (due_date/due_at düz); Google satırları: açıklar + bugün tamamlananlar; UNIQUE(source_id, ext_id) |
| `personal_item` | 6 `006_notlar` · `kisisel/notlar/goc.ts` (`NOTLAR_SEMASI`) | `veri_enc` (başlık, gövde, vade saati) | not / yapılacak; saglik sınıfına `task_id` bağlanamaz (CHECK) |
| `personal_item_bildirim` | 6 · aynı; yazan `notlar/bildirim.ts` | yok | vade bildirimi izi; `id` = `not:` + sha256([item.id, vadeAni]) (FK değil), `vade_ani` |
| `ledger_entry` | 7 `007_kisisel_finans` · `kisisel/kfinans/goc.ts` (`kfinans007`) | `veri_enc` | kişisel finans defteri (entry_date düz) |
| `share_grant` | 7 · aynı | yok (yalnız hash) | finans paylaşım izni (preview_hash UNIQUE, soru_hash, alici, consumed_at) |
| `finance_answer` | 7 · aynı | `veri_enc` | finans yanıt önbelleği |

Modül dosyaları (`packages/host/src/kisisel/` altında, aksi yazılmadıkça):
- hatırlatma (ilaç, askıda): `hatirlatma/plan.ts`, `durum.ts`, `depolar.ts` (RPC kaydı), `bildirim.ts`, `uyanis.ts`, `mobilPlan.ts`, `anahtar.ts`.
- takvim: `takvim/servis.ts`, `depo.ts`, `eventkit.ts`, `googleKaynak.ts`, `gorunum.ts`, `tipler.ts`, `rpc.ts`; Google OAuth `packages/host/src/google/` (`oauth.ts`, `pkce.ts`, `loopback.ts`, `api.ts`, `sirDeposu.ts`).
- notlar: `notlar/servis.ts`, `depo.ts`, `gorevKoprusu.ts`, `ata.ts` (çalışana ata önizleme/onay), `bildirim.ts`, `tipler.ts`, `index.ts`, `rpc.ts`.
- kfinans: `kfinans/servis.ts`, `rapor.ts`, `rpc.ts` · abonelik: `abonelik/depo.ts`, `rpc.ts` (vade birleşimi `packages/host/src/vade/birlestir.ts`).
- ilan (iş ilanı takibi; `ofis.yaml` `kisisel.ilan.etkin`, varsayılan kapalı): `packages/host/src/kisisel/ilan/` → `servis.ts` (`ilanServisiKur`: vade, Başlat, `sonuc.jsonl` içe alma, `ilan.guncellendi`), `rpc.ts` (`ilanMetotlariKaydet`, 5 metot yalnız `ui`), `kisisel/ilan/depo.ts` (`ilanDeposuKur`), `goc.ts` (kasa göçü 9; göç 10 `ilan_kaydi.kaynak` CHECK'ine `linkedin`, tablo `_009` adıyla taşınıp yeniden kurulur), `kisisel/ilan/tipler.ts`, `kisisel/ilan/ayar.ts` (`ilanAyariCoz`, varsayılanlar), `vade.ts` (`vadeDurumu`; ilk kullanımda vadesi gelmiş, "Sonra" +4 saat, aralık varsayılan 3 gün), `kisisel/ilan/talimat.ts` (`TALIMAT.md` + kısa ilk soru), `iceAl.ts` (`sonucAyristir`: ≤ 512 KiB, ≤ 300 satır, host puanlama, bozuk satır izolasyonu); saf yardımcılar `uyum.ts`, `uyariAyristir.ts`, `epostaTemizle.ts`. Akış: Başlat → `TALIMAT.md` yazılır → gömülü `claude` terminali (Chrome'lu kişisel oturum; kalkan ilan kipi: `terminal.md` §2) → Claude `tarama/<id>/sonuc.jsonl` yazar → 60 sn'lik tik içe alır, kabul edilen adresler `gorulenler.txt`'e eklenir. Disk: `~/Documents/Kisisel/is-arama/{profil/cv.pdf, tarama/<id>/, basvurular/, gorulenler.txt}`. `basvuruldu` Claude'un beyanıdır; kullanıcı `ilan.isaretle` ile düzeltir. Hata kodları `ilan_kapali`, `chrome_yok`, `chrome_mesgul`, `tarama_suruyor`. Önyüz: `ortak/IlanSeridi.tsx`, `sekmeler/Kisisel/Ilanlar.tsx`, `ilanGosterim.ts`; main `ilanHatirlatma.ts`.
- Yedek: `kisisel/yedek.ts` (`kasaYedegiKur`), disk: `kasaDiski.ts`; anahtar: `kisisel/anahtar.ts`; çıkış kapısı: `kisisel/kapi.ts` (`cikisKapisi`, `CikisEngellendi`).

## 2. ER diyagramı (kisisel.db)
Kesik çizgi = DB'de FK yok, uygulama bağı.
```mermaid
erDiagram
  reminder_plan ||--o{ reminder_fire : "plan_id"
  reminder_fire ||..o{ action_token : "fire_id (FK yok)"
  bill ||--o{ bill_occurrence : "bill_id"
  bill ||--o{ bill_link : "bill_id"
  google_baglanti ||--o| google_baglanti_hesap : "baglanti_id"
  google_baglanti |o--o{ calendar_source : "baglanti_id (yalniz google)"
  calendar_source ||--o{ calendar_event : "source_id"
  calendar_source ||--o{ calendar_task : "source_id"
  personal_item ||..o{ personal_item_bildirim : "sha256(id, vade) (FK yok)"
  kasa_dogrulama {
    integer id PK
    blob deger
  }
  reminder_plan {
    text id PK
    text slot
    blob schedule_enc
    blob saglik_enc
  }
  reminder_fire {
    text id PK
    text plan_id FK
    integer scheduled_for
    text status
    blob plan_saglik_enc
  }
  action_token {
    text token PK
    text fire_id
    text action
  }
  bill {
    text id PK
    text org_id
    text next_due
    blob veri_enc
  }
  bill_occurrence {
    text bill_id PK
    text due_date PK
    text status
  }
  bill_link {
    text bill_id PK
    text kaynak PK
    text kaynak_id PK
    text onay
  }
  google_baglanti {
    text id PK
    text durum
  }
  google_baglanti_hesap {
    text baglanti_id PK
    blob veri_enc
  }
  calendar_source {
    text id PK
    text kind
    text sinif
    text baglanti_id FK
    blob veri_enc
  }
  calendar_event {
    text source_id FK
    text ext_id
    integer start_at
    blob veri_enc
  }
  calendar_task {
    text source_id FK
    text ext_id
    blob veri_enc
  }
  personal_item {
    text id PK
    text kind
    text sinif
    text task_id
    blob veri_enc
  }
  personal_item_bildirim {
    text id PK
    integer vade_ani
  }
  ledger_entry {
    text id PK
    text entry_date
    blob veri_enc
  }
  share_grant {
    text id PK
    text preview_hash
    text alici
  }
  finance_answer {
    text id PK
    blob veri_enc
  }
```

## 3. RPC, sözleşme ve ekran eşlemesi (kısa; tam liste `rpc.md`)
| önek | host kaydı | zod şeması (`packages/contracts/src/`) | renderer (`apps/desktop/src/renderer/sekmeler/Kisisel/`) |
|---|---|---|---|
| `hatirlatma.*`, `kisisel.ozet` | `kisisel/hatirlatma/depolar.ts` | `hatirlatma.ts` | (askıda) |
| `takvim.*`, `google.baglan/kaldir` | `kisisel/takvim/rpc.ts` | `takvim.ts` | `Takvim.tsx`, `BugunTakvim.tsx`, `takvimGosterim.ts` |
| `not.*` | `kisisel/notlar/rpc.ts` | `not.ts` | `Notlar.tsx`, `NotAtaKarti.tsx`, `BugunYapilacaklar.tsx`, `notSirala.ts` |
| `kfinans.*` | `kisisel/kfinans/rpc.ts` | `kfinans.ts` | `KisiselFinans.tsx`, `FinansFormu.tsx`, `FinansRaporu.tsx`, `kfinansVeri.ts` |
| `abonelik.*` | `kisisel/abonelik/rpc.ts` | `abonelik.ts` | `KisiselAbonelikler.tsx`, `abonelikGider.ts` |
| `ilan.*` | `kisisel/ilan/rpc.ts` | `ilan.ts` | `Ilanlar.tsx`, `ilanGosterim.ts`, `ortak/IlanSeridi.tsx` |
Ana sekme: `sekmeler/Kisisel.tsx`. Cep "Bugün" verisi: `mobil/bugun.ts`.

## 4. ofis.yaml (surum: 4) üst düzey anahtarlar
Şema: `packages/contracts/src/ofisYaml.ts` (`OfisYamlSemasi`, `OFIS_YAML_SURUM = 4`); çapraz referans: `ofisYamlKurallar.ts` (`caprazReferansDenetle`; `AYRILMIS_KURUM_KIMLIKLERI` = `meanval`, `kisisel`). Dosya yolu: `yollar.ts` (`OFIS_YAML` env ya da `<ev>/<ad>/ofis.yaml`). Tümü strictObject (bilinmeyen anahtar hata). Örnekler: `packages/host/test/fixtures/config/gecerli-v4.yaml`.
| anahtar | şema sembolü (`ofisYaml.ts`) | anlamı |
|---|---|---|
| `surum` | `z.literal(OFIS_YAML_SURUM)` | zorunlu, 4 |
| `ofis` (zorunlu) | `OfisBilgiSemasi` | ofis adı, takma ad, saat dilimi, `sahip.ad` (sahne tabelası/patron hapı; `sahne.yerlesim` `sahip`, kayıt modunda gönderilmez), `projeKoku`, `kisiselKoku` (gömülü terminalin kişisel konu kökü; verilmezse host `~/Documents/Kisisel`; konu klasörleri 0700; bkz. `terminal.md`) |
| `sinirlar` | `SinirlarSemasi` | eşzamanlı koşu üst sınırı (genel/claude/codex/agy) |
| `kota` | `KotaSemasi` | Claude tasarruf/dur eşikleri, günlük USD tavanı, görev tavanı |
| `kalkan` | `KalkanSemasi` | kalkan varsayılanı, ek/çıkar komut, harici MCP listesi |
| `yasamDongusu` | `YasamDongusuSemasi` | salon/arşiv/çağır öneri eşikleri (gün) |
| `hesaplar` | `HesapSemasi` | sağlayıcı hesapları (id, saglayici, home) |
| `kurumlar` (zorunlu, kayıt) | `KurumSemasi` | kurum: ad, renk, amblem (paketli değilse `<ofis.yaml dizini>/amblemler/<anahtar>.png`, `sahne.amblem`), arsiv, prestijli, github, `projeTohumlari` (eşleme kartında bu kuruma önerilen proje kimlikleri; aynı proje iki kurumda hata, `H/kurum/esleme.ts` `oner`) |
| `odalar` | `OdaSemasi` | ofis odaları (standart / ortak-proje) |
| `projeler` (kayıt) | `ProjeSemasi` | proje: kurum, yol, durum, sorumlu, canlı(coolify), `calistir` profilleri (`CalistirProfilSemasi`) |
| `calisanlar` | `CalisanSemasi` | ajan çalışanlar: rol, sağlayıcı, model, hesap, erişim; `mcpProfili`: `blender` ya da `finans` (yalnız `saglayici: claude`; koşuya `ofis-finans` SDK MCP, `H/finansCalisani/`) |
| `ortamlar` | `OrtamlarSemasi` | `coolify[]` panelleri (id, kurum, url, `sir` = Keychain adı) |
| `rutinler` | `RutinSemasi` | zamanlı rutin (gün/hafta/ay, saat, çalışan, telafi, proje, istem) |
| `crm` | `CrmSemasi` | CRM kaynağı (taşıyıcı, url, `sir`, yazma varsayılanı) |
| `finans` | inline | `yenilemeDk` finans yenileme aralığı |
| `fiyat` | inline | `kalibrasyonOnDolgu` (`KalibrasyonTaslagiSemasi`, `C/fiyat.ts`): Kalibrasyon formunun ön dolgusu, `fiyat.kalibrasyonAl` `onDolgu` |
| `vade` | inline | `pencereGun` vade uyarı pencereleri |
| `github` | `GithubSemasi` | hesap, kapsam, senkron saati, `klonKoku` |
| `yetenekler` | inline | yetenek yoklama saati, otomatik üretim testi |
| `simdi` | inline | "şimdi" paneli yoklama süreleri |
| `gm` | inline | `planOnayi` |
| `codex` | inline | `blenderMcp` komut/argümanlar (3B üretici) |
| `telegram` | `TelegramSemasi` | askıda; `sir`/`sohbetSir` Keychain adları, olaylar, günlük özet |
| `kisisel` | `KisiselSemasi` | `ilac` (askıda), `takvim`, `finans`, `notlar`, `ilan` (`IlanAyariSemasi`, `C/ilan.ts`: `etkin`, `hesap`, `konu`, `aralikGun`, `kaynaklar`, `sirketler`, `arama`, `olcutler`, `esikPuan`, `enCokBasvuru`); ilac/takvim/finans/notlar/ilan'dan biri açıksa kasa açılır |
| `abonelik` | inline | `etkin`: kasayı kişisel modülsüz de açar |
| `mobil` | `MobilYamlSemasi` (`packages/contracts/src/mobil.ts`) | Meanval Cep röle köprüsü ayarı |

Yükleme/yazma akışı (`packages/host/src/`): `config/yukleyici.ts` (onaylı anlık görüntü, sıcak yükleme), `config/cozumleyici.ts` (`ofisYamlCozumle`), `config/yazici.ts` (yorum korumalı atomik yazım), `config/onayBandi.ts` + `config/onayliDepo.ts` (`onayli-yapilandirma.json`), `config/etkinDeger.ts`, izleyici/RPC `baslat/yapilandirma.ts`, onay anahtarı `config/onayAnahtari.ts`. `baslat/kasa.ts` ve `baslat/kisisel.ts` YAML'daki `kisisel.*`/`abonelik` bayraklarını okur.

| konu | davranış | dosya (`packages/host/src/config/`) |
|---|---|---|
| serbest fark | `farkSiniflandir` değişikliği `serbest` ya da `onayGerekli` ayırır; onay gerektirmeyen (ve onaylı depo hatası olmayan) yükleme `kabulEdilenYukleme` ile doğrudan uygulanır, serbest değişiklikler sonuçta `serbestDegisiklikler` döner | `yukleyici.ts` `icerigiUygula`, `onayBandi.ts` `farkSiniflandir` |
| riskli alan maskesi | onay gerektiren geçiş onaylanana dek etkin görünüme girmez: `onayliIleMaskele` onaylı değeri korur (ilk kurulumda `ilkKurulumMaskele`); yazımda `maskeliBelgeHazirla` YAML belgesini hedef değere yorum/takma ad korunarak indirger; kart, onayın uygulayacağı kartta olmayan her geçişi de ekler (`kartFarki`); tek satırlık akış blokları kaynak biçiminde kalır (`akisBloklariniKoru`) | `yukleyici.ts`, `etkinDeger.ts` (`onayliIleMaskele`, `ilkKurulumMaskele`), `belgeMaskesi.ts`, `kartKapsami.ts`, `akisKorumasi.ts` (yazıcı `yazici.ts`) |
| reddedilen özet | `bekleyenOnayiReddet` reddedilen içerik özetini `onayli-yapilandirma.json` içine `reddedilenOzet` yazar; aynı özet diskte kalırsa `reddedildi_diskte_degisiklik` döner ve bant `reddedildi` kalır, yeni karta çıkmaz; `reddiGeriAl` retsiz yeniden yazar, başka içerik gelince `reddiTemizle` | `yukleyici.ts` (`REDDEDILMIS_BANT_MESAJI`), `onayliDepo.ts` |

## Veri dizini
Kaynak: `packages/host/src/yollar.ts` `yollariBelirle` / `OfisYollari`. `<veri>` = `--veri-dizini` > `OFIS_VERI_DIZINI` > `~/Library/Application Support/MeanvalOfis` (geliştirmede `MeanvalOfis-gelistirme`); `<ofis-koku>` = `ofis.yaml` dizini (`OFIS_YAML` ya da `<ev>/<ad>/ofis.yaml`). Yollar `packages/host/src/` altında yazan dosyayla birlikte verilir. `dizinleriOlustur`: `veri`, `soketDizini`, `loglar` 0700.

| Yol | Ne | Yazan dosya |
|---|---|---|
| `<ofis-koku>/ofis.yaml` | niyet yapılandırması (`ofisYaml`) | `config/yazici.ts` (host iç yazımı), kullanıcı elle |
| `<ofis-koku>/calisanlar/<id>/CLAUDE.md` | çalışan iş tanımı kartı; koşu talimatına eklenir, kalkan yazmayı engeller | okuma `orkestrasyon/isTanimi.ts`, `cozum.ts`; yazma yasağı `kalkan/kancalar.ts`, `kalkan/yollar.ts` |
| `<ofis-koku>/kurumlar/<id>/BILGI.md` | kurum sesi/hedef kitle kartı (isteğe bağlı) | okuma `orkestrasyon/kurumBilgisi.ts` |
| `<veri>/ofis.db` (`ofisDb`) | işletim DB'si (WAL) | `db.ts` `dbAc`, `migrations/` |
| `<veri>/kisisel.db` (`kisiselDb`) | şifreli kasa | `kisisel/kasa.ts`; günlük yedek `kisisel/yedek.ts` `kasaYedegiKur` |
| `<veri>/onayli-yapilandirma.json` | onaylı yapılandırma anlık görüntüsü (özet + içerik + reddedilen özet) | `config/onayliDepo.ts` `ONAYLI_YAPILANDIRMA_DOSYASI` |
| `<veri>/host.sock` (`hostSock`) | 0600 Unix soketi; yol 104 bayt sınırını aşarsa `<tmp>/meanval-ofis-<uid>/<özet>.sock` (`soketDizini`) | `ipc/sunucu.ts`; yol `yollar.ts` |
| `<veri>/host.kilit` (`hostLock`) | işletim sistemi kilidi (SQLite EXCLUSIVE); eski `host.lock` değil | `tekOrnek.ts` |
| `<veri>/host.pid` (`hostPid`) | host süreç kimliği | `main.ts` (`pidYolu`) |
| `<veri>/host.token` (`hostToken`) | IPC oturum token'ı; istemci okur | host (`main.ts`), okuma `apps/desktop/src/main/index.ts` `tokenYolu` |
| `<veri>/runtime.json` (`runtime`) | sistem Node ve codex/agy mutlak yolları (`binler`) | yazma `apps/desktop/src/main/runtime.ts`; okuma `baslat/adaptorler.ts` `runtimeOku` |
| `<veri>/loglar/` (`loglar`) | host log dizini | `apps/desktop/src/main/hostBaslatici.ts` (`logDizini`) |
| `<veri>/git-kanca/<runId>/` (`gitKanca`) | koşu başına git kanca dizini | `git/kanca.ts` `GIT_KANCA_DIZIN_ADI`; temizlik `orkestrasyon/kancaTemizligi.ts` |
| `<veri>/kosular/<runId>/pid.json` | süreç kaydı (pid, pgid, başlangıç, host pid) | `orkestrasyon/surecKaydi.ts` `pidKaydiYaz` (çağrı `orkestrasyon/kosu.ts`) |
| `<veri>/kosular/<runId>/profil.json` | koşuya sabitlenen profil | `orkestrasyon/profil.ts` `profilYaz` |
| `<veri>/kosular/<runId>/raw.jsonl` | redaksiyonlu ham çıktı, 0600 | `adapters/ortak/hamKayit.ts` |
| `<veri>/kosular/<runId>/kart-yedek/` | kalkansız taşıyıcı (codex, agy) koşusu öncesi kart yedeği; bitişte karşılaştırılır | `orkestrasyon/kartButunlugu.ts` `KART_YEDEK_DIZINI` |
| `<veri>/kosular/<runId>/otomatik-devam`, `resume.command` | otomatik devam işareti; elle devam komutu | `orkestrasyon/devam.ts` |
| `<veri>/ciktilar/<gorevId>/rapor.md`, `assets/` | görev raporu ve toplanan çıktı dosyaları | `orkestrasyon/rapor.ts` `RAPOR_DOSYASI`; `artifacts/toplayici.ts`; `ciktilar/intake` `baslat/intake.ts` |
| `<veri>/hesaplar/<saglayici>/<id>/` | hesap başına sağlayıcı ev dizini (Claude için ayar symlink'leri) | `hesaplar/dizin.ts` `hesapDizini` |
| `<veri>/ekler/gelen/` | yükleme parçaları (yalnız host görür; bağsız olan 24 saatte süpürülür) | `ekler/servis.ts`, `ekler/yukleme.ts` |
| `<veri>-ekler/gorev/<gorevId>/` | görev ekleri (30 Kas): veri dizininin kardeşi, 0700 dizin, 0600 dosya, `gelen`'den sabit bağ (ayrı birimde EXDEV → kopya); her bağlamada kök, `gorev` ve görev dizini bağsız onarılır. Claude SDK `additionalDirectories` ve agy `--add-dir` yalnız koşunun kendi görev dizinini alır (kök ya da `gorev` asla), codex görseli `-i` ile ilk koşuda ve görselli yanıtın resume'unda alır (mesajsız/otomatik devam ilk görselleri yeniden göndermez: `motor.ts` `devamKosusu` → `yanitProfili`; oturumsuz devam onları korur). Gömülü terminal kalkanı bu dizini veri dizini gibi reddeder (bkz. `terminal.md`). Açılışta eski `<veri>/ekler/<gorevId>` buraya taşınır (idempotent, bağ atlanır); `profilOku` eski profil yolunu çevirir, zinciri bozuk ya da dosyasız girdiyi düşürür. Süpürme kök ya da `gorev` bağsa çalışmaz; bitti/iptal görevin dizini son etkinlikten 30 gün sonra silinir (DB satırı kalır) | `yollar.ts` `gorevEkDizini`; `ekler/gorevDizini.ts`; `ekler/servis.ts`; `orkestrasyon/profil.ts` `profilOku` |
| `<veri>-ekler/<termId>/` | gömülü terminalin görsel ekleri; veri dizininin kardeşi (kalkan dışı), `ekler/gelen`'den sabit bağ; çıkışta ve açılış temizliğinde silinir | `yollar.ts` `terminalEkDizini`; `terminal/ayar.ts`; `baslat/terminal.ts` `kesilenDizinleriTemizle` |
| `<veri>/calistir/<projeId>/<profilId>/` | proje çalıştırma logları | `calistir/log.ts` |
| `<veri>/worktree/<runId>/` | koşu worktree'si | `baslat/worktree.ts` |
| `<veri>/gm-bos/`, `<veri>/intake-bos/` | GM ve iş kabul için boş çalışma dizini | `baslat/orkestrasyon.ts`, `baslat/intake.ts` |
| `<veri>/telegram-gelen.lock` | Telegram gelen kutusu kilidi (askıda) | `telegram/kilit.ts` `KILIT_DOSYASI` |

Doğrulanmadı: `host.token` dosyasını yazan satır (yalnız `yollar.hostToken` kullanıcıları arandı; yazma `kilit.soketAc` altında, `main.ts` içinde); `host.sock`'u yaratan satır; `hesaplar/` altı Codex/agy içeriği.

## 5. Keychain servis adları (hesap adı hep `ofis`)
Geliştirmede `ofis.` -> `ofis.dev.` ön eki (`baslat/keychain.ts` `keychainServisAdi`). Okuyucu desen: `^ofis\.[A-Za-z0-9._-]{1,120}$`. Yazma izin listesi: `baglanti/sirYazici.ts` `sirAdiIzinliMi` (yalnız `ofis.telegram.*`, `ofis.coolify.<panel>[.yazma]`, `ofis.google.istemci`, `ofis.mobil.mac.*`). Sağlayıcı OAuth öğelerine erişim yok.
| servis adı | kim kullanır (dosya) | ne için |
|---|---|---|
| `ofis.kasa` | `kisisel/anahtar.ts` (`KeychainAnahtarSaglayici`) | kisisel.db AES-256 anahtarı (base64url 32 bayt) |
| `ofis.yapilandirma-onay` | `config/onayAnahtari.ts` | yapılandırma onay anahtarı |
| `ofis.telegram.bot`, `ofis.telegram.sohbet` (yazıcı varsayılanı; yaml `telegram.sir`/`sohbetSir` ezer; okuyucular yalnız yaml adını kullanır) | `baglanti/sirYazici.ts` (yazma), `baslat/kisisel.ts` `telegramHedefKaynagi`, `outbox/telegram.ts` (okuma) | Telegram bot jetonu / sohbet (askıda) |
| `ofis.telegram.pin` | `baglanti/sirYazici.ts` (yazma), `baslat/tamYetki.ts`, `mobil/index.ts` (okuma) | PIN özeti; Cep onayı da kullanır (`mobil/onaylar.ts`) |
| `ofis.coolify.<panelId>` (+ `.yazma`) | `ortamlar/coolify/paneller.ts` (okuma), `ortamlar/coolify/yazma.ts` (yazma token'ı okuma), `baglanti/sirYazici.ts` (yazma) | Coolify API token (okuma / yazma ayrı) |
| `ofis.google.istemci` | `google/sirDeposu.ts`, `baglanti/sirYazici.ts` | Google OAuth istemci bilgisi |
| `ofis.google.takvim.<baglantiId>` | `google/sirDeposu.ts` | Google takvim yenileme jetonu |
| `ofis.mobil.mac.x25519`, `ofis.mobil.mac.ed25519` | `mobil/anahtarlar.ts` (`MAC_X_SIRRI`, `MAC_ED_SIRRI`, `macAnahtarDeposuKur`) | Cep eşleşme anahtarları (PKCS8 b64url) |
| `ofis.showcase.okuma`, `ofis.showcase.yazma` | `showcase/anahtar.ts` (okuma), `tools/showcase-token.mjs` (repo kökü; yazma) | Showcase CRM okuma/yazma anahtarı |
| `ofis.showcase.defter` | `showcase/anahtar.ts` (okuma), `tools/showcase-token.mjs` (repo kökü; yazma) | Showcase `ledger:read` tam kesit anahtarı (müşteri yansıması; yoksa arka plan kurulmaz) |
| `ofis.showcase.defterYazma` | `showcase/anahtar.ts` (okuma; `showcase/defterYazma.ts`) | Showcase `ledger:write` anahtarı (yalnız onaylı Onay kutusu kartı; yoksa `crm_anahtar_yok`, ağ yok) |
Test servisi deseni: `ofis.dev.test.*` (yalnız `kisisel/anahtar.ts` `testServisi`; test `packages/host/test/kisisel/anahtar.test.ts`).
