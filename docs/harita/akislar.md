# Harita: host akış diyagramları

Son doğrulama: 25 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller.

Her diyagram kodda okunan gerçek yazımlara dayanır. Durum ve şema ayrıntısı için `docs/harita/veri-ofis-db.md`, RPC adları için `docs/harita/rpc.md`, modül tablosu için `docs/harita/host.md`. Telegram akışı bilerek çizilmedi: Telegram askıda (`TELEGRAM_ACIK` kapalı), kod duruyor, geliştirilmiyor.

İçindekiler: 1 görev yaşam döngüsü · 2 kalkan onay kartı · 3 host açılış, kapanış, boşta kapanma, kesinti kurtarma · 4 config onay bandı · 5 rutin · 6 outbox ve bildirim · 7 İş Kabul → Showcase → proje · 8 kişisel not → görev · 9–10 Netleştirme ve fatura (`docs/harita/akislar-musteri.md`) · 11 yönetici (root) komutu.

## 1. Görev yaşam döngüsü

İki giriş vardır: Kime seçiliyse `gorev.olustur` (router çağrısı yok); belirsiz iş ya da yetenek rotası için `gm.planla` (GM planı, isteğe bağlı plan onayı). Cep'ten gelen oturumsuz iş her zaman plan onayı ister (`planOnayiZorla`); oturumlu Cep işi masaüstüyle aynı `gm.planla` yolundan gider.

```mermaid
sequenceDiagram
  participant C as Composer
  participant H as Host RPC
  participant G as GmRouter ve Zincir
  participant O as OrkestraServisi
  participant Q as Motor ve kuyruk
  participant A as Adaptor
  participant D as ofis.db
  participant B as Bildirim ve Cep
  alt Kime secili: gorev.olustur
    C->>H: gorev.olustur
    H->>O: olustur
  else GM rotasi: gm.planla
    C->>H: gm.planla
    H->>G: planla
    Note over G: calisanId varsa servis.olustur. Yetenek varsa hazir birim. Yoksa araçsiz Claude router plani
    G->>D: Zincir.olustur: task plan_bekliyor ya da suruyor, step bekliyor, plan JSON
    alt gm.planOnayi acik ve onay
      C->>G: gm.planOnayla onay
      G->>D: UPDATE task plan_bekliyor yerine suruyor
      G->>O: adimKuyrugaAl ilk adim
    else gm.planOnayi acik ve ret
      C->>G: gm.planOnayla ret
      G->>D: UPDATE task plan_bekliyor yerine iptal
      G-->>C: olay gorev.iptal, akis biter, kosu acilmaz
    else plan onayi kapali
      G->>O: adimKuyrugaAl ilk adim
    end
  end
  O->>O: calisan cozumu, sabit profil, kota kapisi ofis_dur ve gunluk_tavan
  O->>D: profilSabitle kosular/runId/profil, sonra tx: task ve step (olustur) ya da step kuyrukta (adimKuyrugaAl), run kuyrukta
  O-->>C: olay gorev.olustu, adim.kuyrukta
  O->>Q: kuyrugaAl ve pompala
  Q->>Q: kuyrukKarari: sinirlar, hesap kotasi, ayni depoda tek yazar
  Q->>D: kosuBaslatmayiAl: run basliyor
  Q->>A: kosuBaslat: adaptor.baslat
  loop koşu boyunca
    A-->>Q: KosuOlayi started, text, tool_use, waiting_permission, done
    Q->>D: olay event tablosuna ve ham kayit raw.jsonl, run calisiyor ya da onay_bekliyor
  end
  Q->>D: raporEkle ciktilar/gorevId/rapor.md, kosuBitti, adimDurumu
  Q->>Q: kancalar.sonra: artefakt ve git sonrasi
  Q-->>C: olay adim.bitti ya da adim.hata
  Q->>D: gorevSonu: task bitti, hata ya da iptal, olay gorev.bitti, gorev.hata, gorev.iptal
  Note over Q,G: limit_bekliyor ise gorev suruyor kalir, limit kalkinca devamKosusu
  Q->>G: adimSonuDinle: ara adim bitti ise adim.devir
  G->>O: adimKuyrugaAl sonraki adim, onceki rapor en cok 4000 karakter
  D-->>B: gorev.bitti olayi
  B->>B: SimdiIsBildirimleri task_done outbox satiri, Cep is.durum ve is.sonuc
```

Kaynak: `packages/host/src/orkestrasyon/rpc.ts` `orkestraMetotlariKaydet`; `packages/host/src/orkestrasyon/servis.ts` `OrkestraServisi.olustur`, `adimKuyrugaAl`; `packages/host/src/orkestrasyon/router.ts` `GmRouter.planla`; `packages/host/src/orkestrasyon/zincir.ts` `Zincir.olustur`, `onayla`, `#adimSonu`; `packages/host/src/orkestrasyon/motor.ts` `pompala`, `#yurut`, `#gorevSonu`, `limitDenetle`; `packages/host/src/orkestrasyon/kosu.ts` `kosuBaslat`; `packages/host/src/orkestrasyon/rapor.ts` `raporEkle`; `packages/host/src/simdi/bildirim.ts` `SimdiIsBildirimleri`; `packages/host/src/mobil/isler.ts`; istemci `apps/desktop/src/renderer/sekmeler/Composer.tsx`.

### Süren koşuya müdahale

- `gorev.mesaj` görev, kayıt modu, hassasiyet, güncel `kosuId`, etkin koşu ve komut kapılarından geçer. `CalisanKosu.mesajGonder` redakteli metni Claude girdi kuyruğuna yollar. İletilen mesaj koşu sonunda `rapor.md` dosyasına “kullanıcının ara mesajı” altında eklenir. Bekleyen kalkan onayı sürer.
- `gorev.yonlendir` model/effort seçimi yapılmamış `is` görevinde, kayıt modu kapalıysa yumuşak yolu dener. Claude `interrupt()` çağırır ve kesilen turun `result` mesajından sonra yönlendirmeyi aynı koşu ve oturuma verir. Kesilme `bilgi` olayı olarak kaydedilir. Sert yolda oturum, kota ve varsa profil/yetenek kapıları çalışır. Ardından host koşuyu iptal eder, motorun koşuyu bırakmasını bekler ve `devamKosusu` ile aynı oturumda yeni koşu açar. Mesaj yeni koşunun `yanit.txt` dosyasına yazılır. Model veya effort değişiminde yeni `SabitProfil` yazılır.

Kaynak: `packages/host/src/orkestrasyon/rpc.ts`, `packages/host/src/orkestrasyon/servis.ts`, `packages/host/src/orkestrasyon/yonlendir.ts`, `packages/host/src/orkestrasyon/kosu.ts`, `packages/host/src/adapters/claude/claudeAdaptor.ts`, `packages/host/src/adapters/claude/girdi.ts`, `packages/host/src/orkestrasyon/rapor.ts`, `packages/host/src/orkestrasyon/motor.ts`, `packages/host/src/orkestrasyon/yanit.ts`, `packages/host/src/orkestrasyon/profilDegisim.ts`.

## 2. Kalkan onay kartı

Yalnız `kalkan: true` koşular. Claude yolu: `canUseTool` ve `PreToolUse` kancası. Git push ayrıca git kancası kapısından (`kaynak: git`) kart açar; Claude'da az önce izin verilmiş aynı hedef (60 sn pencere) otomatik geçer.

```mermaid
sequenceDiagram
  participant AD as ClaudeOnay adaptor
  participant KR as degerlendir karar.ts
  participant KS as KalkanServisi
  participant DB as ofis.db ve OlayYazici
  participant U as Masaustu karti
  participant CP as Cep MobilOnaylar
  AD->>KR: degerlendir arac ve kapsam
  alt karar yok
    KR-->>AD: izin, kart acilmaz
  else izinVerilemez: kapsam disi yazma ya da silme
    KR-->>AD: deny, KS.ret oneri olarak toplanir
  else kart gerekir: git.push, deploy, mcp.dis vb
    KR-->>AD: ask karari
    AD->>KS: claudeOnayAc runId reqId karar
    KS->>DB: onayYaz tx: approval bekliyor INSERT ve olay onay.bekliyor
    AD->>AD: waiting_permission olayi, run onay_bekliyor, vekil bekler
    DB-->>U: olay onay.bekliyor, canli akis karti
    DB-->>CP: ONAY_OLAYLARI aboneligi, onay listesi Cep'e itilir
    alt masaustu karari
      U->>KS: onay.coz onayId izin ya da ret
      KS->>DB: bitirOnay tx: yalniz bekliyor kart izin ya da ret, olay onay.cozuldu
    else Cep karari
      CP->>KS: onay.karar jetonu, kalkan icin onayCoz
      KS->>DB: bitirOnay tx: yalniz bekliyor kart izin ya da ret, olay onay.cozuldu
    else sure dolumu, karar gelmeden
      Note over KS,DB: Zaman asimi yok. Sure dolumu = arac cagrisi iptal (claudeOnayKapat), kosu bitti, host kapandi, git kapisi baglantisi koptu ya da acilis kurtarmasi
      KS->>DB: bitirOnay expired yalniz bekliyor karta, olay onay.suresiDoldu
    end
    KS-->>AD: tamamla: bekleyen cagri cozulur
    AD->>AD: izin ise allow, degilse deny, permission_resolved
    alt son bekleyen kart kapandi
      AD->>DB: run calisiyor
    else baska arac ya da git karti bekliyor
      AD->>DB: run onay_bekliyor kalir
    end
  end
```

Kaynak: `packages/host/src/adapters/claude/onay.ts` `ClaudeOnay.canUseTool`, `preToolUse`, `onayBekle`; `packages/host/src/kalkan/karar.ts` `degerlendir`; `packages/host/src/kalkan/servis.ts` `KalkanServisi.claudeOnayAc`, `onayCoz`, `#onayAc`, `#bitirOnay`, `kosuBitti`, `kapat`; `packages/host/src/kalkan/rpc.ts` `onay.coz`; `packages/host/src/mobil/onaylar.ts` `MobilOnaylar.karar`; `packages/host/src/mobil/index.ts` `ONAY_OLAYLARI`; `packages/host/src/orkestrasyon/devam.ts` `acilisKurtar`; istemci `apps/desktop/src/renderer/sekmeler/canli/OnayKarti.tsx`.

## 3. Host açılış, kapanış, boşta kapanma, kesinti kurtarma

### 3a. Açılış

```mermaid
flowchart TD
  S0["cliCalistir: Node 24 denetimi, SIGTERM ve SIGINT dinleyicileri"] --> S1["hostBaslat: ozelDizinHazirla"]
  S1 --> S2["tekOrnekAl: hostLock ve hostPid kilidi"]
  S2 --> S2b{"eski surum host soketi canli mi"}
  S2b -->|"evet"| X1["kilit birakilir, BaskaHostCanliHatasi, cikis"]
  S2b -->|"hayir"| S3["yapilandirmaYukle: ConfigYukleyici.yukle, hata olursa null ve fail-closed"]
  S3 --> S4["dbAc ve migrationUygula"]
  S4 --> S5["KayitModu kapali, IpcSunucusu, OlayYazici"]
  S5 --> S6["servisleriKur"]
  S6 --> S7["tokenOlustur ve tokenAyarla"]
  S7 --> S8["kilit.soketAc: tokenYaz sonra sunucu.dinle"]
  S8 --> S9["k.baslat: arka plan"]
  S9 --> OK["Host hazir: soket dinliyor"]
  S4 -.->|"hata"| XK["kapat ve hata"]
  S6 -.->|"hata"| XK
  S8 -.->|"hata"| XK
  S9 -.->|"hata"| XK
```

`servisleriKur` içindeki kurulum sırası (RPC kaydı dahil, ağ ve süreç yok):

```mermaid
flowchart LR
  K1["config RPC, mod bildirimi, kasa"] --> K2["m3: kalkan ve git"] --> K3["adaptorKaydiKur"] --> K4["ag ve showcase"] --> K5["intakeKur"]
  K5 --> K6["Telegram yetki, bildirim ve hatirlatma"] --> K7["not gorev koprusu ve kisiselMk"]
  K7 --> K8["envanter, calistir, yetenek"] --> K9["orkestraKur: acilisKurtar senkron"]
  K9 --> K10["gm, hesapRutin, m5, sahne, yasam, defter"] --> K11["cekirdek RPC, intake RPC, baglantilar, mobil kopru"]
```

`k.baslat()` (bind sonrası) arka planı bu sırayla açar ve her biri durdurma yığınına eklenir: config izleyici → finans → envanter → hatırlatma → kişisel modüller → bildirim döngüsü → kişisel tiki → çalıştır (`sahiplen`) → orkestrasyon (`baslat`) → rutin tiki → şu an tiki → yaşam → yönetici soketi (`baslat/yonetici.ts`; üretimde `~/.local/bin/ofis-yonetici` sarıcısı) → mobil köprü → boşta izleyici.

### 3b. Kapanış ve boşta kapanma

```mermaid
flowchart TD
  T1["SIGTERM ya da SIGINT"] --> KV["kapatVeCik"]
  T2["bostaIzleyiciBaslat: 10 dk kesintisiz bosta"] --> KB["bostaKapat: kapat sonra bostaKapandi, cik 0"]
  T3["acilis hatasi: hostBaslat catch"] --> KP
  KV --> UST{"aktif kosu var mi"}
  UST -->|"var"| BEK["ust sure yok: kosularin interrupted kaydi beklenir"]
  UST -->|"yok"| ZM["KAPANIS_UST_SURE_MS zamanlayicisi, dolarsa cikis 1"]
  BEK --> KP
  ZM --> KP
  KB --> KP["kapat: tek sefer"]
  KP --> A1["asama soket: sunucu.kapat"]
  A1 --> A2["asama servisler: DurdurmaYigini.hepsiniDurdur, kayit tersine"]
  A2 --> A3["yazici.kapat"]
  A3 --> A4["asama db token kilit: db.kapat, tokenSil, kilit.birak"]
  A4 --> CK["o.cik: takilmadanCik, sinyal yolunda birKezCik"]
  CK --> HV{"is parcacigi havuzunda takili istek var mi"}
  HV -->|"hayir"| E0["process.exit"]
  HV -->|"HAVUZ_BEKLEME_MS sonra hala var"| E1["SIGKILL ile sonlanir"]
```

Boşta koşulu (`bostaMi`, 30 sn'de bir denetim): bağlı istemci yok, aktif koşu yok (`kuyrukta`, `basliyor`, `calisiyor`, `onay_bekliyor`, `limit_bekliyor`), yönetilen uygulama yok, bekleyen outbox satırı yok ve etkin takvim yok (çalışabilir ve proje engelsiz rutin, kişisel takvim, `mobil.etkin`; `telegram.etkin` ve `kisisel.ilac.etkin` de sayılır ama askıdayken etkin görünümde yoktur). Yığın kayıt sırasının tersiyle boşalır: boşta izleyici ilk durur, en son kalkan, kasa ve mod bildirimi; durdurulamayan servis `servis durdurulamadı` olarak loglanır, kapanış sürer.

### 3c. Açılışta kesinti kurtarma

```mermaid
flowchart TD
  R0["OrkestraMotoru kurucusu: orkestraKur icinde, RPC kaydi ve yeni kosudan once, senkron"] --> R1["acilisKurtar: basliyor, calisiyor, onay_bekliyor kosulari"]
  R1 --> R2["run interrupted, step interrupted, task hata"]
  R1 --> R3["approval bekliyor satirlari expired"]
  R2 --> R4["olaylar: onay.suresiDoldu, adim.hata, gorev.hata neden interrupted, finans gorevi icin olay yok"]
  R0 --> R5["run kuyrukta olanlar kuyruga geri alinir"]
  R4 --> B0["orkestra.baslat: bind sonrasi"]
  B0 --> B1["yetimGruplariSonlandir: kosular/runId/pid.json oku"]
  B1 --> B2{"hostPid kendisi degil, pid baslangici kayitla eslesiyor, grup canli"}
  B2 -->|"evet"| B3["SIGTERM, 5 sn bekle, SIGKILL"]
  B2 -->|"hayir"| B4["dokunulmaz"]
  B3 --> B5["bitmisKancalariTemizle: pid kaydi var ve grup olu ise git kanca dizini silinir"]
  B4 --> B5
  B5 --> B6["limitDenetle ve pompala, 60 sn tikte limitDenetle ve kanca temizligi tekrar"]
  B6 --> B7["Kullanici: kosu.devam, gorev.devamEt ya da kosu.hariciYap"]
```

`pid.json` kosu başlayınca (`started` olayı, pid) `surecBaslangici` ile yazılır. `packages/host/src/adapters/ortak/yetim.ts` içindeki `yetimTara`, `yetimleriSonlandir` ve `packages/host/src/adapters/claude/surec.ts` içindeki `claudeYetimleriniTara` için üretim koddan bir çağrı yolu bulunamadı (yalnız testler ve dışa aktarım); açılış kurtarması pid kaydı (`surecKaydi.ts`) üzerinden yürür. Doğrulanmadı: yetim taramasının başka yerden çağrıldığı.

Kaynak: `packages/host/src/main.ts` `cliCalistir`, `hostBaslat`, `kapat`; `packages/host/src/baslat/index.ts` `servisleriKur`, `baslat`; `packages/host/src/baslat/tipler.ts` `DurdurmaYigini`; `packages/host/src/baslat/bosta.ts` `bostaMi`, `takvimEtkinMi`, `bostaIzleyiciBaslat`, `BOSTA_KAPANMA_MS`; `packages/host/src/kapanisBekcisi.ts` `takilmadanCik`, `KAPANIS_UST_SURE_MS`; `packages/host/src/baslat/orkestrasyon.ts` `orkestraKur`; `packages/host/src/orkestrasyon/motor.ts` kurucu ve `baslat`; `packages/host/src/orkestrasyon/devam.ts` `acilisKurtar`, `yetimGruplariSonlandir`; `packages/host/src/orkestrasyon/surecKaydi.ts` `pidKaydiOku`, `kayitliGrubuSonlandir`; `packages/host/src/orkestrasyon/kancaTemizligi.ts` `bitmisKancalariTemizle`; `packages/host/src/adapters/ortak/yetim.ts`.

## 4. Config değişikliği → onay bandı

```mermaid
flowchart TD
  W["ofis.yaml degisir: dizin izleyici, 300 ms debounce"] --> Y["ConfigYukleyici.yukle"]
  Y --> P["ofisYamlCozumle"]
  P -->|"gecersiz"| G["son gecerli korunur: gecersiz_son_korundu, gecis aninda config.degisti olayi"]
  P -->|"eslesme gerek"| E["esleme_bekliyor"]
  P -->|"gecerli"| I{"yazici.ozetTuket: host kendi yazimi mi"}
  I -->|"evet"| K1["kabulEdilenYukleme: onayli kayit guncellenir"]
  I -->|"hayir"| F["farkSiniflandir onayli ve yeni, ilk kurulumda ilkKurulumRiskleriniBul"]
  F -->|"onay gerekmiyor: serbest fark"| K1
  F -->|"onay gerekli: riskli fark"| M["etkin gorunum onayliIleMaskele, ilk kurulumda ilkKurulumMaskele: riskli alanlar eski degerde kalir"]
  M --> R{"ozet daha once reddedilmis mi"}
  R -->|"evet"| RB["reddedildi_diskte_degisiklik: bant Diskte reddedilmis degisiklik var"]
  R -->|"hayir"| C["bekleyen = kartFarki: onayin uygulayacagi her gecis"]
  C --> O["olay config.onayBekliyor"]
  O --> U["YapilandirmaOnayi.tsx: config.yenidenYukle ile kart"]
  U --> D{"config.kalkanOnayla karar"}
  D -->|"kabul"| KB["kayit modu kapali, kartRev esit, kartTamMi, disk ozeti ayni: bekleyenOnayiKabulEt"]
  D -->|"ret"| RT["bekleyenOnayiReddet: reddedilenOzet onayli depoya yazilir"]
  D -->|"yeniden"| YN["reddiGeriAl: sonraki yenidenYukle kartı yeniden acar"]
  KB --> K1
  K1 --> DG["degisti: config.degisti, ag ve kasa yenilenir, yasam ve kisisel ayar uygulanir"]
```

Kart sınırları: en çok `KART_DEGISIKLIK_SINIRI` (300) değişiklik, her değer `HEDEF_SINIRI` (1000) karakter; aşan karta `tam: false` düşer ve kabul `onay_cok_buyuk` ile reddedilir. Kayıt modunda kabul `kayit_modu` ile reddedilir. Host kaynaklı yeni proje ekleme (`proje.yeniOner` → `approval(proje_ekle)` → `proje.yeniKarar`, `packages/host/src/terminal/yeniProje.ts`) `ConfigYazici.projeEkle` ile `beklenenOzet`li yazar; diskte onaylanmamış dış düzenleme varsa reddedilir ve oluşturulan boş klasör geri alınır.

Kaynak: `packages/host/src/baslat/yapilandirma.ts` `configIzleyiciBaslat`, `CONFIG_DEBOUNCE_MS`, `configMetotlariKaydet`, `kartTamMi`; `packages/host/src/config/yukleyici.ts` `ConfigYukleyici.yukle`, `icerigiUygula`, `bekleyenOnayiKabulEt`, `bekleyenOnayiReddet`, `reddiGeriAl`; `packages/host/src/config/onayBandi.ts` `farkSiniflandir`, `ilkKurulumRiskleriniBul`; `packages/host/src/config/kartKapsami.ts` `kartFarki`; `packages/host/src/config/etkinDeger.ts` `onayliIleMaskele`, `ilkKurulumMaskele`; `packages/host/src/config/onayliDepo.ts`; `packages/host/src/baslat/index.ts` `degisti`; istemci `apps/desktop/src/renderer/ortak/YapilandirmaOnayi.tsx`. Yazma tarafı (belge maskesi, akış blokları) `packages/host/src/config/belgeMaskesi.ts` ve `packages/host/src/config/akisKorumasi.ts`.

## 5. Rutin ve zamanlayıcı

```mermaid
flowchart TD
  T["zamanlayiciBaslat: 60 sn tik, TIK_MS"] --> RT["RutinServisi.tik: her rutin icin rutinTik, hata digerlerini durdurmaz"]
  RT --> E{"etkin ve uyumlu: rutinCalisirMi"}
  E -->|"hayir"| KG["kapaliGorulen: kapali donem telafi sayilmaz"]
  E -->|"evet"| KT["kacanTetikler: taban = son tetik ya da ilk gorulme"]
  KT --> S{"tek tetik ve gecikme en cok TOLERANS_MS 120 sn, ya da telafi calistir, ya da proje engeli"}
  S -->|"evet"| TT["tetikle"]
  S -->|"hayir: kacan tetikler"| TF{"telafi politikasi"}
  TF -->|"atla"| AT["routine_fire atlandi, rutin.tetik atlandi telafi"]
  TF -->|"sor: varsayilan"| BK["routine_fire bekliyor, rutin.tetik bekliyor: telafi karti"]
  BK -->|"Calistir: RutinServisi.calistir"| TT2["proje engeli ve tavan denetlenir, engelde hata firlar ve kart bekler"]
  BK -->|"Atla"| AT
  TT --> SH["sahiplen: routine_fire INSERT OR IGNORE, kayit varsa cik"]
  SH --> PE{"proje engeli: rutinProjeEngeli"}
  PE -->|"proje_arsivde ya da proje_beklemede"| AT2["atlandi, neden engel kodu"]
  PE -->|"yok"| TV{"son 24 saatte calisti sayisi RUTIN_GUNLUK_TAVANI 4 mu"}
  TV -->|"asildi"| AT3["atlandi, neden rutin_tavan"]
  TV -->|"alti"| BS["orkestraRutinBaslaticisi: OrkestraServisi.olustur, yineDeCalistir yok"]
  TT2 --> BS
  BS --> KK{"Claude kota kapisi"}
  KK -->|"ofis_dur ya da gunluk_tavan IpcHatasi"| AT4["otomatik tetikte atlandi, neden hata kodu, kart yolunda hata firlar, kart bekler"]
  KK -->|"gecti"| TX["tx: task, step, run ve routine_fire calisti task_id, task.source rutin"]
  TX --> CL["olay rutin.tetik calisti, sonra gorev yasam dongusu bolum 1"]
```

Kaynak: `packages/host/src/zamanlayici/tik.ts` `zamanlayiciBaslat`, `TIK_MS`; `packages/host/src/baslat/hesapRutin.ts` `rutinTikBaslat`; `packages/host/src/rutinler/servis.ts` `RutinServisi.tik`, `#rutinTik`, `#tetikle`, `calistir`, `atla`, `TOLERANS_MS`, `rutinProjeEngeli`; `packages/host/src/rutinler/takvim.ts` `kacanTetikler`; `packages/host/src/rutinler/tavan.ts` `RUTIN_GUNLUK_TAVANI`, `rutinTavaniAsildi`; `packages/host/src/rutinler/baslatici.ts` `orkestraRutinBaslaticisi`; `packages/host/src/rutinler/depo.ts` `RutinDepo`; kod değerleri `GOREV_HATA_KODLARI.ofisDur` (`ofis_dur`), `gunlukTavan` (`gunluk_tavan`) `packages/contracts/src/gorev.ts` ve `RUTIN_HATA_KODLARI.rutinTavan` (`rutin_tavan`) `packages/contracts/src/rutin.ts`.

Keşif tiki (diyagramsız): `packages/host/src/baslat/kesif.ts` `kesifKur().tikBaslat` aynı `zamanlayiciBaslat` 60 sn tikini kullanır; açılıştan sonraki ilk 2 dk (`KESIF_ILK_TARAMA_MS`) hiçbir şey yapmaz, sonra `packages/host/src/kesif/servis.ts` `KesifServisi.tik` yalnız SQL ile vadesi gelen alanı arar (`packages/host/src/kesif/takvim.ts`: haftalık, 45 günden az kalan ya da bulunamayan için günlük, hata geri çekilmesi 1/6/24 sa) ve varsa taramayı beklemeden `SurenIsler` içinde başlatır; aday yoksa ağ yok. Başlatma `packages/host/src/baslat/m5.ts` `tikBaslat` içinden; durdurucu süren taramayı kapanışta iptal eder.

## 6. Outbox ve bildirim

Outbox durumları: `bekliyor`, `gonderildi`, `teslim_edilemedi`, `iptal`. Kanallar: `telegram` (askıda), `mac`.

```mermaid
sequenceDiagram
  participant U as Uretici
  participant OD as OutboxDeposu
  participant OC as OutboxCalisani
  participant PL as OutboxPolitikasi
  participant KN as Kanal hedefi
  participant MK as MacKanali
  participant MN as Electron main
  U->>OD: ekle dedupeKey topic channel policyRevision
  Note over OD: INSERT ON CONFLICT DO NOTHING: ayni dedupeKey ikinci satir olmaz. Durum bekliyor
  loop 60 sn bildirim dongusu
    OC->>OD: teslimGrubuKirala: bekliyor ve next_attempt_at gelmis, lease
    OC->>PL: izin kanal ve topic
    alt revizyon eslesmiyor, kanal kapali ya da sensitivity finans
      OC->>OD: iptal, olay notification.failed durum iptal
    else mac kanalinda kayit modu acik, hedef yok ya da mod degisti
      OC->>OD: ertele TIK_MS sonraya
    else gonderim
      OC->>KN: gonder
      alt teslim
        OC->>OD: teslim: gonderildi, olay notification.sent
      else ertele ya da iptal
        OC->>OD: ertele ya da iptal
      else hata
        OC->>OD: hata: deneme + 1, taban 5 sn kat 2 uzeri deneme ve jitter
        Note over OD: deneme sayisi EN_COK_DENEME 5 olunca teslim_edilemedi, olay notification.failed. Daha azsa bekliyor, olay notification.retry
      end
    end
  end
  Note over OD: teslim_edilemedi icin bildirim.yenidenDene: bekliyor, deneme 0
  Note over KN,MN: Mac kanali
  KN->>MK: gonder yuk ve gecerlilik bitisi
  alt main abone degil ya da kayit modu acik
    MK-->>OC: bekliyor, outbox sonraki tikte yeniden dener
  else gecerlilik doldu
    MK-->>OC: suresi_doldu, satir iptal
  else iletilir
    MK->>MN: bildirim.mac cercevesi
    MN->>MK: bildirim.macSonuc gosterildi ya da yanit
    MK-->>U: sonucDinle dinleyicileri: hatirlatma ve not yanitlari
    Note over MK,OC: gosterildi kaydi sonraki tikte kayit.id icin teslim yapar
  end
```

Main tarafı bağlanınca `bildirim.abone` çağırır; bağlantı kopunca ya da kayıt modu açılınca açık bildirimler main'de kapatılır (`hepsiniKapat`). Görev bitişi için üretici `SimdiIsBildirimleri` (`task_done`, Telegram kanalı askıda); `finans` görevi hiç bildirilmez, `ozel` görev başlıksız gider.

Kaynak: `packages/host/src/outbox/depo.ts` `OutboxDeposu.ekle`, `teslimGrubuKirala`, `teslim`, `hata`, `ertele`, `iptal`, `yenidenDene`, `EN_COK_DENEME`; `packages/host/src/outbox/calisan.ts` `OutboxCalisani.tik`, `#dene`; `packages/host/src/outbox/politika.ts` `OutboxPolitikasi.izin`; `packages/host/src/outbox/rpc.ts`; `packages/host/src/baslat/bildirim.ts` `bildirimKatmaniKur`; `packages/host/src/bildirim/macKanali.ts` `MacKanali.abone`, `gonder`, `sonucAl`, `sonucDinle`; `packages/host/src/bildirim/kayit.ts` `bildirim.abone`, `bildirim.macSonuc`; `packages/host/src/kisisel/hatirlatma/depolar.ts` `macKanalHedefiKur`; istemci `apps/desktop/src/main/bildirim.ts` `bildirimKur`.

## 7. İş Kabul → Showcase → yerel proje

Aşamalar (`IntakeKayitAsamasiSemasi`): `taslak`, `onizleme`, `onay_bekliyor`, `kaydediliyor`, `kaydedildi`, `hata`. Ayrı alanlar: `pending_receipt` (makbuz belirsiz) ve `setup_status` (`yok`, `proje_kurulumu_bekliyor`, `hazir`).

```mermaid
sequenceDiagram
  participant U as Is Kabul sekmesi
  participant K as IntakeKayit
  participant DB as intake_session
  participant S as ShowcaseIstemcisi
  participant CRM as Showcase CRM
  participant Y as ofis.yaml
  U->>K: intake.baslat ve intake.yanitla: sohbet ya da form, taslak
  U->>K: intake.onayHazirla
  K->>S: hedef ve showcaseBagiAl, yoksa crm_erisim_yok
  K->>K: kayitOnizle teklif, is_kabul ise intakeProjesiniHazirla
  K->>DB: status onizleme, ciktilar.onizlemeYaz
  K->>DB: tx: approval db.canli bekliyor, status onay_bekliyor, hash ve mutation_key
  U->>K: intake.kaydet onayId hash revizyon
  K->>DB: tx: approval izin, status kaydediliyor, pending_receipt 1
  K->>S: intakeYaz POST api/office/v1/intakes
  S->>CRM: istek
  alt basarili makbuz
    CRM-->>S: makbuz
    K->>DB: status kaydedildi, pending_receipt 0, crm_ids_json, setup_status proje_kurulumu_bekliyor ya da yok
    K->>Y: kur: projeDokumaniYaz, intakeProjesiniYaz
    K->>DB: setup_status hazir
    K-->>U: olay intake.teslim, proje sorumlusuna devir
  else kesin ret: 400 404 413 422 ya da 409
    K->>DB: status hata, pending_receipt 0
    Note over K,U: yeni onayHazirla karari gerekir. 409 ve second_job_decision_required ise intake.ikinciIs: append_proposal_payments ya da vazgec
  else belirsiz: zaman asimi ya da gecersiz makbuz
    K->>DB: status taslak, pending_receipt 1
    Note over K,U: ayni onayla intake.kaydet tekrarlanir, ayni teklif ve ayni Showcase hedefi sart, yoksa makbuz_hedefi_gecersiz
  else erisim yok ya da onizleme bayat
    K->>DB: status taslak, pending_receipt 0
  end
  opt yalniz kurulum basarisiz: setup_status proje_kurulumu_bekliyor kalir
    U->>K: intake.kurulumDene
    K->>Y: yalniz kur yinelenir, CRM yazimi tekrarlanmaz
  end
```

Yarım kalanlar listesi (`bekleyenler`): makbuz bekleyen yazım, bekleyen proje kurulumu ve son 7 günün onay kartları; belirsiz yazım ve kurulum önce listelenir, en çok 20.

Kaynak: `packages/host/src/intake/rpc.ts` `m1aIntakeMetotlariKaydet`; `packages/host/src/intake/kaydet.ts` `IntakeKayit.onayHazirla`, `#hazirla`, `#kaydet`, `#basarisiz`, `#kur`, `kurulumDene`, `ikinciIs`, `bekleyenler`; `packages/host/src/intake/ikinciIs.ts` `ikinciIsKarari`; `packages/host/src/showcase/istemci.ts` `ShowcaseIstemcisi.intakeYaz`; `packages/host/src/showcase/intakeSemasi.ts`; `packages/host/src/showcase/kayitCiktilari.ts` `IntakeCiktilari`; `packages/host/src/kurum/intakeProjesi.ts` `intakeProjesiniYaz`; `packages/host/src/baslat/intake.ts` `intakeKur`, `intakeTeslimYaz`; aşamalar `packages/contracts/src/m1a.ts` `IntakeKayitAsamasiSemasi`; istemci `apps/desktop/src/renderer/sekmeler/IsKabul.tsx`.

## 8. Kişisel not → görev ("Çalışana ata")

Yalnız `ozel` sınıf not atanır (`saglik` hiç atanamaz). Yalnız o öğenin metni görev oluşturucuya gider. Görev `task.sensitivity = ozel` açılır.

```mermaid
sequenceDiagram
  participant U as Notlar sekmesi
  participant A as ataServisiKur
  participant KS as Kisisel kasa personal_item
  participant GK as notGorevKoprusuKur
  participant O as OrkestraServisi
  participant DB as ofis.db task
  U->>A: not.ataOnizle id calisanId projeId
  A-->>U: metin, hedef, onizlemeHash, uyari
  U->>A: not.ata onizlemeHash
  A->>A: ata: ayni oge icin suren cagri paylasilir, once uzlastir
  A->>A: hash eslesmesi, degismisse onizleme_degisti
  A->>KS: ataTalep: task_id = ata:talepId, yalniz task_id bos, revizyon ayni ve sinif ozel ise
  A->>GK: gorevOlustur talepId
  GK->>DB: gorevBul talepId, varsa mevcut gorev doner
  GK->>O: olustur ozel gorev, txIcinde: task.not_atama_talep_id = talepId
  O->>DB: tx: task, step, run kuyrukta ve talep kimligi birlikte
  GK-->>A: gorevId
  A->>KS: ataBitir: task_id = gorevId
  A-->>U: gorevId, tekrar false
  Note over A,KS: gorevOlustur hata verirse once gorevBul talepId. Gorev varsa o kullanilir, yoksa ataBitir null ve ata_basarisiz
  Note over A,KS: Kesinti: kasada task_id ata: ile kalir. Kasa acilinca ve her ata cagrisinda uzlastir: ata: kayitlari gorevBul ile gercek gorev kimligine ya da null a cevrilir, ikinci gorev acilmaz
```

Kaynak: `packages/host/src/kisisel/notlar/rpc.ts` `not.ataOnizle`, `not.ata`; `packages/host/src/kisisel/notlar/ata.ts` `ataServisiKur`, `onizle`, `calistir`, `uzlastir`; `packages/host/src/kisisel/notlar/depo.ts` `ataTalep`, `ataBitir`, `ataBekleyenler`, `ATA_ONEKI`; `packages/host/src/kisisel/notlar/gorevKoprusu.ts` `notGorevKoprusuKur`, `gorevBul`; `packages/host/src/kisisel/notlar/servis.ts` (kasa açılınca `ata.uzlastir`); `packages/host/src/baslat/index.ts` `notKoprusu`; istemci `apps/desktop/src/renderer/sekmeler/Kisisel/Notlar.tsx`.

## 9–10. Netleştirme ve fatura akışları

`docs/harita/akislar-musteri.md`: §9 Netleştirme masası → Showcase changeset, §10 Fatura: alacak → taslak → kesildi.

## 11. Yönetici (root) komutu

Kullanıcı belgesi `docs/yonetici-komutlari.md`. Cep tarafı bayrakla kapalı
(`YONETICI_CEP_GONDER`); kapalıyken istek kartı telefona gitmez, istek ömrü (2 dk) dolunca biter.

```mermaid
sequenceDiagram
  participant C as ofis-yonetici istemcisi
  participant S as YoneticiSoketi yonetici.sock
  participant I as YoneticiIstekleri
  participant M as MobilYonetici
  participant T as Cep telefon
  participant K as meanval-kok root
  C->>S: komut, cwd, sureSn, kanca token ve termId varsa
  S->>S: token atfi kancaTokenDogrula, yoksa bagimsiz dogrulanmamis
  S->>I: ekle: sinirlar, yasak karakter, kayit modu reddi
  I-->>M: degisince
  M->>K: sudo -n meanval-kok durum, yalniz bayrak acikken
  M->>T: yonetici.liste ve iceriksiz push
  T->>T: PIN veya WebAuthn, Ed25519 imza
  T->>M: yonetici.karar imza
  M->>I: karar, host imzayi kopya acik anahtarla erken dogrular
  I->>K: sudo -n meanval-kok calistir, stdin JSON
  K->>K: imza, bitis, nonce, makine kimligi, sonra /bin/sh -c komut
  K-->>S: cikis kodu ve cikti
  S-->>C: sonuc, retlerde cikis 77
```

Açılış: `baslat/yonetici.ts` `yoneticiAcilisKur` kurulumda `yoneticiKur`'u çağırır (spawn yok), bind sonrası `baslat`
soketi 0600 dinler; üretimde paketli `ofis-yonetici.mjs` varsa `~/.local/bin/ofis-yonetici` sarıcısını yazar (imzasız
kullanıcı dosyasına dokunmaz). Gömülü terminal istemciye kanca soketini verir; istemci yönetici soketini aynı dizinde bulur.

Kaynak: `packages/host/src/yonetici/istemci.ts` `soketYoluBul`; `packages/host/src/yonetici/soket.ts` `YoneticiSoketi`;
`packages/host/src/yonetici/istekler.ts` `YoneticiIstekleri`; `packages/host/src/yonetici/yardimci.ts` `KokYardimci`;
`packages/host/src/mobil/yonetici.ts` `MobilYonetici`; `packages/host/src/baslat/yonetici.ts`; `packages/mobil-protokol/src/yonetici.ts`
`yoneticiOnayMetni`; Cep `apps/cep/src/cekirdek/yoneticiGonder.ts`, `apps/cep/src/ekranlar/YoneticiKartlari.tsx`.
