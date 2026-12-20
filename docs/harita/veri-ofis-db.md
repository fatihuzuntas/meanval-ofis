# Veri haritası: ofis.db şeması (ve kisisel.db kasası)
Son doğrulama: 27 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller.

## 0. Temel

| Yol | Ne yapar | Ne zaman bakılır |
|---|---|---|
| `packages/host/src/db.ts` | `dbAc` (node:sqlite `DatabaseSync` sarmalı; WAL, foreign_keys=ON, busy_timeout), `Db` arayüzü (`exec/run/get/all/tx/backup`; iç içe tx = SAVEPOINT), `dbDosyasiHazirla` | DB açma, tx, yedek davranışı |
| `packages/host/src/migrations/index.ts` | `MIGRATIONLAR` listesi + `migrationUygula` (`PRAGMA user_version`, her göç kendi tx'inde, sıra boşluksuz, senkron) | göç sırası, sürüm denetimi |
| `packages/host/src/orkestrasyon/goc.ts` | göç 007 (`run` sütunu + 2 indeks); `migrations/` dışında yaşar | `run` şeması |
| `packages/host/src/yollar.ts` | `ofisDb` = `<veri>/ofis.db`, `kisiselDb` = `<veri>/kisisel.db` | dosya yolları |
| `packages/contracts/src/gorev.ts`, `calistir.ts` | durum enum'ları: `GOREV_DURUMLARI` (task), `KOSU_KAYIT_DURUMLARI` (run), `PROC_DURUMLARI` (proc); CHECK ile aynı tutulmalı | durum ekleme |

- Güncel şema sürümü: 26 (`user_version`). Eski host, yeni şemayı açmaz.
- İki yerde göç dışı tembel DDL var (aşağıda §3).
- Host'ta iki DB: `ofis.db` (düz, §1-2) ve `kisisel.db` (şifreli kasa, kendi göç listesi, §5; ayrıntı `docs/harita/veri-kisisel.md`).
- Ayrıca bulut rölesi (`packages/role`, Meanval Cep) kendi DB'leri: `role.db` (`packages/role/src/db.ts`, göçsüz `SEMA`: `ayar`, `cihaz`, `esleme`, `zarf`, `gorulen_zarf`, `suresi_dolan`, `push_plan`, `http_imza`) ve `soru.db` (`packages/role/src/soru/butce.ts`: `soru_gun`, `soru_saat`). ofis.db ile ortak tablo yok.
## 1. ofis.db tablo listesi

| Tablo | Göç | Sahibi modül (ana depo dosyası) |
|---|---|---|
| `task` | 001 (`sensitivity` 001'de; 008 yalnız eski şemaya ekler; tembel `not_atama_talep_id`) | `packages/host/src/orkestrasyon/depo.ts` |
| `step` | 001 | `packages/host/src/orkestrasyon/depo.ts` |
| `run` | 001 (+007 `capability_profile_json`, +011 `auto_resume`) | `packages/host/src/orkestrasyon/depo.ts` |
| `event` | 001 | `packages/host/src/olayYazici.ts` |
| `approval` | 001 | `packages/host/src/kalkan/servis.ts`, `packages/host/src/intake/kaydet.ts` |
| `proposal` | 001 | `packages/host/src/kalkan/oneri.ts` |
| `account_state` | 001 | `packages/host/src/orkestrasyon/kota.ts` (yazar; `windows_json` ayrılmış anahtarları `$kredi`, `$modeller` — son yoklamanın model listesi, göçsüz), `simdi/depo.ts` (okur) |
| `routine_fire` | 001 | `packages/host/src/rutinler/depo.ts` |
| `env_snapshot` | 001 | genel `(kind,target)` anahtar-değer deposu, tek sahibi yok; kind → dosya listesi tablonun altında |
| `project_transition` | 001 | `packages/host/src/yasam/servis.ts` (yazar), `yasam/depo.ts` (okur) |
| `lifecycle_hint` | 001 | `packages/host/src/yasam/servis.ts` (yazar), `yasam/depo.ts` (okur) |
| `proc` | 001 (+009 `compose_target`) | `packages/host/src/calistir/yonetici.ts` |
| `kayit_modu` | 002 | `packages/host/src/cikis/modDeposu.ts` |
| `intake_session` | 003 | `packages/host/src/intake/oturum.ts` (+ `kaydet.ts`, `taslaklar.ts`) |
| `notification_outbox` | 004 (+tembel `vade_teslim_grubu`) | `packages/host/src/outbox/depo.ts` |
| `repo_inventory` | 005 | `packages/host/src/github/depo.ts` |
| `contribution` | 005 | `packages/host/src/github/depo.ts` |
| `inventory_sync` | 005 | `packages/host/src/github/depo.ts` |
| `capability_probe` | 006 | `packages/host/src/yetenek/depo.ts` |
| `artifact` | 006 | `packages/host/src/artifacts/depo.ts` |
| `notification_policy_gecis` | 010 | `packages/host/src/outbox/politika.ts` |
| `mobil_cihaz`, `mobil_sira`, `mobil_giden`, `mobil_gorulen`, `mobil_gelen`, `mobil_is`, `mobil_ertele` | 012 (+013: `mobil_gelen.zarf_json`, `.yetkili`) | `packages/host/src/mobil/depo.ts` (`mobil_is` ayrıca `mobil/isler.ts`) |
| `project_milestone` | 014 | `packages/host/src/defter/depo.ts` |
| `task_attachment` | 015 | `packages/host/src/ekler/depo.ts` |
| `kesif_alan`, `kesif_gozlemi` | 016 | `packages/host/src/kesif/depo.ts` (elle izleme listesi; yalnız eklenen RDAP/DNS gözlemi) |
| `yansima_durumu`, `musteri_yansima`, `hizmet_yansima`, `odeme_yansima`, `teklif_yansima` | 017 | `packages/host/src/musteri/depo.ts` (Showcase tam kesitinin yerel kopyası; `yansima_durumu` tek satır: nesil, hedef, içerik özeti, son hata, bekleme; aynı hedefte satır silinmez, kaynakta kaybolan `silindi_at` alır; hedef (CRM adresi) değişince eski hedefin satırları silinir; enum CHECK'i ve FK yok; 018: `musteri_yansima.revizyon`, `hizmet_yansima.revizyon/tanimlayici/bitis_kaynagi/bitis_dogrulama_at`, kesit v1'de NULL; 020: `yansima_durumu.kesit_surumu` = son kesitin `schema_version`, netleştirme yazımı v2 veya v3; 021: `musteri_yansima.ucret_erteleme_bitis/ucret_erteleme_gerekce`, `hizmet_yansima.kok_tarih/dahil_bitis`, `odeme_yansima.tur/donem_baslangic/donem_bitis/revizyon/bolunen_id/tahsilat_ref`; v1 ve v2'de yeni alanlar NULL; `odeme_yansima_donem` indeksi hizmet, tür ve dönem bitişini kapsar; 022: `odeme_yansima.fatura_id/fatura_muaf_gerekce/fatura_muaf_at` (kesit v4; eskide NULL), `odeme_yansima_fatura` indeksi; 023: `teklif_yansima.tur/ust_teklif_id/fiyat_ref/revizyon` ve `odeme_yansima.teklif_id` (kesit v5; eskide NULL), `odeme_yansima_teklif` ve `teklif_yansima_ref` indeksleri; 025: `odeme_yansima.tahsil_kurus/tahsil_para/kur_e4/kur_gunu/kur_kaynagi` (kesit v6 TL tahsilatı: alınan tutar, `TRY`, 10^4 ölçekli kur, bülten günü, `tcmb_satis/elle`; eskide NULL); `kesit_surumu` 1–6) |
| `musteri_bagi` | 018 | `packages/host/src/musteri/bagDepo.ts` (yalnız yerel müşteri ↔ proje/repo/coolify_uygulama/klasor/fqdn/panel bağı; durum oneri/onayli/red; UNIQUE(musteri_id,tur,deger)) |
| `musteri_oneri` | 018 | `packages/host/src/oneri/depo.ts` (Onay kutusu kartları; `dedupe_key` UNIQUE; `approval_id` → `approval`; `bekleyen_makbuz` belirsiz Showcase yazımı; `tur` için CHECK yok: Dalga 5 `ek_is_fiyati` (`ekis:<ref>`), `katalog_guncelleme` (`katalog:<etkinSurum>:<YYYY-AA>`), `teklif_taksidi` (`taksit:<teklifId>`) — `packages/host/src/ekis/servis.ts`, `ekis/kartlar.ts`) |
| `netlestirme_adayi` | 019 | `packages/host/src/netlestirme/depo.ts` (Netleştirme adayları: repo/fqdn/coolify/klasor, küme, kalıcı kanıt özeti, öncelik puanı; elenen kanıt değişmeden geri gelmez, yazılan hiç dönmez) |
| `netlestirme_karti` | 019 | `packages/host/src/netlestirme/depo.ts` (Netleştirme küme kartı: taslak JSON, iyimser revizyon, `approval_id` → `approval`, `mutation_key` UNIQUE, `bekleyen_makbuz`) |

`env_snapshot` kind'ları (hepsi `packages/host/src/` altında): `calistir` `calistir/servis.ts` · `coolify` `ortamlar/coolify/paneller.ts` · `coolify_envanter` `ortamlar/coolify/envanter.ts` (panel kimliği+kurum+URL+sır özeti `kaynakOzeti`; uyuşmazsa okunmaz) · `kesif_taban` `kesif/depo.ts` (alan başına son karşılaştırılan gözlem kimliği; fark kartı tabanı) · `coolify_saglik` `ortamlar/coolify/saglik.ts` · `coolify_yazma` `ortamlar/coolify/yazma.ts` · `finance` `finans/depo.ts` · `git-ilk` `defter/depo.ts` · `yasam_gecis` `yasam/depo.ts` · `rutin_ilk` `rutinler/depo.ts` · `proposal_push_onay` `kalkan/oneri.ts` · `codex_mcp_profili` `baslat/blenderProfili.ts` · `m5_bildirim` `simdi/bildirim.ts`, `baslat/m5.ts` · `gorev_kokeni` `orkestrasyon/servis.ts` (yazar; UI `gorev.olustur` kökeni), `baslat/finansCalisani.ts` (okur) · `finans_zincir` `finansCalisani/zincir.ts` (`proje_tahsilati` işlem kaydı: teklif, site kararı, taksit anahtarı → ödeme) · `mobil-nobet` `mobil/depo.ts` · `telegram_retry_after` `outbox/depo.ts` · `telegram_pin` `telegram/oturum.ts`, `pinKilitBildirimi.ts` · `telegram_gorev_bildirim` `telegram/gorevBildirimleri.ts` · `hatirlatma_*`, `telegram_hatirlatma_imlec` `kisisel/hatirlatma/depolar.ts`.
Okuyucu toplayıcılar (yazmaz): `defter/otomatik.ts` (proje defteri otomatik satırları), `ozet/*.ts`, `simdi/depo.ts`.
Not: `project_id`/`org_id` kolonları bir tabloya değil, `ofis.yaml`'daki niyet kimliklerine işaret eder (örtük, FK yok). Kimlik kaynağı: `packages/host/src/config/`.
| `bakim_donem_karari` | 021 | Hizmet ve dönem bitişi başına yerel, onaylı kuruş tutarı, para birimi ve fiyat kaynağı (024: tablo yeniden kurulur, satırlar korunur, kaynak CHECK'ine `tarife` eklenir) |
| `bekci_durumu` | 021 | Son başarılı tarama günü, anı ve Showcase yansıma nesli |
| `fatura_yansima` | 022 | `packages/host/src/musteri/depo.ts` (kesit v4 faturaları: tür, durum `taslak/kesildi/iptal`, elle girilen belge no, tarih, ETTN, KDV, kuruş toplam; diğer yansıma tablolarıyla aynı nesil ve `silindi_at` kuralı; belge no ve ETTN loga ve olaya girmez) |
| `fatura_durumu` | 022 | `packages/host/src/fatura/depo.ts` (tek satır: kart başlangıç günü (ilk taramada yazılır, göçte değil), son tarama günü ve nesli) |
| `fatura_elle_kart` | 022 | `packages/host/src/fatura/depo.ts` (kuyruktan elle açılan fatura kartlarının alacak kimliği; belgeye bağlanınca silinir) |
| `fiyat_kalibrasyon` | 023 | `packages/host/src/fiyat/depo.ts` (tek satır: Kullanıcının kalibrasyon taslağı JSON; kısmi olabilir, varsayılan yok) |
| `fiyat_katalogu` | 023 | `packages/host/src/fiyat/depo.ts` (sürümlü ek iş kataloğu; durum `oneri/etkin/emekli/reddedildi`, tek `etkin` ve tek `oneri` kısmi tekil indeksi; içerik yazıldıktan sonra değişmez, yalnız `plan` onayıyla etkinleşir; göç satır eklemez) |
| `fiyat_karari` | 023 | `packages/host/src/fiyat/depo.ts` (ek iş fiyat kararı: rastgele `ref` = Showcase `pricing_ref`, girdi özeti, motor sonucu, önerilen/onaylanan kuruş, düzeltme etiketi, teklif bağı ve müşteri sonucu; emsal kaynağı; kart onayı/reddi ve makbuz geçişleri `packages/host/src/ekis/yazim.ts`; 024: `faturali` 0/1, onayda Onay kutusu girdisinden yazılır, ödemesi fatura kuyruğuna düşer) |
| `fiyat_kalibrasyon_durumu` | 023 | `packages/host/src/fiyat/servis.ts` (tek satır: aylık kalibrasyon taramasının son ayı ve anı) |
| `musteri_yerel` | 024 | `packages/host/src/musteri/yerelDepo.ts` (müşteri başına elle backend işareti `var/yok`; satır yok = onaylı `panel` bağı varsa `var`, yoksa bilinmiyor; Showcase'e yazılmaz) |
| `hizmet_yerel` | 024 | `packages/host/src/musteri/yerelDepo.ts` (hizmet başına ödeyecek etiketi, ör. üçüncü kişi; kişi adı, loga/olaya girmez; doluysa bakım/vade adımında `musteri_oder`) |
| `odeme_yerel` | 024 | `packages/host/src/fatura/depo.ts` (alacak başına yerel "fatura gerekli" işareti 0/1; satır yok = varsayılan, faturalı ek iş kararından gelen ödeme gerekli sayılır) |
| `fatura_ayari` | 024 | `packages/host/src/fatura/depo.ts` (tek satır: fatura varsayılanı `gerekmez/gerekli`; satır yok = `gerekmez`, şirket açılana dek) |
| `site_fiyat_karari` | 024 | `packages/host/src/fiyat/siteDepo.ts` (yeni site bedeli kararı: rastgele `sk-` ref, backend, katalog sürümü, motor sonucu, önerilen/onaylanan kuruş, faturalı işareti, durum `oneri/onaylandi/reddedildi`; yalnız yerel, ek iş emsaline girmez; kart geçişleri `packages/host/src/ekis/yazim.ts`; 025: tablo yeniden kurulur, satırlar korunur, durum CHECK'ine `teklif_yazildi`, `teklif_id` (Showcase ana teklifi, `pricing_ref` = `ref`), `musteri_sonucu` `kabul/red`, `sonuc_at`; `site_fiyat_karari_teklif` indeksi) |
| `doviz_kuru` | 025 | Döviz kuru önbelleği: para `USD/EUR`, gün, kaynak `tcmb` (Döviz Satış bülteni) ya da `elle` (ödeme gününe girilen kur), 10^4 ölçekli kur, çekim anı; PK `(para, gun, kaynak)`: elle satır TCMB satırını ezmez, yalnız kendi günü için kazanır (sonraki günler TCMB); `cekildi_at` elle satırda onay anıdır |
| `kur_durumu` | 025 | Tek satır: son başarılı TCMB günü, deneme günü ve o günkü deneme adedi (günde en çok iki deneme) |
| `terminal_oturumu` | 026 | `packages/host/src/terminal/depo.ts` (gömülü Claude terminali oturum kaydı: `term_id` PK, `session_id` UNIQUE, hedef tur `proje/kisisel` + opak `hedef_id`, hesap, hassasiyet `is/ozel`, durum `canli/bitti/kesildi`, başlangıç/son etkinlik/bitiş, çıkış kodu; prompt, başlık, terminal baytı ve SDK özeti için sütun YOK; açılışta `canli` satırlar `kesildi` olur; bkz. `terminal.md`) |


## 2. ER diyagramları (ofis.db; yalnız PK/FK ve durum/zaman kolonları, gövdesiz tablolar yalnız ilişki için)
### 2a. Görev / koşu / onay / bildirim
```mermaid
erDiagram
  task ||--o{ step : "FK task_id"
  step ||--o{ run : "FK step_id"
  run ||--o{ artifact : "FK run_id"
  artifact |o--o{ artifact : "FK parent_artifact_id nullable"
  task |o--o{ task_attachment : "FK task_id nullable CASCADE, görev başına 0-6"
  task |o--o{ intake_session : "FK task_id nullable, UNIQUE yok"
  approval |o--o{ intake_session : "FK approval_id nullable, UNIQUE yok"
  task |o--o{ approval : "örtük task_id nullable"
  run |o--o{ approval : "örtük run_id nullable"
  task ||--o{ proposal : "örtük task_id"
  run ||--o{ proposal : "örtük run_id"
  run |o--o{ event : "örtük run_id nullable"
  event |o--o{ notification_outbox : "FK source_event_id nullable"
  task |o--o{ routine_fire : "örtük task_id nullable"
  task ||--o| mobil_is : "örtük gorev_id"
  task |o--o{ mobil_gelen : "örtük gorev_id nullable"
  task {
    text id PK
    text status "planlaniyor..iptal"
    text sensitivity "is|ozel|finans"
  }
  step {
    text id PK
    text task_id FK
    int idx "UNIQUE(task_id,idx)"
    text project_id "örtük yaml"
  }
  run {
    text id PK
    text step_id FK
    text status "kuyrukta..external"
  }
  event {
    int id PK "lastEventId"
    text run_id
  }
  approval {
    text id PK
    text status "bekliyor|izin|ret|expired"
  }
  proposal {
    text id PK
    text status "acik|yurutuldu|reddedildi|hata"
  }
  artifact {
    text id PK
    text run_id FK
    text parent_artifact_id FK
  }
  notification_outbox {
    text id PK
    int source_event_id FK
    text status "bekliyor|gonderildi|teslim_edilemedi|iptal"
  }
  intake_session {
    text id PK
    text task_id FK
    text approval_id FK
  }
  routine_fire {
    text routine_id PK
    int scheduled_for PK
  }
  mobil_is {
    text gorev_id PK
    text islem_id "örtük mobil_gelen"
  }
```
Kardinalite notu (kodla teyit: `packages/host/src/migrations/001_cekirdek.ts`, `003_m1a_intake.ts`, `004`, `006`, `012`, `015`): `intake_session.task_id` ve `approval_id` nullable FK'dir, ikisinde de UNIQUE yoktur; bir task ya da approval birden çok oturuma bağlanabilir, oturum bağsız olabilir (`|o--o{`: sol uç sıfır ya da bir, sağ uç sıfır ya da çok). Aynı sebeple `|o` (bağsız olabilir): `artifact.parent_artifact_id`, `task_attachment.task_id`, `approval.task_id/run_id`, `event.run_id`, `notification_outbox.source_event_id`, `routine_fire.task_id`, `mobil_gelen.gorev_id`. `||` kalanlar NOT NULL: `step.task_id`, `run.step_id`, `artifact.run_id`, `proposal.task_id/run_id`, `contribution.repo_id`.
### 2b. Proje yaşam döngüsü, süreç, envanter, mobil, müşteri yansıması
```mermaid
erDiagram
  repo_inventory ||--o{ contribution : "FK repo_id"
  mobil_cihaz ||--o{ mobil_gelen : "örtük cihaz_id"
  mobil_gelen |o--o| mobil_is : "örtük islem_id, gelen kaydı 30 gün sonra silinir"
  mobil_cihaz ||--o{ mobil_ertele : "örtük cihaz_id, fire_id kisisel reminder_fire"
  proje_yaml |o--o{ project_transition : "örtük project_id, tarihsel kimlik, YAML'dan çıkınca geçmiş kalır"
  proje_yaml ||--o{ lifecycle_hint : "örtük project_id"
  proje_yaml ||--o{ project_milestone : "örtük project_id"
  proje_yaml ||--o{ proc : "örtük project_id"
  proje_yaml {
    text id "ofis.yaml, tablo DEĞİL"
  }
  project_milestone {
    text id PK
  }
  proc {
    text id PK
    text status "basliyor..sahipsiz"
  }
  repo_inventory {
    text id PK
    text clone_state "remote|cloning|local|error"
  }
  contribution {
    text id PK
    text repo_id FK
  }
  mobil_cihaz {
    text id PK
    text durum "etkin|iptal"
  }
  mobil_gelen {
    text islem_id PK
    text durum "isleniyor|tamam|ret|belirsiz"
  }
  musteri_yansima ||--o{ hizmet_yansima : "örtük musteri_id, FK yok"
  musteri_yansima ||--o{ odeme_yansima : "örtük musteri_id, FK yok"
  musteri_yansima ||--o{ teklif_yansima : "örtük musteri_id, FK yok"
  hizmet_yansima |o--o{ odeme_yansima : "örtük hizmet_id nullable"
  musteri_yansima {
    text id PK "Showcase kimliği"
    int nesil
    int silindi_at "kaynakta silindi, nullable"
  }
  hizmet_yansima {
    text id PK
    text musteri_id
    text odeyen "biz|musteri|bilinmiyor"
    text yansitma "ayri|bakima_dahil|yok|dogrulanacak"
  }
  odeme_yansima {
    text id PK
    text musteri_id
    text hizmet_id
    text durum "bekliyor|odendi|gecikti"
  }
  teklif_yansima {
    text id PK
    text musteri_id
    text durum "taslak|gonderildi|kabul|red"
  }
```
Gövdesiz/bağımsız: `account_state`(account_id PK), `env_snapshot`(kind+target PK), `project_transition`/`lifecycle_hint`(int id PK), `inventory_sync`(id PK), `capability_probe`(id PK; account_ref örtük), `kayit_modu`(id=1), `notification_policy_gecis`(channel+policy_revision PK), `mobil_sira`, `mobil_giden`, `mobil_gorulen`, `kesif_alan`(alan PK), `kesif_gozlemi`(int id PK; `kayitli_alan` örtük, otomatik kaynaklar tablo değil), `yansima_durumu`(id=1), `musteri_bagi`(int id PK; `musteri_id` örtük, FK yok), `musteri_oneri`(int id PK; `approval_id` → `approval`), `netlestirme_adayi`(anahtar PK; `kume` gruplar), `netlestirme_karti`(kume PK; `approval_id` → `approval`).
## 3. Göç dışı (tembel) DDL — şema sürümünde GÖRÜNMEZ
| Yol | Ne ekler | Ne zaman |
|---|---|---|
| `packages/host/src/kisisel/notlar/gorevKoprusu.ts` | `task.not_atama_talep_id` + `UNIQUE INDEX task_not_atama` (kısmi) | ilk `gorevBul` çağrısı |
| `packages/host/src/vade/teslimGrubu.ts` | `notification_outbox.vade_teslim_grubu` + indeks `vade_teslim_grup_idx` (kısmi) | ilk gruplu vade kuyruğa alma |
## 4. İndeksler (ofis.db)
| İndeks | Tablo(kolonlar) | Göç |
|---|---|---|
| `run_org`, `run_durum`, `run_adim` | `run(org_id,started_at)`, `run(status)`, `run(step_id,attempt)` | 001, 007 |
| `contribution_repo_actor`, `inventory_sync_started`, `capability_probe_son`, `artifact_run`, `project_milestone_proje` | `contribution(repo_id,actor)`, `inventory_sync(started_at DESC)`, `capability_probe(capability_id,provider,account_ref,observed_at)`, `artifact(run_id,created_at)`, `project_milestone(project_id,at)` | 005, 006, 014 |
| `notification_outbox_hazir` | `notification_outbox(next_attempt_at, id)` WHERE status='bekliyor' | 004 |
| `notification_outbox_konu` | `notification_outbox(channel, topic, ref_id)` | 004 |
| `repo_inventory_owner` / `_clone_state` | `repo_inventory(owner)` / `(clone_state)` | 005 |
| `kesif_gozlemi_son`, `kesif_gozlemi_fqdn` | `kesif_gozlemi(kayitli_alan,kaynak,gozlem_at DESC)`, `kesif_gozlemi(fqdn,kaynak,gozlem_at DESC)` | 016 |
| `hizmet_yansima_musteri`, `odeme_yansima_musteri`, `teklif_yansima_musteri` | `hizmet_yansima(musteri_id,donem_bitis)`, `odeme_yansima(musteri_id,vade)`, `teklif_yansima(musteri_id)` | 017 |
| `hizmet_yansima_tanimlayici`, `musteri_bagi_deger`, `musteri_oneri_durum` | `hizmet_yansima(tanimlayici)`, `musteri_bagi(tur,deger,durum)`, `musteri_oneri(durum,tur,olusturma_at)` | 018 |
| `netlestirme_adayi_kume`, `netlestirme_adayi_sira` | `netlestirme_adayi(kume,durum)`, `netlestirme_adayi(durum,sira_puani DESC,anahtar)` | 019 |
| `terminal_oturumu_hedef` | `terminal_oturumu(hedef_tur,hedef_id,hesap_id,son_etkinlik DESC)` | 026 |
| UNIQUE'ler | `step(task_id,idx)`, `event(run_id,seq)`, `lifecycle_hint(project_id,rule,created_at)`, `intake_session.mutation_key`, `notification_outbox(channel,dedupe_key)`, `contribution(repo_id,actor,kind,window_start,window_end,source)`, `artifact(run_id,hash)`, `mobil_gorulen(gonderen,sira)`, `mobil_giden.sira`, `mobil_is.islem_id`, `repo_inventory.node_id`, `repo_inventory.normalized_full_name`, `task_attachment(task_id,position)`, `netlestirme_karti.mutation_key`, tembel `task_not_atama` (§3) | çeşitli |
## 5. kisisel.db (şifreli kişisel kasa; ofis.db'den AYRI, kendi `user_version` listesi)
Göç listesi: `KASA_MIGRATIONLARI` → `packages/host/src/kisisel/kasa.ts` (1 hatırlatma · 2 abonelik · 3 uyanış · 4 plan sürümü · 5 takvim · 6 notlar · 7 kişisel finans · 8 abonelik bağ dönemi). Duyarlı alanlar `veri_enc`/`*_enc` BLOB (şifreli); düz kolonlar yalnız sorgu içindir. `kasa_dogrulama` (tek satır) anahtar doğrulama kaydıdır, göçle değil kasa açılışında yaratılır.

| Tablo | Sahibi modül |
|---|---|
| `reminder_plan`, `reminder_fire`, `action_token` | `packages/host/src/kisisel/hatirlatma/plan.ts` (+ `durum.ts`, `mobilPlan.ts`; `action_token` ayrıca `packages/host/src/telegram/jetonDeposuKasa.ts`) |
| `bill`, `bill_occurrence`, `bill_link` | `packages/host/src/kisisel/abonelik/depo.ts` |
| `google_baglanti`, `google_baglanti_hesap`, `calendar_source`, `calendar_event`, `calendar_task` | `packages/host/src/kisisel/takvim/depo.ts` (DDL: `takvim/goc.ts`) |
| `personal_item`, `personal_item_bildirim` | `packages/host/src/kisisel/notlar/depo.ts`; `_bildirim` → `notlar/bildirim.ts` (DDL: `notlar/goc.ts`) |
| `ledger_entry`, `share_grant`, `finance_answer` | `packages/host/src/kisisel/kfinans/servis.ts` (yalnız `ledger_entry` sorgulanır; diğer ikisi şimdilik yalnız DDL; `kfinans/goc.ts`) |
| `kasa_dogrulama` | `packages/host/src/kisisel/kasa.ts` |
```mermaid
erDiagram
  reminder_plan ||--o{ reminder_fire : "FK plan_id"
  reminder_fire ||--o{ action_token : "örtük fire_id"
  bill ||--o{ bill_occurrence : "FK bill_id"
  bill ||--o{ bill_link : "FK bill_id"
  google_baglanti ||--o| google_baglanti_hesap : "FK CASCADE"
  google_baglanti |o--o{ calendar_source : "FK baglanti_id nullable"
  calendar_source ||--o{ calendar_event : "FK source_id"
  calendar_source ||--o{ calendar_task : "FK source_id"
  personal_item ||--o{ personal_item_bildirim : "örtük sha256(id, vade)"
  reminder_fire {
    text id PK
    text status "planlandi..kacirildi"
  }
  bill {
    text id PK
  }
  calendar_source {
    text id PK
    text durum
  }
  personal_item {
    text id PK
    text status "acik|tamam"
    text task_id "örtük ofis.db task"
  }
```
## 6. Yeni tablo/kolon eklerken
1. `packages/host/src/migrations/0NN_<ad>.ts` yaz (`Migration`: `surum` = önceki+1, `ad`, senkron `uygula(db)`; `CREATE TABLE IF NOT EXISTS` / `PRAGMA table_info` ile korumalı ALTER; dönüş `undefined`). Mevcut göçü DEĞİŞTİRME.
2. `packages/host/src/migrations/index.ts`: import + `MIGRATIONLAR` sonuna ekle (sıra boşluksuz olmalı, yoksa `migrationUygula` fırlatır). Not: dosyada `gorevEkleri015` importu dizinin altında duruyor (çalışır, taşımak serbest).
3. Kişisel/şifreli veri ise ofis.db'ye değil `KASA_MIGRATIONLARI`'na (`packages/host/src/kisisel/kasa.ts`) ekle; hassas alan `*_enc`.
4. Depo dosyasını (`.../depo.ts`) yaz; test: `packages/host/test/migrations.test.ts` + modül testi (ağsız). Yeni durum değeri → contracts enum'u da.
5. Bu dosyayı güncelle: §1 tablo satırı, ilgili ER bloğu, §4 indeks, "Son doğrulama" tarihi.
