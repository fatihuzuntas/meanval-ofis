# Kurulum (macOS, Apple Silicon)

AI Ofis yalnız yerel çalışır: telemetri yok, sağlayıcı OAuth token'ı okunmaz ya da saklanmaz. Uygulamanın kendi sırları
macOS Keychain'dedir.

## 1. Önkoşullar

- macOS 26, arm64.
- Node 24 (`engines`: `>=24 <25`) sistem genelinde; host, Electron'dan bağımsız **sistem Node**'uyla çalışır.
- pnpm 12.21 (`packageManager`).
- Kullanacağın sağlayıcı CLI'ları kendi hesabınla girişli olmalı: `claude`, `codex`, `agy`. Uygulama bu girişlere dokunmaz.
- İsteğe bağlı: Xcode ya da çalışan Command Line Tools (yalnız `tools/ofis-mac` EventKit yardımcısı için, bkz. §7).

## 2. Kurulum ve kapılar

```bash
cd <repo-dizini>
pnpm install
pnpm typecheck     # tsc -p tsconfig.json && pnpm -r run typecheck
pnpm lint          # eslint .
pnpm test          # vitest run (ağsız; sahte CLI ve sahte HTTP)
pnpm build         # pnpm -r run build
```

Kapılar kırmızıysa uygulamayı çalıştırma. Tek paket için: `pnpm --filter @ofis/host test` (paketler: `@ofis/contracts`,
`@ofis/host`, `@ofis/desktop`, `@ofis/sahne-model`, `@ofis/yerlesim`, `@ofis/sahte-cli`).

## 3. Geliştirme kipinde çalıştırma

```bash
pnpm --filter @ofis/desktop dev
```

Host'u derler, main/preload'ı derler, Vite + Electron'u açar. Geliştirme kipi **ayrı bir ad alanı** kullanır; üretim
verine ve Keychain öğelerine dokunmaz (§6). Pencereyi kapatmak host'u kapatmaz (host ayrılmış süreçtir). Telegram kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı); geliştirme veri dizininde Telegram düğme dinleyicisi de varsayılan kapalıdır (aynı bot
token'ıyla iki dinleyici çakışır).

## 4. Paketleme (ad-hoc imzalı .app)

```bash
pnpm paket
```

Çıktı: `apps/desktop/release/` altında `MeanvalOfis.app` (ad-hoc imza, noter yok, dmg yok). `pnpm paket` `/Applications`'a kopyalamaz;
kurulumu aşağıdaki otomatik güncelleme yapar.
Host tek dosya (`host.mjs`) olarak, Claude Agent SDK ve gömülü ikilisiyle birlikte `Resources/host/` altına, asar dışına
konur. SDK `@ofis/host` bağımlılığından bulunamazsa `OFIS_SDK_KOKU=<içinde node_modules/@anthropic-ai/claude-agent-sdk
olan dizin>` verilir.

Bilinen sınır: ad-hoc imzada her yeniden paketleme macOS izinlerini (Takvim vb.) sıfırlar; Keychain öğeleri sorunsuz sürer.

### 4.1 /Applications'a otomatik kurulum

`tools/uygulama-guncelle.sh`, `main`'in son commit'ini `~/Library/Caches/MeanvalOfis/derleme` worktree'sinde paketler
(commit'lenmemiş değişiklikler girmez), uygulama açıksa kapatır, `/Applications/MeanvalOfis.app`'i yer değiştirerek
günceller ve yeniden açar; sonucu Mac bildirimiyle verir. Kayıt: `~/Library/Logs/MeanvalOfis/guncelle.log`.

- Elle: `pnpm uygulama-guncelle` (aynı commit kuruluysa da yeniden kurar). Tek koşu kilidi vardır.
- İsteğe bağlı otomatik tetik: kendi `post-commit`/`post-merge` kancana `tools/uygulama-guncelle.sh`'ı `main` dalında
  arka planda çalıştıran bir satır ekleyebilirsin; repo kanca göndermez. `OFIS_GUNCELLEME_KAPALI=1` doluysa o commit atlanır
  (kancanın bu değişkene bakması gerekir).
- Detached host kendiliğinden yeniden başlatılmaz; uygulama eski host uyarısını gösterir.
- Kararlı imza: login anahtar zincirinde "Meanval Ofis Yerel Imza" adlı güvenilir bir kod imzalama kimliği varsa betik
  paketi onunla yeniden imzalar ve macOS izinleri kurulumlar arasında korunur. Kimlik yoksa ad-hoc imza sürer. Kimliği
  kendin oluşturursun (Anahtar Zinciri Erişimi → Sertifika Yardımcısı → kod imzalama sertifikası).

## 5. `ofis.yaml`

Tek yapılandırma dosyası, `surum: 4`. Yorumlar ve sıra korunur; uygulama yalnız proje durumu gibi alanları yazarken dokunur.

| Ortam | Konum |
|---|---|
| Üretim (paketli) | `~/MeanvalOfis/ofis.yaml` |
| Geliştirme | `~/MeanvalOfis-gelistirme/ofis.yaml` |
| Elle | `OFIS_YAML=/yol/ofis.yaml` |

Dosya yoksa uygulama "yapılandırma yok" durumunda açılır.
Geçersiz bir düzenleme **son geçerli yapılandırmayı** korur ve satır numaralı hata gösterir. Kalkanı gevşeten, sır
gönderilen hedefi/kanalı değiştiren ya da kişisel modül açan değişiklikler onay bandına düşer; onaylanana kadar eski değer
geçerlidir. Geçerli tam örnek: `packages/host/test/fixtures/config/gecerli-v4.yaml`. Asgari başlangıç:

```yaml
surum: 4
ofis:
  ad: "Meanval Ofis"
  saatDilimi: Europe/Istanbul

kurumlar:            # sıra = 3B kanat sırası; meanval ve kisisel ayrılmış kimliklerdir
  meanval: { ad: "Meanval", renk: "#2F80ED" }
  kisisel: { ad: "Kişisel", renk: "#56CCF2" }

hesaplar:
  - { id: claude-ana, saglayici: claude, home: varsayilan }

projeler:
  crm-vitrin:
    kurum: meanval
    yol: ~/Projects/crm-vitrin
    durum: aktif
    port: 4100
    sorumlu: { saglayici: claude, model: sonnet, hesap: claude-ana }

crm:
  kaynak: crm-vitrin
  url: "https://<showcase-adresi>"   # servis uçlarının tabanı; yoksa Showcase bağlanmaz
  sir: ofis.showcase.okuma           # şemada zorunlu; gerçek anahtarlar sabit: okuma, yazma ve defter ayrı
  yazmaVarsayilani: taslak

# Telegram kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı); ilaç `dugmeli` iken bloğu silme (ofisYamlKurallar.ts kuralı kırılır), bırak
telegram:
  etkin: true
  sir: ofis.telegram.bot
  sohbetSir: ofis.telegram.sohbet
  gunlukOzet: "09:00"
  dugmeYaniti: true            # ilaç "Aldım / Ertele" düğmeleri için

kisisel:
  takvim: { etkin: false }     # etkinleştirmeden önce Google/EventKit adımlarına bak (§8)
  notlar: { etkin: true }
  ilac:   { etkin: false }     # kapalı (askıda, ILAC_ACIK=false); ilaçlar Google Tasks'ta, genel yapılacaklar kullanılır
  finans: { etkin: false }     # kişisel defter; yalnız yerel rapor, AI sağlayıcısına hiçbir veri gitmez
  # ilan: iş ilanı takibi (varsayılan kapalı); ayrıntı ve örnek: docs/is-ilani.md
```

### Prestijli kurumlar, amblem ve oda türleri (3B yerleşim)

Varsayılanda her kurum kendi kanadını alır. Üç isteğe bağlı alan (şema sürümü `4` kalır, eski dosyalar olduğu gibi geçerlidir)
yerleşimi değiştirir:

```yaml
kurumlar:
  meanval:    { ad: "Meanval",    renk: "#2F80ED", prestijli: true, amblem: meanval }
  ark:        { ad: "ARK",        renk: "#27AE60", prestijli: true, amblem: ark }
  selvi:    { ad: "Selvi",    renk: "#F2994A", prestijli: true, amblem: selvi }
  atlas: { ad: "Atlas", renk: "#9B51E0", prestijli: true, amblem: atlas }
  kisisel:    { ad: "Kişisel",    renk: "#56CCF2" }      # prestijli: true yazılamaz
  musteri-x:  { ad: "Müşteri X",  renk: "#BB6BD9" }      # prestijsiz: kendi kanadı yok

odalar:
  - { id: kariyer,  ad: "Kariyer: İş Bulma & CV",              kurum: kisisel }
  - { id: planlama, ad: "Kişisel Asistan & Hayat Planlama",    kurum: kisisel }
  - { id: ortak-1,  ad: "Proje Odası 1", tur: ortak-proje }    # kurumsuz

calisanlar:           # her biri yukarıdaki hesaplardan birine bağlı; alanların tamamı şemadaki CalisanSemasi'dır
  - { id: is-bulma,        oda: kariyer,  rol: "İş bulma",         saglayici: claude, model: sonnet, hesap: claude-ana }
  - { id: cv-duzenleme,    oda: kariyer,  rol: "CV düzenleme",     saglayici: claude, model: sonnet, hesap: claude-ana }
  - { id: kisisel-asistan, oda: planlama, rol: "Kişisel asistan",  saglayici: claude, model: sonnet, hesap: claude-ana }
  - { id: hayat-planlama,  oda: planlama, rol: "Hayat planlama",   saglayici: claude, model: sonnet, hesap: claude-ana }
```

- **`prestijli`** (`kurumlar.<id>.prestijli`): kendi kanadı ve ≥ 6,4 m temsil odası olan kurum. En az bir kurum işaretliyse
  yalnız işaretliler ve `kisisel` kanat alır; diğer kurumların aktif projeleri **Proje Odaları** bloğuna gider (her odada
  en çok 4 proje; Yer'in `kurumId`'si ve rengi projenin kendi kurumudur). **Hiçbir kurum işaretli değilse eski düzen**
  geçerlidir: her kurum kendi kanadını alır. `kisisel` işaretlense bile prestijli sayılmaz ve tek başına bu düzeni açmaz.
- **`amblem`** (`kurumlar.<id>.amblem`): yalnız paketli anahtar (`ark`, `selvi`, `atlas`, `meanval`; desen
  `^[a-z0-9-]{1,32}$`, dosya yolu değil). Bilinmeyen anahtar nötr yedek amblemle çizilir. Amblem kimlikten türetilmez,
  yalnız bu alandan gelir.
- **`odalar[].tur: ortak-proje`**: prestijsiz kurumların uzun süreli aktif projelerini alan ortak oda. Odaya `kurum`
  verilemez (doğrulama hatası). Projenin `oda:` alanı bu odayı gösteriyorsa seçim korunur, kalanlar en az dolu odaya düşer;
  YAML'da hiç ortak oda yoksa "Proje Odası N" odaları otomatik (sentetik) açılır.
- **Patron Odası** YAML'da tanımlanmaz: Kullanıcının büyük odası (kimlik `patron`) kuzeybatıda, GM odasından ayrı sabit durur;
  YAML'daki `patron` kimlikli oda yok sayılır. `kisisel` kurumundaki odalar (yukarıdaki `kariyer`, `planlama`) patron odasının
  çevresinde kümelenir. Örnek öneri (`onerilenOfis`) bu iki odayı ve dört asistan çalışanını üretir.
- **Yeni İş masaları ve Bekleme Salonu** da yerleşimden gelir; yapılandırma gerekmez: boşken bile en az üç hazır "Yeni İş" masası
  (sahipsiz koltuk yeri) bulunur, salonun boş halısı dekorla (kanepe grubu, okuma köşesi, kahve barı, bitki) dolar.

**Kayıt modu:** host sahne girdisinden `amblem` anahtarlarını hiç göndermez, renderer da kayıt modunda amblem dokusu üretmez
(çift koruma); `kisisel` kanadı çıkar, gerçek adlar takma adla değişir. Patron odası yerinde kalır; kullanıcının isim tabelası
çizilmez ve karakterin etiketi "Patron" olur.

**Telefondan `/çalıştır`** (kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı)): `telegram.uzaktanCalistir` (proje → profil) eşlemesi tek başına yetmez. Profil `projeler.<id>.calistir`
altında elle tanımlı olmalı ve açıkça `uzaktanGuvenli: true` taşımalıdır (varsayılan `false`). İşaretsiz ya da yalnız
algılanan profil telefondan başlamaz; masaüstüne onay kartı düşer, Telegram "Masaüstü onayı gerekiyor" yanıtı alır.
İşaretli profil de komut beyaz listesinden (yerel geliştirme komutu, package.json betik gövdesi dahil) geçmek zorundadır.
Yetki, komut, çalışma dizini ve betik özeti başlatma kuyruğunda yeniden doğrulanır; arada değişmişse başlatma yerine kart açılır.
`uzaktanGuvenli: true` yalnız canlı kimlik bilgisine, veritabanına ya da dış sisteme yazmayan profillere verilmelidir:
beyaz liste sunucu kodunun ne yaptığını denetleyemez.

- **Onay bandı:** `uzaktanGuvenli` ya da `telegram.uzaktanCalistir` yetkisini genişleten her düzenleme (yeni `true`, yeni eşleme)
  `yetki_genisletme` onayı ister; onaylanana kadar eski değer geçerlidir ve bekleyen onayda eski değerle maskelenir. Daraltma
  onaysızdır.
- **Beyaz liste varsayılan red:** `node`/`tsx`/`nodemon` dosyadan sonra argüman almaz; `--prefix`, `-w`, `--script-shell`,
  `--node-options`, `--exec`, `--config`, `--require` gibi bayraklar, bilinmeyen kısa bayraklar, mutlak yol ve `..` reddedilir;
  npm betik argümanı yalnız `--` ile geçer; ortam değerlerinde yol denetimi vardır ve `BROWSER` yalnız `none` olabilir.
  `git push`, `db push` ve deploy betikleri telefondan hiç başlamaz.
- **Masaüstü onay kartı:** yetkisiz ya da reddedilen istek düşer; Canlı akıştaki kart (komut, klasör, güvenlik nedeni ve
  çağrılan betik gövdeleri) 10 dakika geçerlidir. Onayda yalnız kartta görülen sabit plan yürür; plan değişmişse kart yenilenir.
  Betik sınırı aşılırsa kart onaylanamaz. Kayıt modunda komut ve klasör gizlidir, onay kapalıdır.
- Başlatma yetkisi kuyrukta yeniden denetlenir; compose profilinin hedefi kalıcıdır (migration 009), Durdur yalnız başlatılan
  hedefe gider.

```yaml
projeler:
  selvi-web:
    kurum: selvi
    calistir:
      - { id: dev, ad: Dev, komut: "pnpm dev", uzaktanGuvenli: true }
telegram:
  uzaktanCalistir: { selvi-web: dev }
```

**Port tabanı:** `port` verilmemiş proje, açık `port` blokları ayrıldıktan sonra YAML sırasındaki kendi yuvasından
(`4100 + 10 × sıra`) başlayarak ilk boş 10'luk bloğu alır; çakışma yoksa taban değişmez. İçe aktarılan projelere aynı
dağıtıma göre boş blok yazılır.

**Günlük özet saati** (kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı)): `telegram.gunlukOzet` (`"SS:DD"`, İstanbul) Telegram günlük özetinin saatidir; verilmezse `09:00`.
Saat bildirim politika özetine girmez: değiştirmek bekleyen satırları iptal etmez. Özet sağlayıcı çağırmaz.

**İş Kabul: modelsiz form ve maske.** İş Kabul sohbetinde "Formla başla" sağlayıcı (Claude) bağlı olmadan alanları doldurur;
hizmet tutarı ve teklif geçerliliği formdan girilir, yarım taslaklar son düzenleme sırasıyla listeden geri açılır (CRM'e
yazım yoktur). Sağlayıcıya giden istemde fiyat, taksit ve hizmet tutarı bulunmaz: tarih ve telefon dışındaki her rakam
dizisi, sayı sözcükleri (`onbeşbin`, `kırk beşe`) ve ekli birimler maskelenir (NFKC, Unicode rakam, para sembolü ve para birimi
adları dahil; tarih, saat, süre, e-posta ve alan adı yalnız para/sayı bitişiğinde ve finans bağlamı olmayan cümlede korunur,
yani finans bağlamlı cümlelerde bilerek fazla maskeleme yapılır); `[tutar gizli]` içeren model güncellemesi taslağa yazılmaz.
Formda hizmet dönem sonu boşsa eksik sayılır ve formdan girilir. Host `intakeFinansYerel` yeteneğini `ofis.yetenekler`
metodu ile bildirir (`ofis.durum` eski biçimindedir); sıradaki sorular `intake.sorular`, yarım taslaklar `intake.taslaklar`
metotlarından gelir. Metot yoksa ya da bayrak gelmezse (eski host) serbest metin kapalıdır ve
uyarı gösterilir; uygulamayı yeniden başlatmak (gerekirse eski host'a `SIGTERM`, §7) yeter. Kayıt modunda CRM'e yazım onayı kapalıdır (Reddet serbest),
dolu alanlar "Gizli" görünür.

Önemli kısıtlar: her proje bir kuruma bağlanır; kuruma onay verilmemiş proje YAML'a yazılmaz; `kisisel.ilan` kuralları `docs/is-ilani.md`'de; `kisisel.ilac.telegram` varsayılanı `dugmeli` iken `telegram.dugmeYaniti: true` zorunludur.
`kurumlar.kisisel.prestijli: true` ve `kurum` verilmiş bir `ortak-proje` odası doğrulama hatasıdır; `amblem` anahtar deseni
dışındaki değerler reddedilir.

### 5.1 Rol çalışanı iş tanımı (SEO pilotu)

Rol çalışanının iş tanımı `ofis.yaml` yanındaki `calisanlar/<id>/CLAUDE.md` dosyasıdır; host onu koşu talimatına
`<calisan-is-tanimi>` bloğu olarak ekler (en çok 8 KB, symlink okunmaz). Hazır şablon: `docs/sablonlar/seo-rol-sablonu.md`.
Şablonda doldurulacak tek alan izinli alan adıdır (`<IZINLI_ALAN_ADI>`); girdi önceki rapor ya da sitemap, her bulgu URL ve
gözlem kanıtı taşır, haftalık teslim ölçütü ve dış eylemler için kullanıcı onayı şablonun içindedir.
İçerik rolü: `docs/sablonlar/icerik-rol-sablonu.md` olduğu gibi `calisanlar/<id>/CLAUDE.md`'ye kopyalanır (doldurulacak alan yok; kitle ve ses kurumun `BILGI.md` kartından).
Satış rolü: `docs/sablonlar/satis-rol-sablonu.md` olduğu gibi `calisanlar/<id>/CLAUDE.md`'ye kopyalanır (doldurulacak alan yok; girdi kullanıcının seçtiği tek adayın izinli işletme bilgisi + kurum kartı, çıktı yerel teklif taslağı; gönderim yok, sonraki gönderim teklif bazında kullanıcı onayı, İYS/ret listesi ve KVKK kontrolü ister).
Muhasebe rolü: `docs/sablonlar/muhasebe-rol-sablonu.md` olduğu gibi `calisanlar/<id>/CLAUDE.md`'ye kopyalanır (doldurulacak alan yok; girdi kullanıcının seçtiği tek kurum alacağı: vade, tutar, para birimi ve dayanağı + kurum kartı; eksikte yalnız soru, tamda tek yerel hatırlatma taslağı; kişisel finans ve kasa kaynak dışı; gönderim yok, her gönderim ayrı kullanıcı onayı ister).

```bash
# Üretimde ~/MeanvalOfis, geliştirmede ~/MeanvalOfis-gelistirme
mkdir -p ~/MeanvalOfis/calisanlar/seo-musteri-x
sed 's/<IZINLI_ALAN_ADI>/ornek-musteri.com/' docs/sablonlar/seo-rol-sablonu.md \
  > ~/MeanvalOfis/calisanlar/seo-musteri-x/CLAUDE.md
```

Çalışan ve haftalık rutin aynı projeye bağlanır: rutinin `calisan`ı çalışanın `id`'si, `proje`'si çalışanın `projeler`
listesindeki proje olur. Projeli rol çalışanının `proje`'siz rutini her tetikte atlanır.

```yaml
calisanlar:
  - { id: seo-musteri-x, oda: beyin, rol: "SEO", saglayici: claude, model: sonnet, hesap: claude-ana, projeler: [musteri-x-site], kalkan: acik }

rutinler:
  - id: seo-haftalik
    her: hafta
    gunu: 1                 # 0 pazar … 6 cumartesi; verilmezse pazartesi
    saat: "09:00"
    calisan: seo-musteri-x
    proje: musteri-x-site   # çalışanın projeler listesinden
    etkin: true
    istem: "Haftalık SEO raporunu iş tanımına göre hazırla."
    kabulOlcutu: "İş tanımındaki haftalık teslim ölçütü."
```

- `istem` ve `kabulOlcutu` görev istemine girer, iş tanımı ise koşu talimatına; ölçütü iki yere birden kopyalama, rutinde
  yalnız ona atıf yap. Rutin alanlarındaki değişiklikler onay bandına düşer.
- `kalkan: acik` çalışanda açıkça yazılır: boş bırakılırsa ofis geneli `kalkan.varsayilan` devralınır ve o `kapali` ise
  dış eylem onay kartı açılmadan geçebilir. Kalkan açıkken siteye, CMS'e ya da müşteriye dönük her dış eylem onay kartı ister.
- Projenin `durum`'u `aktif` olmalı; beklemede ya da arşivdeki projenin rutini atlanır.

## 6. Keychain anahtarları

Hepsi genel parola (generic password) öğesidir: **servis** = aşağıdaki ad, **hesap** = `ofis`. Geliştirme kipinde servis
adı `ofis.dev.*` ad alanına çevrilir (ör. `ofis.dev.kasa`); üretimi okumaz.

| Servis adı | Ne | Kim yazar |
|---|---|---|
| `ofis.kasa` | Kişisel kasa şifreleme anahtarı | Uygulama kendisi (ilk açılışta, `security -i` ile) |
| `ofis.yapilandirma-onay` | Onaylı yapılandırma özet anahtarı | Uygulama kendisi |
| `ofis.showcase.okuma` | Showcase `finance:read` Bearer token'ı (GET) | Sen: `node tools/showcase-token.mjs okuma` (sır ekrana basılmadan Keychain'e yazılır; basılan JSON kaydı Coolify `OFFICE_TOKENS` dizisine girer) |
| `ofis.showcase.yazma` | Showcase `intake:write` Bearer token'ı (POST) | Sen: `node tools/showcase-token.mjs yazma` |
| `ofis.showcase.defter` | Showcase `ledger:read` Bearer token'ı (GET tam kesit; müşteri yansıması, 60 dk'da bir) | Sen: `node tools/showcase-token.mjs defter` (yoksa müşteri yansıması arka planda hiç çalışmaz) |
| `ofis.showcase.defterYazma` | Showcase `ledger:write` Bearer token'ı (POST; yalnız onaylanan Onay kutusu kartı yazar) | Sen: `node tools/showcase-token.mjs defterYazma` (sır basılmadan Keychain'e yazılır; basılan JSON kaydı `OFFICE_TOKENS`'a, yalnız `ledger:write` kapsamıyla); yoksa Showcase'e yazım yapılmaz |
| `ofis.telegram.bot` | Telegram bot token'ı (kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı); adı YAML `telegram.sir`) | Bağlantılar ekranı (getMe ile doğrulanır) ya da elle |
| `ofis.telegram.sohbet` | Hedef sohbet kimliği (kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı); adı YAML `telegram.sohbetSir`) | Bağlantılar ekranı (telefonla eşleme) ya da elle |
| `ofis.telegram.pin` | Telefon PIN'i (Meanval Cep ile ortak; adı `telegram` kalıntısı) scrypt özeti + tuzu (PIN'in kendisi saklanmaz) | Bağlantılar ekranı |
| `ofis.google.istemci` | Google OAuth istemci bilgileri | Sen |
| `ofis.google.takvim.<opak-id>` | Google yenileme jetonu | Uygulama (OAuth sonrası) |
| `ofis.coolify.<id>` | Coolify salt-okuma token'ı (YAML `ortamlar.coolify[].sir`; eski `.ro` YAML adı da kabul edilir ama Keychain'den her zaman `.ro`'suz ad okunur) | Bağlantılar ekranı (sürüm okumasıyla denenir) ya da elle |
| `ofis.coolify.<id>.yazma` | Coolify yazma token'ı (deploy/restart kartı) | Bağlantılar ekranı ya da elle |

Elle yazım (değeri komut satırına koymamak için etkileşimli sor):

```bash
security add-generic-password -U -s ofis.telegram.bot -a ofis -w
```

Sırlar `redact()` ile kayıt, log ve IPC'den süzülür; ajanların ortamına geçmez.

### 6.1 Bağlantılar ekranı (önerilen yol)

Uygulamada **Bağlantılar** sekmesi (kayıt modunda kapalı) sırları terminalsiz yazar. Host değeri biçim deseninden geçirir,
doğrular, `security -i` ile stdin'den Keychain'e yazar ve geri okuyup karşılaştırır. Ekrana yalnız var/yok, bot kullanıcı
adı, sohbet `••son4` ve panel durumu döner; sır renderer'a, loga ya da IPC yanıtına girmez. Keychain adları allowlist'tedir
(yalnız `ofis.telegram.*` ve `ofis.coolify.*`; geliştirme kipinde `ofis.dev.*`).

1. **Bot token'ı** (kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı); kullanıcının yapacağı iş değil): BotFather'dan aldığın token'ı yapıştır → `getMe` ile denenir → `ofis.telegram.bot`'a (ya da YAML `telegram.sir` adına) yazılır.
2. **Telefonla eşleme** (kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı)): "Eşlemeyi başlat" tek kullanımlık kod üretir (5 dk). Ekrandaki `t.me/<bot>?start=<kod>` bağlantısını aç ya da bota `/start <kod>` yaz. Host yalnız özel sohbette ve `chat.id == from.id` olan mesajı kabul edip kimliği `ofis.telegram.sohbet`'e yazar. Eşleme sürerken gelen dinleyici duraklar (aynı kilit).
3. **Telefon PIN'i** (Meanval Cep ile ortak, etkin): 4–12 haneli rakam; yalnız scrypt özeti `ofis.telegram.pin`'e yazılır. PIN değişince açık telefon oturumu kapanır. Cep'te onay kartları ve Projeler → ÇALIŞTIR PIN oturumu istemez; telefonun kendi 4 haneli kilidi yeter.
4. **Coolify:** `ortamlar.coolify[]` panellerinin her biri için okuma ve yazma token'ı; `surumOku` ile denenir, `ofis.coolify.<id>` / `ofis.coolify.<id>.yazma`'ya yazılır.

Bilinen sınır: değer deseni `|`, `~`, `+`, `/`, `=`, `:` karakterlerine izin verir; `security -i` ayrıştırıcısının bunlarla
gerçek Keychain'de davranışı yalnız geri okuma doğrulamasıyla korunur (bozulursa `keychain_yazilamadi`).

### 6.2 Telegram'da PIN girişli tam yetki

> kapalı (askıda, `TELEGRAM_ACIK=false`; yerini Meanval Cep aldı). Kod duruyor, geliştirilmiyor; aşağısı eski davranışın kaydıdır. PIN telefon PIN'i olarak sürer.

Önkoşul: `telegram.etkin: true`, `telegram.gelenKomutlar: true`, bot + sohbet + PIN Keychain'de.

- `/giris <PIN>`: oturum açar (boşta 12 saat, en çok 24 saat; host yeniden başlayınca kapanır). PIN mesajı sohbetten silinir. 5 yanlış denemede 15 dk kilit; sayaç host yeniden başlasa da kalır. PIN yoksa "PIN belirlenmemiş".
- `/cikis`: oturumu kapatır.
- **Serbest metin** (oturum açıkken): masaüstündeki "Genel müdür karar versin" ile aynı yoldan GM görevi; yanıtta görev kimliği ve özet, bitince sonuç bildirimi (mevcut görev bitti bildirimi de gelebilir).
- `/calistir <proje> [profil]`: oturum açıkken beyaz liste ve `uzaktanGuvenli` şartı olmadan masaüstüyle aynı yoldan başlar; oturumsuzken eski kurallar.
- **Onay düğmeleri:** bekleyen masaüstü kartları (kalkan önerisi, plan onayı, uzaktan çalıştırma isteği, Coolify yazma kararı) Onayla/Reddet düğmeleriyle telefona düşer. Jetonlar tek kullanımlık, 10 dk geçerli; oturum kapalıyken reddedilir. Kart masaüstünde kapanırsa telefondaki düğmeler kalkar.
- `/durum`: oturum bitişi ve bekleyen kart sayılarıyla genişler.
- Oturumsuz serbest metin yok sayılır. Kayıt modunda yanıtlar ad/kimlik taşımaz ve kart gönderilmez.

### 6.3 Ajanların kullanıcı MCP'leri (tam yetki)

Çalışanın kullanıcı MCP'lerini (ör. Coolify) kartsız kullanması için `ofis.yaml`'da o çalışana `kalkan: kapali` yaz. Onay
bandı kartı ("Dış eylem kalkanı kapatıldı", sınıf `kalkan_gevsetme`) onaylanmadan uygulanmaz. Claude çalışanı `ayarlar` ve
`kapaliMcp` alanlarıyla kurulur; agy çalışanının oturum ayarına (`--settings`) `erisim: tam` iken `allow: ['mcp(*)']`
yazılır; Codex kalkan kapalıyken kendi kullanıcı yapılandırmasını yükler. Codex ve agy'nin Coolify MCP tanımları
`~/.codex/config.toml` ve `~/.gemini/config/mcp_config.json` içinde olmalıdır; uygulama bu dosyalara yazmaz.

### 6.4 Claude için proje bazlı Coolify MCP

Claude koşularına Coolify MCP'yi uygulama kendisi ekler: Projeler kartındaki **Coolify paneli** seçimi
(`projeler.<id>.canli.coolify.panel`) o projenin tam erişimli Claude koşularına tek `coolify-ofis` sunucusu verir.
Sunucu `.app` içine gömülü `@masonator/coolify-mcp` (sabit sürüm) ile host'un Node'unda çalışır; token panelin
`ofis.coolify.<id>.yazma` anahtarından (yoksa okuma anahtarından) yalnız MCP sürecinin env'ine gider. Bağsız projede,
salt-okunur/araçsız koşuda ya da `kapaliMcp` içinde `coolify*` varsa sunucu başlamaz. Ek hesaplar da aynı sunucuyu alır.

- **Geçiş:** `~/.claude.json` kökündeki global Coolify MCP kayıtları (`coolify-mcp` çalıştıran her ad) Ofis koşularında
  `deniedMcpServers` ile engellenir, yani hiç başlamaz. Ofis dışındaki `claude` oturumları onları hâlâ başlatır;
  Ortamlar → Hijyen "Global Coolify MCP" uyarısı verir. Projeleri eşleyip doğruladıktan sonra global kayıtları kendin
  kaldır (`claude mcp remove <ad> -s user`); uygulama `~/.claude.json`'a yazmaz.
- **Yıkıcı araçlar:** silme, `stop_all_apps`, `redeploy_project`, `bulk_env_update` kalkanlı koşuda onay kartıyla
  çalışır; kart eylemi ve hedefi gösterir (`application · delete · uuid=…`). Sunucunun kendi sorusu
  (`COOLIFY_MCP_ELICITATION=off`) yalnız kalkan Coolify'ı tam denetliyorsa kapatılır. Kalkansız koşuda ya da
  `kalkan.cikar` içinde `mcp.dis`, `coolify-ofis` veya `mcp__coolify-ofis__*` varsa `COOLIFY_MCP_REQUIRE_HUMAN=on`
  verilir ve yıkıcı araçlar reddedilir.
- **Bağ onayı:** `ofis.yaml`'ı dışarıdan düzenleyerek panel bağlamak ya da panel bağlı projenin kurumunu değiştirmek
  onay bandına düşer (`yetki_genisletme`); Projeler kartındaki seçici doğrudan yazar. Bağı kaldırmak serbesttir.
- **Yetenek kapısı:** `coolify_deploy` görevi; tam erişim, `kapaliMcp`'de `coolify*` yok, panel bağlı ve panel
  anahtarı Keychain'de (yalnız varlığı denetlenir, değer okunmaz) değilse başlamaz.
- **Ağ:** sunucu yalnız panelle konuşur; `search_docs` coolify.io'ya istek attığı için Claude koşusunda kapalıdır.

## 7. Veri dizinleri

| | Üretim | Geliştirme |
|---|---|---|
| Veri | `~/Library/Application Support/MeanvalOfis/` | `~/Library/Application Support/MeanvalOfis-gelistirme/` |
| `ofis.yaml` | `~/MeanvalOfis/ofis.yaml` | `~/MeanvalOfis-gelistirme/ofis.yaml` |
| Keychain | `ofis.*` | `ofis.dev.*` |

Veri dizini (`0700`) içeriği: `ofis.db` (iş verisi), `kisisel.db` (şifreli kişisel kasa), `host.sock` (`0600`),
`host.token`, `host.pid`, `host.kilit`, `runtime.json`, `loglar/`, `git-kanca/`. Geçersiz kılma: `OFIS_VERI_DIZINI` ya da
host'a `--veri-dizini`. Soket yolu 104 bayta sığmazsa `/tmp/meanval-ofis-<uid>/` altında yedek soket kullanılır.

**Host sürümü.** Host el sıkışmada `hostVersion` olarak kendi giriş dosyasının içerik özetini bildirir
(`icerik-<sha256 ilk 16 hex>`; paketli `.app`'te `Resources/host/host.mjs`, geliştirmede `packages/host/dist/main.js`).
Masaüstü başlatacağı giriş dosyasının özetini hesaplar; farklıysa arka planda eski sürüm host çalışıyordur (detached host
takvim açıkken boşta kapanmaz). Bu durumda `[main] UYARI: eski host sürümü çalışıyor` günlüğü düşer ve bir kez Mac
bildirimi gösterilir. Host otomatik yeniden başlatılmaz (süren koşular kesilmesin); yeniden başlatmak için host sürecine
`SIGTERM` gönderilir (düzenli kapanır, soket/token/pid silinir), uygulama bir sonraki bağlantıda yenisini başlatır.
Geliştirmede yalnız `main.js` özetlenir: başka bir host dosyası değişip `main.js` değişmezse fark görülmez. Yeni şemalı
`ofis.db` ile açılan eski host iz bırakmadan çıkar (`kayit_modu` satırına dokunmaz).

## 8. İsteğe bağlı: takvim yardımcısı ve izinler

- `tools/ofis-mac` (EventKit, Swift): `pnpm paket` yardımcıyı derleyip `.app` içine koyar. Önce `swift build` denenir,
  olmazsa tek dosya `swiftc` ile derlenir (`apps/desktop/scripts/paketMac.mjs`). Bu makinede resmi yol `swiftc` yedeğidir;
  `swift build -c release` sistem düzeltilene dek düşer.
  - **Kök neden (23 Kas 2026):** Command Line Tools 16.3 (Swift 6.1) güncellemesi eski CLT'den (Swift 5.10) üç sahipsiz
    dosya bırakmış (`pkgutil --file-info` paket sahibi göstermiyor). (1) `usr/lib/swift/pm/ManifestAPI/PackageDescription.swiftmodule/`
    altındaki `arm64-` ve `x86_64-apple-macos.private.swiftinterface` (Şub 2024): derleyici private arayüzü yeğler, eski
    `SwiftVersion` imzasıyla derler, 6.1 `libPackageDescription.dylib` ise `SwiftLanguageMode` imzası verir →
    `Undefined symbols … Package.__allocating_init`. (2) `usr/include/swift/module.modulemap` (Ağu 2023): yeni
    `bridging.modulemap` ile `SwiftBridging` modülünü iki kez tanımlar → `redefinition of module 'SwiftBridging'`.
    Xcode seçimi, SDK ya da `Package.swift` tools-version ile ilgisi yok; repo içinden düzeltilemez. Bu iki dosya VFS
    overlay ile gizlenince `swift build -c release` geçiyor (doğrulandı).
  - **Düzeltme (Kullanıcı, sudo gerekir):**
    ```bash
    C=/Library/Developer/CommandLineTools/usr
    sudo rm "$C"/lib/swift/pm/ManifestAPI/PackageDescription.swiftmodule/{arm64,x86_64}-apple-macos.private.swiftinterface
    sudo rm "$C"/include/swift/module.modulemap
    cd tools/ofis-mac && swift build -c release
    ```
    Not: aynı eski kurulumdan başka sahipsiz dosyalar da kalmış (örn. `usr/lib/swift/pm/PluginAPI/PackagePlugin.swiftmodule/*.private.swiftinterface`, `usr/lib/clang/15.0.0`); `ofis-mac` için yukarıdaki üçü yeterli (VFS ile doğrulandı), ama build plugin kullanan başka paketler aynı hatayı verebilir. Tam çözüm temiz CLT kurulumudur.
    Alternatif: CLT'yi temiz kur (`sudo rm -rf /Library/Developer/CommandLineTools && xcode-select --install`). Düzeltmeden
    sonra `paketMac.mjs` kendiliğinden `swift build` yolunu kullanır; yedek yol yerinde kalır.
- Mac bildirimleri: Sistem Ayarları → Bildirimler → Meanval Ofis, stil "Uyarılar".
- Google Takvim/Tasks: Google Cloud projesinde Calendar API ve Tasks API’yi etkinleştir, OAuth onay ekranını yapılandır ve Desktop app türünde OAuth istemcisi oluştur. Gerekirse hesabını test kullanıcısı olarak ekle. Bağlantılar → Takvim bölümünde istemci kimliği ve gizlisini kaydet; ardından Kişisel → Takvim’den Google hesabına bağlan. Bilgiler Keychain’de saklanır.
- Kayıt modunda takvim yüzeyi: `google.baglan` (onay sayfası hesap e-postasını gösterir) ve `takvim.kaynakAyarla`
  `kayit_modu` hatası döner; `takvim.liste`, `takvim.yenile` ve `kisisel.ozet` yalnız `is` sınıfı kaynağı gösterir.
  `takvim.izinIste` ve `google.kaldir` kayıt modunda **bilerek açıktır**: ilki yalnız macOS izin penceresini açar
  (uygulama adı dışında içerik yok), ikincisi yalnız opak bağlantı kimliği ve `kaldirildi` döner. Bağlantı kaldırılırken
  önce süren yenileme kesilir ve Keychain jetonu silinir, kayıt en son silinir; jeton silinemezse bağlantı listede kalır
  ve kaldırma yeniden denenir.
- Kişisel finans (`kisisel.finans.etkin: true`): hareketler şifreli kasada (`kisisel.db`) tutulur. Kişisel → Finans
  ay, para birimi ve kategori dökümünü, önceki ayla farkı ve hazır soruları ("Bu ay hangi kategoriye ne kadar?",
  "Geçen aya göre fark") `kfinans.rapor` ile **yerelde** hesaplar; kur uydurulmaz, para birimleri ayrı kalır. Eski
  "AI'ya sor / Onayla ve gönder" yolu kaldırıldı: `kfinans.onizle`, `kfinans.izinVer`, `kfinans.sor` ve `kfinans.yanit`
  host'ta her zaman `finans_yerel` hatasıyla reddedilir (kasada kalmış eski tek kullanımlık izin dahil), sağlayıcı
  çağrısı ve görev açılmaz. Kayıt modunda Finans bölümü hiç kurulmaz; veri döndüren `kfinans.*` çağrıları `kayit_modu` döner.
- CRM servis uçları bu depoda değildir; `crm` bloğu yoksa CRM bağlanmaz (README "Dış hizmetler").

## 9. İsteğe bağlı: telefondan yönetici (root) komutu

Claude oturumları root gereken komutu `ofis-yonetici "<komut>"` ile ister; her komut Meanval Cep'te imzalı onay
bekler, root'a ait `meanval-kok` yardımcısı imzayı doğrulayıp çalıştırır. Cep bayrağı (`YONETICI_CEP_GONDER`) 13 Ara
2026'dan beri açık. Üretimde uygulama her açılışta `~/.local/bin/ofis-yonetici` sarıcısını yazar (kendi dosyan varsa dokunmaz).
Kurulum (Mac başında tek `sudo … kur` + parmak izi karşılaştırma), güven modeli, iptal ve kaldırma:
`docs/yonetici-komutlari.md`.
