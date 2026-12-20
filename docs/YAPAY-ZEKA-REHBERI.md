# Yapay Zeka Rehberi — Meanval Ofis (AI Ofis)

> **Yol, tablo, RPC ya da ekran arıyorsan önce `docs/harita/README.md`** (kısa, testle güncel tutulan harita).
> Bu rehber kavramlar, akışlar ve güvenlik modeli için; sayılar ve bazı yollar eskimiş olabilir.
>
> Tek giriş noktası. Projeye ilk kez bakan bir yapay zeka (ya da geliştirici) önce bunu okur, sonra
> §14'teki belgelere iner. Yollar repo köküne göredir.

## 0. Amaç ve kapsam

Meanval Ofis, kullanıcının (tek kullanıcı, tek macOS arm64 makine) kişisel masaüstü uygulamasıdır: 3B izometrik
bir "ajan ofisi". Claude, Codex ve agy CLI'ları ofiste "çalışan" olarak oturur; projeleri yürütür, MCP'leri,
Coolify panellerini, sağlayıcı hesaplarını ve müşteri iş kabulünü (İş Kabul → showcase CRM) yönetir. v4
(22 Kas 2026) ile her proje bir **kuruma** bağlanır (Meanval, ARK, Selvi, Atlas, Kişisel) ve kullanıcının
kişisel hayatı (ilaç hatırlatma, fatura/abonelik vadesi, takvim, notlar, kişisel finans) aynı ofiste, ayrı
şifreli kasada tutulur. Yalnız yereldir, telemetri yoktur, boş ofis sıfır token harcar.

## 1. 60 saniyelik özet

- **Üç süreç + host:** Electron `renderer` (React + R3F, sandbox, CSP) → `preload` (`window.ofis` köprüsü) →
  ince `main` → Unix soketi (NDJSON JSON-RPC, 0600, token) → **host** (detached sistem Node 24). Bütün iş
  mantığı, SQLite, adaptörler, kalkan, Telegram, kasa host'tadır. Renderer yol/komut/sır görmez.
- **Veri üç katman:** niyet = `~/MeanvalOfis/ofis.yaml` (`surum: 4`, sıcak yüklenir); çalışma anı = `ofis.db`
  (`node:sqlite`, WAL, tek yazar host); kişisel = `kisisel.db` (alan düzeyi AES-256-GCM, anahtar Keychain
  `ofis.kasa`). Sırlar yalnız Keychain'de (`ofis.*`); YAML'da yalnız sırrın adı.
- **Görev:** Composer → `gorev.olustur` ("Kime" bir çalışansa, GM'siz) ya da `gm.planla` (yetenek rotası 0 token,
  belirsiz işte GM Haiku planı) → kuyruk (çalışan 1, sağlayıcı 1, genel 3, depo başına tek yazar) → adaptör (`claude` SDK / `codex exec --json` / `agy -p`) → normalize olay akışı →
  dış etkili araç çağrısında **kalkan** onay kartı → rapor + yerel commit.
- **Güvenlik:** kalkan (dış eylem kemeri), kayıt modu (ekran kaydında gerçek ad yok), redaksiyon, onay bandı
  (YAML gevşetmesi onaysız uygulanmaz), OAuth token okunmaz, bypass bayrakları yasak.
- **Test:** güncel sayı: `CLAUDE.md` Son durum; hepsi ağsız (sahte CLI + sahte HTTP). Gerçek CLI/ağ kanıtı otomatik kapıya girmez.
- **Kapılar:** `pnpm typecheck → pnpm lint → pnpm test → pnpm build`.

## 2. Kavram sözlüğü

| Terim | Anlam | Kod |
|---|---|---|
| **Kurum** | Proje/çalışanın organizasyonu. `meanval` ve `kisisel` zorunlu. Kurum başına Coolify/Telegram/kota; müşteri finansı yalnız Meanval | `host/src/kurum/`, `v4-tasarim.md` §26 |
| **Proje** | Yerel klasör ya da uzak GitHub repo; bir **sorumlusu** var. Yaşam: `aktif` (masa), `gecici` (pod, `geciciBitis`), `beklemede` (kanepe, 0 maliyet), `arsiv`. Öneri motoru (token'sız, 6 saatte bir) önerir, kendiliğinden uygulamaz | `host/src/yasam/` |
| **Çalışan** | Sağlayıcı + model + hesap + erişim profili (`tam`/`salt-okunur`/`aracsiz`). `tur: rol` (ana ofiste sabit) ya da proje sorumlusu (projeyle taşınır). Görev = `cwd` proje kökü, taze headless koşu | plan §4.2, §15 |
| **GM** | Genel Müdür: araçsız Claude Haiku; belirsiz isteği 1-4 adımlı JSON plana böler. "Kime" ya da yetenek seçiliyse çağrılmaz (0 token) | `orkestrasyon/router.ts`, `plan.ts` |
| **Görev / adım / koşu** | Görev = kullanıcının isteği; adım = zincirdeki iş; koşu = bir sağlayıcı sürecinin tek çalıştırması (`run`). Zincirde önceki rapor ≤4000 karakter, `<onceki-rapor guvenilmez="evet">` içinde | `orkestrasyon/` |
| **Kalkan** | Yalnız dış eylemler için kemer: `git.push deploy yayin mesaj odeme db.canli silme.kalici uzak.kabuk mcp.dis`. Kart: İzin ver / Reddet, süresiz bekler | `host/src/kalkan/` |
| **Git kapısı** | Üç sağlayıcıda ortak git kancaları `kanca.onayIste` (rol `kanca`) ile host'a sorar; atıf taraması `run.attribution_hit` | `host/src/git/` |
| **Onay bandı** | `ofis.yaml` dışarıdan değişip kalkanı gevşetir / yetki genişletir / sır hedefi, kanal, kişisel modül, gizlilik ya da proje kurumunun kritik sınırını değiştirirse görünen bant; onaysız uygulanmaz | `config/onayBandi.ts` |
| **Kayıt modu** | Ekran kaydı gizliliği: host'ta kalıcı bayrak + `modRev`. Açıkken gövde boşaltılır, adlar takma ada çevrilir, Kişisel sekmesi kurulmaz. Okunamazsa AÇIK başlar | `host/src/cikis/`, `contracts/src/sunum.ts` |
| **Redaksiyon** | Anahtar/token/JWT/`KEY=değer` süzme; girişte prompt, olay yazımında, çıkışta | `contracts/src/redact.ts` |
| **Kasa** | `kisisel.db`: ilaç, abonelik, takvim önbelleği, notlar, kişisel finans. Anahtar yoksa kilitli (fail-closed). Sağlık verisi AI'ya gitmez | `host/src/kisisel/` |
| **İş Kabul (intake)** | "Yeni iş aldım": araçsız Haiku sohbeti ya da modelsiz form → taslak → önizleme (revizyon/hash'e bağlı onay) → showcase CRM kaydı → isteğe bağlı proje iskeleti | `host/src/intake/`, `showcase/` |
| **Showcase** | Ayrı depo `crm-vitrin` (meanval.com + admin/CRM). Ofis ikinci müşteri/ödeme tablosu açmaz; CRM'in sahibi showcase | `host/src/showcase/` |
| **Finans / Vade** | AI'sız 7/30 günlük ödeme ve hizmet vadeleri; günlük özet host üretir | `finans/`, `vade/`, `ozet/` |
| **Rutin** | `{her: gun|hafta|ay, saat, gunu}`; 60 sn tik; kaçanlar tek telafi kaydı | `rutinler/`, `zamanlayici/` |
| **Bağlantılar** | Sekme: Telefon PIN'i ve Coolify token'ları aktif; bot token'ı ve Telegram sohbet eşleme kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı). Terminalsiz Coolify token'larını terminalsiz Keychain'e yazar; renderer'a yalnız var/yok, bot adı, sohbet `••son4` döner | `host/src/baglanti/`, `contracts/src/baglanti.ts`, `renderer/sekmeler/Baglantilar.tsx` |
| **PIN oturumu** | Telefon PIN'i (Meanval Cep ile ortak). Telegram kolu kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı); eski: `/giris <PIN>` ile açılan oturum: serbest metin GM görevi olur, `/calistir` sınırsız, onay kartları düğmeyle karara bağlanır. PIN scrypt özeti Keychain `ofis.telegram.pin` | `host/src/telegram/{pin,oturum,yetkili}.ts` |
| **Onay jetonu** | (Telegram kolu kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı)) Telefona düşen onay düğmesinin tek kullanımlık, 10 dk geçerli jetonu; oturum kapalıyken ya da kayıt modunda karar uygulanmaz | `host/src/telegram/{onayJetonu,onayKoprusu,onayKartlari}.ts` |
| **Outbox / Teslim** | Kalıcı giden bildirim kuyruğu (`telegram`, `mac`); "gönderildi ≠ görüldü", exactly-once yok | `outbox/`, `bildirim/` |
| **Bildirim politikası** | Hangi olay türü hangi kanala gider; kabul `configHash` + `policy_revision`'a bağlı | `contracts/src/politika.ts` |
| **ÇALIŞTIR** | AI'sız proje çalıştırma: profil algıla → port → süreç → sağlık; uzakta önce klon | `calistir/`, `surec/` |
| **Şu An** | Tek ekran: çalışan → sağlayıcı/model/hesap → araç → uygulama/port, Coolify, kota; bilinmeyen tahmin edilmez | `simdi/` |
| **Hesap / kota** | Resmi CLI login, OAuth token okunmaz; limitte otomatik hesap/sağlayıcı değişimi YOK; tavanlar `ofisDur`, `tasarrufEsigi`, `gunlukTavanUsd` | `hesaplar/`, `orkestrasyon/{kota,tavan}.ts` |
| **Yetenek kaydı** | Yetenek "hazır" olmak için probe ister (görsel→Codex, web→agy, Coolify/GA4/Figma→Claude) | `host/src/yetenek/` |
| **Envanter** | GitHub repo + katkı envanteri: `gh` ile salt-okuma, 6 saatte bir senkron, sıfır AI token; yerel projelerle eşleme kartları | `host/src/github/` |
| **Ortamlar** | Coolify panelleri (salt-okuma + kartlı yazma), MCP envanteri (araç çağırmadan stdio yoklaması) ve yapılandırma hijyeni uyarıları | `host/src/ortamlar/{coolify,mcp-envanter,hijyen}/` |
| **Artefakt** | Koşu sonrası yalnız izinli çıktı köklerinden toplanan dosyalar (görsel, belge...); `artifact` tablosu | `host/src/artifacts/` |
| **Worktree** | İsteğe bağlı (`worktree: true`): tam erişimli koşu `ofis/kosu-<runId>` dalında ayrı `git worktree`'de çalışır; otomatik birleştirme/push yok | `host/src/baslat/worktree.ts` |
| **Demo adaptörü** | Süreç başlatmayan, 0 token'lı sahte sağlayıcı (`demo`); demo görevleri ve ortak katman testleri | `host/src/adapters/demo/` |

## 3. Depo haritası

pnpm 12 workspace (`apps/*`, `packages/*`, `tools/*`). Node `>=24 <25`, TS ~6.0, zod 4,
vitest 5, eslint 10, vite 8. Tüm paketlerde `exports` koşulu `@ofis/kaynak` → `./src/index.ts` (build'siz kaynak).

| Paket | Sorumluluk | Ana dosyalar |
|---|---|---|
| `packages/contracts` (`@ofis/contracts`) | TEK doğruluk kaynağı: zod şemaları, RPC, olaylar, YAML şeması, redaksiyon, kayıt modu sunumu | `src/rpc.ts` (`SONUC_SOZLESMELERI`; `MetodSemasi` listesi `rpcMetot.ts`'te, `rpc.ts` yeniden dışa aktarır), `baglanti.ts`, `olaylar.ts`, `ofisYaml.ts`, `ofisYamlKurallar.ts`, `redact.ts`, `sunum.ts`, `politika.ts` |
| `packages/host` (`@ofis/host`) | Tüm iş mantığı; tek dosya `host.mjs` (esbuild) | `src/main.ts`, `baslat/index.ts` (kompozisyon), `ipc/sunucu.ts`, `db.ts`, `migrations/`, `olayYazici.ts`, `adapters/`, `orkestrasyon/`, `kalkan/`, `config/`, `telegram/`, `baglanti/`, `kisisel/` |
| `packages/yerlesim` | Saf deterministik yerleşim (three'siz): bina, oda, yer, kapı, navGraph | `src/layout.ts`, `girdi.ts`, `cozum.ts`, `kanatlar.ts`, `kat.ts`, `navGraph.ts` |
| `packages/sahne-model` | Olay → görsel durum, yönetmen (balon/teslim zamanlaması), yürüyüş, demo | `src/model.ts`, `yonetmen.ts`, `gorsel.ts`, `balon.ts`, `ziyaretci.ts` |
| `apps/desktop` (`@ofis/desktop`) | Electron main/preload/renderer + 3B sahne | `src/main/{index,hostVekili,hostBaslatici,kopru,kopruDogrulama}.ts`, `src/preload/index.ts`, `src/ortak/{kopru,csp}.ts`, `src/renderer/{Uygulama.tsx,durum/,sekmeler/,sahne/}` |
| `tools/sahte-cli` | Sahte `claude`/`codex`/`agy`: JSONL senaryo oynatır; testler sıfır kota | `bin/sahte.mjs`, `senaryolar/*.jsonl`, `README.md` |
| `tools/ofis-mac` | Swift EventKit takvim yardımcısı (pnpm paketi değil) | `Sources/ofis-mac/main.swift` |

Bağımlılık: `yerlesim → contracts`; `sahne-model → contracts, yerlesim`; `host → contracts`;
`desktop → contracts, sahne-model, yerlesim` (+ dev/paket derlemesinde host). **host ↔ desktop arasında kod
bağımlılığı yoktur**; konuşma yalnız soket RPC'si. Main host paketini import etmez (`node:sqlite` yüklenmesin).

Renderer sekmeleri (`Uygulama.tsx` `SEKMELER` sırası): İş Kabul, Finans, Vadeler, Kişisel, Kurum eşleme,
Teslim, Projeler, Kim ne yapabilir, Canlı akış, Görevler, Şu An, Ortamlar, Hesaplar, Rutinler, Bağlantılar
(alt bileşenler `sekmeler/baglantilar/`; kayıt modunda kapalı). Sekme dışı:
`Composer`, `KotaCubugu`, `YapilandirmaOnayi`/`YapilandirmaUyarisi`, `SahneKatmani` (3B arka plan).

## 4. Mimari — süreçler ve dış dünya

Genel mimari diyagramı ve soru→dosya tablosu: `docs/harita/README.md`. Özet: renderer → preload → ince main →
Unix soketi → host; host orkestra/GM, kalkan, config yükleyici, outbox ve kişisel kasa servislerini taşır; sağlayıcı
adaptörleri (Claude SDK, `codex exec --json`, `agy -p`) MCP'lere ve git kancası ile host'a bağlanır.

- **Main:** `ofis.yaml` okumaz, iş mantığı yok; `runtime.json` (login kabuğundan `node claude codex agy pnpm
  npm git gh docker` yolları) ile host'u `spawn(...,{detached:true}).unref()` başlatır. Bağlanamazsa 5 sn dener,
  kopunca üstel geri çekilme (250 ms → 10 sn). İstek 30 sn zaman aşımı, satır ≤1 MB.
- **Host tek örnek:** soket bind + `host.pid` + `host.kilit`. El sıkışma: istemci `{protocolVersion, token, rol}`
  → host `{protocolVersion, hostVersion, ok}`; `host.token` 32 bayt 0600. `hostVersion` giriş dosyasının sha256 özeti; uyuşmazlıkta host kendiliğinden
  yenilenmez (koşular kesilmesin), main yalnız bildirim verir.
- **Host ömrü:** pencere kapansa da koşular sürer; 10 dk istemci yok + aktif koşu/uygulama/rutin/outbox yoksa
  kapanır. Çökmede yarım koşular `interrupted`, çalışan uygulamalar pid + başlangıç zamanıyla yeniden sahiplenilir.
- **Ağ:** host'ta tek `fetch` sarmalayıcısı (`host/src/ag/`); izinli hedefler showcase, Coolify,
  api.telegram.org, Google OAuth/Calendar, loopback. Ham `fetch/http` lint ile yasak.
- **Kompozisyon** (`baslat/index.ts`): kasa → M3 (kalkan/git) → adaptörler → ağ/showcase/finans → intake →
  bildirim + kişisel → projeler → orkestra → GM. Her servis "kur + RPC kaydı" ve "baslat" olarak iki fazlı;
  kapalı servis sıfır iş yapar. Kapanış `DurdurmaYigini` ile ters sırada.
- **Ad alanları:** üretim veri `~/Library/Application Support/MeanvalOfis/`, YAML `~/MeanvalOfis/ofis.yaml`,
  Keychain `ofis.*`; geliştirme `MeanvalOfis-gelistirme`, `~/MeanvalOfis-gelistirme/ofis.yaml`, `ofis.dev.*`.

## 5. Veri modeli

Üç katman (§1): niyet `ofis.yaml`, çalışma anı `ofis.db`, kişisel `kisisel.db`. Tablo/kolon listeleri, ER
diyagramları, göç sırası ve YAML ağacı burada tekrarlanmaz; haritadadır.

### 5.1 ofis.db (çalışma anı)

Tablolar, göçler, ER, indeksler ve yeni tablo ekleme adımları: `docs/harita/veri-ofis-db.md`. Durum enum'ları
(`task.status`, `run.status`, `sensitivity` vb.): `docs/harita/durumlar.md`.

Neden böyle: FK azdır; çoğu bağ YAML kimliğine metin referanstır (`project_id`, `employee_id`, `account_id`,
`org_id`, `routine_id`), çünkü niyet YAML'da sıcak değişir ve DB satırı geçmiş kaydı olarak kalır. Zamanlar epoch ms.
`event.id` AUTOINCREMENT abonelik imlecidir (kopmada kaldığı yerden okunur); `notification_outbox` `UNIQUE(channel,dedupe_key)`
ile çift bildirimi engeller ve hassas olay yalnız `{kimlik: ref_id}` taşır (CHECK); `kayit_modu` tekil satırdır.

### 5.2 kisisel.db (şifreli kasa)

Tablolar, şifreli alanlar ve ER: `docs/harita/veri-kisisel.md` § 1–2.

Neden böyle: `*_enc` BLOB'lar alan düzeyinde AES-256-GCM'dir; AAD = `{tablo, sütun, id}` olduğundan şifreli değer başka
satıra/sütuna taşınınca çözülmez. Düz sütunlar yalnız sorgu içindir. Anahtar Keychain `ofis.kasa`'dadır;
`kasa_dogrulama` satırı anahtarı doğrular. Kasanın kendi `user_version`'ı vardır (ofis.db numaralarıyla karışmaz).
ofis.db ile arasında atomik transaction yoktur: idempotentlik + outbox `dedupe_key` ile tutarlılık sağlanır.
Sağlık sınıfı kayıt görevlere bağlanamaz (CHECK); `action_token` tek koşullu UPDATE ile tüketilir.

### 5.3 ofis.yaml (`surum: 4`)

Anahtar ağacı ve ilişkiler: `docs/harita/veri-kisisel.md` § 4; şema `packages/contracts/src/ofisYaml.ts`.

Kurallar: her düğüm `strictObject` (bilinmeyen anahtar reddedilir); çapraz kurallar `ofisYamlKurallar.ts`.
`meanval` ve `kisisel` kurumları zorunlu ve arşivlenemez, `kisisel` prestijli olamaz. Çalışan kimliği, sorumlusu
tanımlı bir proje kimliğiyle çakışamaz; `crm.kaynak` `meanval` kurumundaki bir proje olmalı. Sırlar YAML'da yalnız
Keychain adı olarak durur (`sir` alanları).

### 5.4 Keychain

Servis adları tablosu: `docs/harita/veri-kisisel.md` § 5 (geliştirmede `ofis.dev.*`).
Okuyucu `host/src/baslat/keychain.ts` yalnız `^ofis\.` adlarını okur; sağlayıcı OAuth öğelerine erişmez.
Yazıcı (`baglanti/sirYazici.ts`) yalnız `ofis.telegram.*` ve `ofis.coolify.*` adlarına yazar (§8).
Git push sistem `osxkeychain` helper'ı ile (uygulama okumaz).

## 6. Akışlar

Adım adım akış izleri (görev yaşam döngüsü, onay bandı, uzaktan komut, rutin, bildirim): `docs/harita/akislar.md`
ve host için `docs/harita/host.md` § Akış izleri. Bu bölüm yalnız tasarım gerekçelerini taşır.

### 6.1 Görev yaşam döngüsü

Akış: Composer → `gorev.olustur` / `gm.planla` → kuyruk → adaptör → normalize olay akışı → kalkan kartı → rapor
(izler: `docs/harita/akislar.md`; durumlar: `docs/harita/durumlar.md`).

Neden böyle: kuyruk sınırları (çalışan 1, sağlayıcı 1 — Claude tasarruf altında 2 —, genel 3, depo başına tek yazan
koşu) `orkestrasyon/kuyruk.ts`'tedir. Onay beklerken koşu sağlayıcı yuvasını bırakır ama depo kilidini tutar. Koşu
öncesi git anlık görüntüsü alınır; ham çıktı `raw.jsonl`'dir ve `ortak/normalizer.ts` ortak `KosuOlayi`'na çevirir,
böylece üç sağlayıcı aynı olay akışını üretir. `rate_limit`'te aynı hesapla en çok 2 yeniden deneme; otomatik
hesap değişimi yoktur (sert kısıt). Kopma sonrası `onay.liste | eylem.liste | gorev.liste` ile uzlaştırılır.
Koşu bittiğinde dışa dönük reddedilen eylemler `eylem.onerildi` kartına döner; `eylem.yurut` yalnız UI'den.

### 6.2 Yapılandırma değişikliği → onay bandı

Akış: `docs/harita/akislar.md`. Neden böyle: `ofis.yaml` dışarıdan (editör, ajan) düzenlenebildiği için geçersiz
dosya son onaylı anlık görüntüyü bozmaz; serbest alanlar sıcak yüklenir, riskli farklar (kalkan gevşetme, yetki
genişletme, sır hedefi, kanal, kişisel modül, gizlilik, kurum sınırı) `config.onayBekliyor` ile tek tık onay
bekler ve onaylanana dek eski değer sürer. Uygulama yazarken `config/yazici.ts` yorumları koruyarak atomik yazar.
Main YAML okumaz; renderer `config.yenidenYukle` / `config.kalkanOnayla` ile konuşur.

### 6.3 Telegram komut akışı (gelen)

> Kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı: `docs/harita/cep.md`). Kod duruyor, geliştirilmiyor.

Güvenlik tasarımı (adım akışı: `docs/harita/akislar.md`): özel sohbet + `chat.id`/`from.id` allowlist, TTL 120 sn,
hız sınırı, iletilmiş mesaj reddi; `update_id` imleci yürütmeden önce kalıcı yazılır (çift yürütme olmaz).
Oturumsuz yalnız `/durum` ve beyaz listeli `/çalıştır <proje>`; `/giris <PIN>` mesajı ilk iş silinir, PIN scrypt
özetiyle doğrulanır, 5 yanlışta 15 dk kilit (host yeniden başlasa da kalır). Oturum boşta 12 saat, en çok 24 saat;
host/bot/sohbet/PIN değişince kapanır. Kartlar tek kullanımlık 10 dk jetonlu düğmelerle karara bağlanır; Telegram
Coolify kartı açamaz. Kayıt modunda kart ayrıntısı gizli, karar uygulanmaz. Giden yön: olay → `outbox/politika.ts`
(kabul edilmemiş tür gitmez) → `notification_outbox` → istemci.

### 6.3b Gömülü Claude terminali (27 Kas 2026)

Etkileşimli masaüstü işi SDK görevi yerine gerçek `claude` CLI'sinde, Görevler'deki xterm panelinde yürür. Akış: soru
kutusu → `terminal.secim` (yan etkisiz, açık seçim sıfır token) → `terminal.baslat` → host kabuksuz `claude` PTY'si →
oturuma özel kancalar (kalkan/sahne olguları) → xterm. Neden böyle: Kullanıcı CLI'nin kendi izin ve onay diyaloglarını
görür; bypass bayrağı yoktur ve tüm onaylar terminalde yanıtlanır (kart karar veremez). 28 Kas'tan beri elle verilen
iş (Mac'te Kime = GM ya da Claude çalışanı, Cep'te bayrak açıkken) `terminal.isVer` ile aynı klasördeki canlı terminale
yazılır ya da yenisini açar. Güvenlik modeli: `bypassPermissions` (Kullanıcı izni, 28 Kas) + oturum ayarında geniş allow; kalkan kancası yalnız dar
kümeyi (ödeme, kalıcı silme, canlı DB, çalışma kökü dışına yazma, Chrome) sorar, kesin retler (veri dizini, kasa,
atıf) sürer. Coolify MCP sırsız `mcp.json` + Keychain'den okuyan sarıcıyla bağlanır; token diske, argv'ye ve PTY
ortamına girmez. Kayıt modunda perde kapanır,
terminal baytı, prompt ve başlık DB, olay günlüğü, Cep ve loga yazılmaz. Finans, rutin, Cep ve zincir işleri SDK
hattında kalır. Ayrıntı, güvenlik modeli ve bilinen sınırlar: `docs/harita/terminal.md`.

### 6.4 Diğer kısa akışlar

İş Kabul, Coolify yazma, rutin ve Mac bildirimi izleri `docs/harita/akislar.md`'dedir. Tasarım notları: İş Kabul
maskesi (`intake/maske.ts`) tutar/hizmet bilgisini sağlayıcı isteminden ayırır, fiyata dahil kararı yalnız formdan
gelir; Coolify yazma yalnız `ui` rolünün `coolify.yazmaKarar`'ıyla yapılır; Mac bildirimi renderer'a iletilmez.

## 7. RPC ve olay sözleşmesi

Protokol: satır çerçeveli JSON, `{v:1,id,method,params}` → `{id,ok,result|hata,modRev}`. Roller `ui`, `kanca`.
Metot aileleri (`contracts/src/rpcMetot.ts` `MetodSemasi`; `rpc.ts` yeniden dışa aktarır, sonuç şemaları `SONUC_SOZLESMELERI`): çekirdek (`ofis.durum`, `ofis.yetenekler`, `olay.abone`,
`kayitModu.ayarla`, `kanca.onayIste`) · görev (`gm.*`, `gorev.*`, `kosu.*`, `calisan.*`) · onay (`onay.*`, `eylem.*`) · proje
(`proje.*`, `kurum.*`, `ipucu.yanitla`) · `calistir.*`, `repo.klonlaCalistir` · `hesap.*` · `ortam.yenile`, `coolify.*` · `rutin.*` ·
`intake.*` · `finans.yenile`, `envanter.*` · `yetenek.*`, `simdi.durum`, `sahne.yerlesim` · `bildirim.*` ·
`config.*` · `baglanti.*` (`durum`, `telegramBotYaz`, `telegramEslemeBaslat|Durum|Iptal`, `telegramPinAyarla`, `coolifyYaz`, `sirSil`; kayıt modunda kapalı) · kişisel (`KISISEL_METOTLAR`, kayıt modunda süzülür): `vade.*`, `abonelik.*`, `hatirlatma.*`,
`kisisel.ozet`, `takvim.*`, `google.*`, `kfinans.*`, `not.*`.
Renderer'ın çağıramadığı metotlar: `YALNIZ_MAIN_METOTLARI` (`apps/desktop/src/main/kopruDogrulama.ts`).
Olaylar `contracts/src/olaylar.ts`: koşu olayları (`KOSU_OLAY_TURLERI`) + ofis olayları (`gorev.*`, `adim.*`,
`onay.*`, `eylem.*`, `intake.*`, `config.*`, `notification.*`, `telegram.komut`, `kayitModu.degisti`...).
Tek olay kapısı `host/src/olayYazici.ts`: şema doğrula → kişisel sınıflı olayı opak kimliğe indir → `redactDerin`
→ 50 ms toplu transaction → commit sonrası yayın.

## 8. Güvenlik modeli ve pazarlıksız kurallar

| Kural | Nasıl uygulanıyor |
|---|---|
| Bypass bayrakları yok | `--dangerously-skip-permissions`, `bypassPermissions`, `--dangerously-bypass-approvals-and-sandbox` hiçbir yerde; Claude `canUseTool` + PreToolUse (`adapters/claude/onay.ts`); üç sağlayıcıda da koşuya özel git kancası (`adapters/ortak/kancaOrtami.ts`) |
| Kalkan | Dış eylem türleri kart ister; varsayılan yetki `tam`, kemer yalnız dış etkide. "Reddedildi → kart → host yürütür" deseni |
| Sırlar | Yalnız Keychain (`ofis.*`); YAML'da yalnız ad. Renderer'a sır dönmez. Host ortamı sır ve `OFIS_/ELECTRON_/DYLD_/NODE_OPTIONS` süzer (`hostBaslatici.ts`) |
| OAuth token okunmaz | Sağlayıcı girişi kullanıcının kendi terminalinde `.command` ile (`hesapTerminali.ts`); uygulama token'a dokunmaz |
| Limitte otomatik değişim yok | Bekle ya da elle değiştir; `orkestrasyon/kota.ts` |
| Kayıt modu | Host'ta kalıcı, fail-closed; `sunum()` + sözlük + gövde boşaltma; tray/başlık sabit "Ofis"; eski `modRev`'li yanıt atılır |
| Finans/sağlık yerel | `finans` hassasiyetli görev `gorev.olustur` ile açılamaz; sağlık sınıfı veri AI prompt'una, log'a, outbox payload'ına girmez; kanarya testleri |
| Renderer güvenilmez | sandbox, contextIsolation, CSP `script-src 'self'`, `executeJavaScript` yok, gezinme kilidi, webview yasak, dış URL yalnız Google OAuth + host'un onayladığı https proje adresi |
| Soket | 0600, UID + üst dizin doğrulama (`elSikisma.ts`), token'sız bağlantı kapanır, satır ≤1 MB |
| Atıf yasağı | Commit/PR/tag'de Claude/Anthropic/AI atfı yok, `--no-verify` yok; host `atif.ts` push'ta tarar |
| Ağ | Tek `fetch` sarmalayıcısı, izinli hedef listesi; telemetri yok |
| Bağlantılar / Keychain yazımı | Renderer'a sır dönmez (var/yok, bot adı, `••son4`). Yazım: ad allowlist (`ofis.telegram.*`, `ofis.coolify.*`) + katı değer deseni + `security -i` stdin + geri okuma doğrulaması (`baglanti/sirYazici.ts`) |
| Kalkanı kapatma | `kalkan: kapali` yazmak onay bandında `kalkan_gevsetme` kartı ister; onaysız uygulanmaz |
| Ajan MCP yetkisi | agy `allow: ['mcp(*)']` yalnız kalkan kapalı + `erisim: tam` çalışanda (`agy/ayarlar.ts`); Claude çalışanları kullanıcı kapsamı MCP'lerini görür (`settingSources: ['user','project']`, `adapters/claude/profil.ts`); Codex/agy MCP tanımları kullanıcının kendi yapılandırmasında |
| Telefon PIN oturumu (Telegram kolu kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı)) | scrypt özet, 5 yanlış/15 dk kilit, boşta 12 sa / en çok 24 sa, tek kullanımlık onay jetonu (§6.3) |
| Uzaktan çalıştırma | Beyaz liste varsayılan red, `uzaktanGuvenli` profil; diğerleri masaüstü kartı |

Kabul edilmiş kalıntı risk: tam yetkili ajan kasayı okuyabilir (`v4-tasarim.md` §28).

## 9. Kod konvansiyonları

- TypeScript 6 strict, ESM NodeNext; göreli importlar `.js` uzantılı. `any` yok. zod 4.
- Dosya ≤ 400 satır; büyüyen modül bölünür (ör. `baslat/` dosya başına katman).
- Kimlikler ASCII Türkçe (`kopru`, `yasam`, `onayBandi`); yorumlar kısa Türkçe. DB sütunları İngilizce kalmıştır.
- `executeJavaScript` yok; ham `fetch/http` yok (lint); main'de iş mantığı yok.
- Renderer RPC yanıtını her zaman zod şemasıyla doğrular: `RpcIstemcisi.cagir(method, params, Sema)`.
- Sır/kişisel veri çıkan her yüzey `redact()` + `sunum()` + gizlilik sınıfı kapısından geçer.

## 10. Kapılar ve test stratejisi

```bash
pnpm typecheck    # tsc -p tsconfig.json && pnpm -r run typecheck  (desktop: tsconfig.json + tsconfig.renderer.json)
pnpm lint         # eslint .
pnpm test         # vitest run, ağsız
pnpm build        # pnpm -r run build
pnpm --filter @ofis/host test -- test/senaryo     # tek paket / dizin
pnpm exec eslint <yol>                             # dar lint
pnpm --filter @ofis/desktop dev                    # geliştirme
pnpm paket                                         # ad-hoc imzalı apps/desktop/release/mac-arm64/MeanvalOfis.app
```

- Vitest: kök `vitest.config.ts` projects; paketler `vitest.ortak.ts` `paketYapilandirmasi()` (node ortamı,
  20 sn zaman aşımı, koşul `@ofis/kaynak`); desktop renderer testleri jsdom, `test/kurulum.ts`.
- Dağılım (önceki sayım, toplam 379 dosya): host 227 dosya, desktop 106, contracts 11, yerlesim 9 (snapshot), sahne-model 7, sahte-cli 2.
- Sahteler: `tools/sahte-cli` (`SAHTE_SENARYO`, `SAHTE_ARGV_DOSYASI`, `SAHTE_KANARYA`...),
  `packages/host/test/telegram/sahteTelegram.ts`, `test/entegrasyon/yardimci.ts` (gerçek host + Unix soketi, ağsız),
  `test/orkestrasyon/yardimci.ts` (`SahteAdaptor`), fixture'lar `fixtures/providers/`.
- Senaryo testleri: `packages/host/test/senaryo/*.test.ts`, `apps/desktop/test/senaryo/`. Yöntem: önce kırmızı test, sonra düzeltme. Öncelik P0 sızıntı / onaysız dış eylem.
- Gerçek kanıt (gerçek CLI, gerçek hesap) otomatik kapıya girmez; elle doğrulanır.

## 11. Bir değişiklik yaparken nereden başlanır

**Yeni RPC metodu**
1. `packages/contracts/src/rpcMetot.ts`: `MetodSemasi`'na metot adı (aile listesi ayrı dosyadaysa ör. `baglanti.ts` `BAGLANTI_METOTLARI`, buraya yayılır); params
   şeması contracts'taki alan dosyasında (ör. `plan.ts`, `gorev.ts`), sonuç şeması `SONUC_SOZLESMELERI`.
   Kişisel veriyse `KISISEL_METOTLAR`.
2. Host: ilgili `packages/host/src/<alan>/rpc.ts` içinde `sunucu.metotKaydet`; kayıt satırı `baslat/<katman>.ts`.
3. Renderer: `RpcIstemcisi.cagir('alan.metot', params, SonucSemasi)`. Main/preload'a dokunma (metot adı
   `MetodSemasi`'ndan otomatik izinli); renderer'a kapalı olacaksa `YALNIZ_MAIN_METOTLARI`.
4. Test: contracts şema testi + host `test/<alan>/` + kayıt modunda çıkış davranışı.

**Yeni sekme**
1. `apps/desktop/src/renderer/sekmeler/<Ad>.tsx` (≤400 satır; alt bileşenler `sekmeler/<ad>/`).
2. `Uygulama.tsx`: `SekmeId`, `SEKMELER`, render dalı. Kayıt modunda ne çizileceğine karar ver
   (`kayitModu !== false` → nötr/gizli; kişisel içerik hiç kurulmaz).
3. Veri `durum/baglam.tsx` kancalarıyla (`useOfis`, `useVeri`, `useOlaySurumu`); test `apps/desktop/test/renderer/`.

**Yeni YAML alanı (+ onay bandı)**
1. `packages/contracts/src/ofisYaml.ts` (strictObject; varsayılan değer) ve gerekiyorsa `ofisYamlKurallar.ts`.
2. Güvenliği gevşetebiliyorsa `packages/host/src/config/onayBandi.ts` sınıflandırmasına ekle (serbest değil, onay gerekli).
3. Tüketen servis `ConfigYukleyici` anlık görüntüsünü okur; sıcak yüklenebilirliği düşün.
4. `docs/kurulum.md` §5'i güncelle; test `packages/host/test/config/`.

**Yeni migration**
- ofis.db: `packages/host/src/migrations/0NN_<ad>.ts` + `migrations/index.ts` listesine ekle (`user_version` +1).
  Var olan sürümü değiştirme; koşullu ALTER kullan (bkz. 008). Not: 007 `orkestrasyon/goc.ts`'te.
- kisisel.db: `kisisel/kasa.ts` `KASA_MIGRATIONLARI` (ayrı numaralandırma); içerik `veri_enc` içine, AAD kuralı.
- Testte açılış migration'ı + eski DB'den yükseltme.

**Yeni adaptör özelliği (claude/codex/agy)**
1. Sözleşme `adapters/ortak/sozlesme.ts` (`Adaptor.baslat(KosuTanimi, yay)`, `yokla`).
2. Sağlayıcıya özgü kod `adapters/<saglayici>/` (argüman/ayar: agy için `agy/ayarlar.ts`), çıktı
   `ortak/normalizer.ts` ile ortak olaya. Dış etkili araç kalkandan geçmeli (`kalkan/karar.ts`).
3. Sağlayıcı tablosu `host/src/saglayicilar.ts`; yetenek probe'u `yetenek/`.
4. Sahte CLI senaryosu `tools/sahte-cli/senaryolar/*.jsonl` + `test/adapters/<saglayici>/`.

**Diğer hızlı yönlendirme:** oda/bina düzeni `packages/yerlesim` (snapshot'ı bilinçli güncelle) · karakter
durumu/balon `packages/sahne-model` · 3B nesne `renderer/sahne/kur/*` (bütçe `sahne/mantik/sabitler.ts`: çizim
≤80, üçgen ≤150k, etiket ≤40, p95 ≤16,7 ms) · CSP/pencere `src/ortak/csp.ts`, `main/index.ts`, `gezinmeKilidi.ts` ·
yeni köprü kanalı (kaçın; RPC kullan) `src/ortak/kopru.ts` `KANALLAR` + preload + `main/kopru.ts`.

## 12. Bilinen tuzaklar

- **Çalışma ağacı yarım iş içerebilir.** Esas için `git show HEAD:<yol>`; aynı dosyaya iki yazar dokunmaz.
- **Host sürüm uyuşmazlığı:** host kodu değişince detached eski host yaşamaya devam eder; main yalnız bir kez
  bildirir, otomatik yeniden başlatmaz. Geliştirirken eski host sürecini (`host.pid`) elle durdur.
- **Migration numaraları:** ofis.db 007 `orkestrasyon/goc.ts`'te; kasa migration'ları ayrı sayılır (kasa 7 ≠ ofis 7);
  iki tembel ALTER migration dışında.
- **YAML strict:** bilinmeyen anahtar tüm dosyayı geçersiz yapar → son onaylı görüntü sürer, uyarı çıkar.
- **Main host'u import etmez** (`node:sqlite` Electron'da yüklenmesin); `main/yollar.ts` host `yollar.ts` ile
  birebir tutulur (eşlik testi `test/yollar.test.ts`). Soket yolu ≥104 bayt ise `/tmp/meanval-ofis-<uid>/` yedeği.
- **CSP:** satır içi `style=` takılır, CSSOM ataması kullan; build'de `<meta>` CSP (file:// başlık almaz).
- **Preload** Vite ile tek CJS, `emptyOutDir:false` (tsc aynı klasöre `dogrulama.js` yazar).
- **`@ofis/kaynak` koşulu:** workspace paketleri kaynaktan çözülür; bayat `dist` testleri yanıltmaz ama paket
  derlemesi `packages/host/dist/paket` ister.
- **Paketleme:** `tools/ofis-mac` `swift build` bozuk, `swiftc` yedeği; ad-hoc imza her `pnpm paket`'te TCC
  izinlerini (Takvim/Bildirim) sıfırlar.
- **Kayıt modu:** yeni çıkış yüzeyi eklerken `sunum()`'u atlamak sızıntıdır; tray/bildirim yalnız sabit etiket.
- **Kalkan "tam" varsayılanı** yetkiyi kısıtlamaz; yalnız dış eylemleri kemerler — "neden sormadı" sorusu
  için önce `kalkan/karar.ts` tür eşlemesine bak.
- **agy** kendi workspace'inde açılır; harici çağrıda repo kökü `--add-dir` ile verilmeli.

## 13. Kilometre taşları (özet)

M0 kanıt kapıları + host · M1 İş Kabul + Finans + Telegram (v4: M1a kurum, M1b ilaç/vade/kasa) · M2 GitHub +
pano + ÇALIŞTIR · M3 üç sağlayıcı · M4 3B odalar · M5 Şu An + Coolify · M6 GM + zincir · M7 yürüyüş/teslim ·
M8 görünüm · M9 yaşam önerileri · M10 ek hesaplar · M11 AI rutinleri · M12 tur/sinema · M13 genişlemeler
(Telegram gelen komut, Coolify yazma, worktree, Blender). v4 kişisel: MK1 takvim, MK2 notlar, MK3 kişisel finans,
MK4 iş ilanı (yer tutucu).

## 14. İlgili belgeler (okuma sırası)

1. `docs/harita/README.md` — kod haritası (soru→dosya; önce burası).
2. `CLAUDE.md` — stack, kurallar, kapılar (bağlayıcı).
3. `docs/kurulum.md` — kurulum, dev/paket, `ofis.yaml` §5, Keychain §6, veri dizinleri §7, ofis-mac §8.
4. `tools/sahte-cli/README.md` — sahte sağlayıcı senaryo biçimi.
