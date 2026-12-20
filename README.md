# Meanval Ofis

Claude, Codex ve agy CLI'larını "çalışan" olarak oturtan, 3B izometrik bir masaüstü ofis uygulaması. Web sitesi yapan
ajanslar ve serbest çalışanlar için: müşteri işlerini, projeleri, Coolify ortamlarını, hesapları ve iş kabulünü tek
ekrandan, yapay zekâ çalışanlar üzerinden yönetirsin. Her şey yerelde çalışır; telemetri yoktur, sağlayıcı OAuth
token'ı okunmaz, uygulamanın sırları macOS Keychain'dedir.

> Ekran görüntüsü eklenecek.

## Özellikler

Her madde koddaki bir modüle ve `docs/harita/` içindeki bir haritaya karşılık gelir.

- **3B ofis sahnesi:** kurumlar kanat, projeler oda, çalışanlar karakter olarak çizilir (`apps/desktop`, `packages/yerlesim`, `packages/sahne-model`).
- **Üç sağlayıcı:** `claude`, `codex`, `agy` çalışanları; hesap başına ayrı giriş. Çalışan başına erişim profili (`tam`, `salt-okunur`, `aracsiz`) ve dış eylem kalkanı.
- **Gömülü Claude terminali:** elle verilen iş projenin klasöründe gerçek `claude` PTY'sinde yürür (`docs/harita/terminal.md`).
- **İş Kabul:** müşteri talebinden taslak, teklif ve ödeme kaydı; CRM'e yazım onay kartıyla.
- **Finans ve müşteriler:** vadeler, müşteri finans yansıması, ek iş fiyatı kalibrasyonu, onay kutusu.
- **Projeler ve ortamlar:** proje kaydı, GitHub eşleme, ÇALIŞTIR profilleri, Coolify panelleri (sağlık, deploy/restart kartı).
- **Rutinler ve rol çalışanları:** haftalık rutinler; SEO, içerik, satış, muhasebe iş tanımı şablonları (`docs/sablonlar/`).
- **Kişisel modüller (isteğe bağlı):** takvim (Google, EventKit), notlar, kişisel finans (şifreli kasa), iş ilanı takibi (`docs/is-ilani.md`).
- **Kayıt modu:** ekran kaydı için adları takma ada çevirir, gövdeleri boşaltır.
- **Meanval Cep:** telefon PWA'sı; röle üzerinden uçtan uca şifreli onay ve iş akışı (`packages/role`, `apps/cep`).
- **Telefondan yönetici komutu:** imzalı onayla root komutu (`docs/yonetici-komutlari.md`).

Telegram köprüsünün kodu duruyor ama askıdadır; yerini Meanval Cep aldı.

## Önkoşullar

- macOS 26, arm64. Şimdilik yalnız macOS desteklenir (Keychain `security`, EventKit, `tools/meanval-kok` Swift yardımcıları); taşıma planlı değildir.
- Node 24 (`engines`: `>=24 <25`), sistem genelinde.
- pnpm 12.21.0 (`package.json` `packageManager`).
- Sağlayıcı CLI'ları isteğe bağlı: `claude`, `codex`, `agy`. Kullanacağın her biri kendi hesabınla girişli olmalı; uygulama bu girişlere dokunmaz.
- EventKit takvim yardımcısı için (isteğe bağlı) Xcode ya da Command Line Tools (`swiftc`).

## Kurulum ve çalıştırma

```bash
pnpm install
pnpm typecheck      # tsc -p tsconfig.json && pnpm -r run typecheck
pnpm lint           # eslint .
pnpm test           # vitest run (ağsız; sahte CLI ve sahte HTTP)
pnpm build          # pnpm -r run build
```

| Amaç | Komut |
|---|---|
| Geliştirme kipinde aç (ayrı veri ve Keychain ad alanı) | `pnpm --filter @ofis/desktop dev` |
| Ad-hoc imzalı `.app` üret (`apps/desktop/release/`) | `pnpm paket` |
| Paketi `/Applications`'a kur | `pnpm uygulama-guncelle` |
| Tek paket testi | `pnpm --filter @ofis/host test` |

Ayrıntı: `docs/kurulum.md`.

## `ofis.yaml`

Tek yapılandırma dosyası (`surum: 4`). Yoksa uygulama "yapılandırma yok" durumunda açılır.

| Ortam | Konum |
|---|---|
| Üretim (paketli) | `~/MeanvalOfis/ofis.yaml` |
| Geliştirme | `~/MeanvalOfis-gelistirme/ofis.yaml` |
| Elle | `OFIS_YAML=/yol/ofis.yaml` |

Başlamak için `ofis.example.yaml`'ı kopyala:

```bash
mkdir -p ~/MeanvalOfis && cp ofis.example.yaml ~/MeanvalOfis/ofis.yaml
```

Örnek asgari ve sentetiktir (`meanval` ve `kisisel` kurumları, tek `claude-ana` hesabı); isteğe bağlı anahtarlar yorum
olarak içindedir. Şema: `packages/contracts/src/ofisYaml.ts`. Geçersiz düzenleme son geçerli yapılandırmayı korur ve
satır numaralı hata gösterir; kalkanı gevşeten ya da sır hedefini değiştiren düzenlemeler onay bandına düşer.

Veri dizini: `~/Library/Application Support/MeanvalOfis/` (geliştirmede `MeanvalOfis-gelistirme`); `OFIS_VERI_DIZINI` ile değişir.

## Keychain servis adları

Genel parola öğeleri: servis = aşağıdaki ad, hesap = `ofis`. Geliştirme kipinde `ofis.dev.*`.

| Servis | İçerik |
|---|---|
| `ofis.kasa` | Kişisel kasa anahtarı (uygulama üretir) |
| `ofis.yapilandirma-onay` | Onaylı yapılandırma özet anahtarı (uygulama üretir) |
| `ofis.showcase.okuma`, `.yazma`, `.defter`, `.defterYazma` | CRM servis token'ları |
| `ofis.coolify.<id>`, `ofis.coolify.<id>.yazma` | Coolify okuma ve yazma token'ı |
| `ofis.google.istemci`, `ofis.google.takvim.<opak-id>` | Google OAuth istemcisi ve yenileme jetonu |
| `ofis.telegram.bot`, `ofis.telegram.sohbet` | Telegram (askıda) |
| `ofis.telegram.pin` | Meanval Cep PIN özeti |

Tam tablo ve yazma yolları: `docs/kurulum.md` §6.

## Dış hizmet isteyen modüller

Bunlar yapılandırılmadan uygulama yine açılır; ilgili modül kapalı kalır.

| Modül | Gerektirdiği | Olmadan |
|---|---|---|
| CRM / İş Kabul yazımı | `ofis.yaml` `crm` bloğu ve `ofis.showcase.*` token'ları; CRM servis uçları bu depoda yoktur | CRM bağlanmaz; İş Kabul'de yerel form ve taslaklar çalışır, CRM'e yazım olmaz |
| Coolify | `ortamlar.coolify[]` ve `ofis.coolify.*` token'ları | Ortamlar ve deploy kartları boş |
| Google Takvim/Tasks | Google Cloud'da Calendar ve Tasks API, Desktop app OAuth istemcisi | Takvim yalnız yerel kaynaklarla çalışır |
| Meanval Cep | `ofis.yaml` `mobil` bloğu, kendi barındırdığın röle (`packages/role`) ve VAPID anahtarı (`pnpm --filter @ofis/role vapid-uret`) | Telefon bağlanmaz, push gitmez |
| EventKit (Mac Takvim, Anımsatıcılar) | `tools/ofis-mac`; `pnpm paket` derleyip `.app`'e koyar, macOS izni gerekir | Mac takvimi okunmaz |

Röle kurulumu ve ortam değişkenleri: `packages/role/README.md`.

## Birlikte gelen skill: yayın öncesi kontrol

`skills/yayin-oncesi/`, bir siteyi canlıya almadan önce hukuki (KVKK, çerez, e-ticaret), SEO/GEO, performans,
güvenlik ve ajan hazırlığı kontrolü yapan bir Claude Code skill'idir; KIRMIZI/SARI/YEŞİL Türkçe rapor verir.
Ofisteki Claude çalışanları ve gömülü terminal kullanıcı skill'lerini yüklediği için kurulduktan sonra orada da
kullanılır; SEO rol şablonu (`docs/sablonlar/seo-rol-sablonu.md`) yayın öncesi işlerde bu skill'e yönlendirir.

```bash
cp -R skills/yayin-oncesi ~/.claude/skills/
# Claude Code içinde: /yayin-oncesi https://site.com [repo yolu]
```

Ayrıntı ve isteğe bağlı araçlar (claude-seo, PageSpeed anahtarı, Cloudflare ajan hazırlığı MCP'si):
`skills/yayin-oncesi/KURULUM.md`. Skill hukuki görüş değildir; metinleri bir KVKK hukukçusuna onaylatın.

## Katkı

`CONTRIBUTING.md`. Kod haritası için `docs/harita/README.md` ile başla.

## Lisans

Apache-2.0, bkz. `LICENSE`.
