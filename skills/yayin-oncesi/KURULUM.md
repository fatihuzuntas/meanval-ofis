# yayin-oncesi — Kurulum ve kullanım

Claude Code için bir skill. Bir web sitesini canlıya almadan önce şunları kontrol eder:

- **Hukuk (Türkiye):** KVKK aydınlatma ve açık rıza, çerez paneli, yurt dışı aktarım, VERBİS,
  e-ticaret (6563, mesafeli satış, ETBİS, İYS), 5651, telif bildirimi, abonelik ve iptal yolu.
- **SEO:** robots.txt, sitemap (index dahil) ve sitemap URL'lerinin durumu, noindex kalıntısı,
  canonical (mutlak, aynı host, hedefi 200), title/description ve yinelenenleri, H1, Open Graph,
  JSON-LD, hreflang karşılıklılığı, görsel alt metinleri — sitemap'ten örneklenen çok sayfada.
- **GEO:** içerik JS'siz okunuyor mu, Googlebot/bingbot/GPTBot/OAI-SearchBot/ClaudeBot/PerplexityBot
  aynı yanıtı alıyor mu, AI bot kuralları, soru biçimli başlıklar, yazar/tarih, `sameAs`, llms.txt.
- **Performans:** PageSpeed Insights — Lighthouse puanları, LCP/CLS/TBT/FCP/Speed Index, gerçek
  kullanıcı (CrUX) LCP/INP/CLS, başarısız SEO/erişilebilirlik denetimleri, en büyük fırsatlar; TTFB,
  HTTP/2-3, sıkıştırma, önbellek.
- **Teknik ve güvenlik:** HTTPS ve yönlendirme zinciri, TLS sertifikasının kalan süresi ve zinciri,
  güvenlik başlıkları, çerez bayrakları, MX/SPF/DMARC, 404 davranışı, karışık içerik,
  localhost/staging kalıntıları, test CAPTCHA anahtarı, yer tutucu analitik kimliği, üçüncü taraf
  istek envanteri, kırık iç bağlantılar, favicon/manifest/og:image dosyaları.
- **Analitik ve yerel:** Search Console/Bing doğrulama izi, GA4/GTM ve Consent Mode v2,
  LocalBusiness şeması ve telefon tutarlılığı.
- **Ajan hazırlığı:** Content Signals, AI bot kuralları, Link başlıkları, `Accept: text/markdown`
  desteği, Search for Agents, DNS-AID, `/.well-known/` keşif dosyaları (Cloudflare'in
  "Is Your Site Agent-Ready?" ölçütleriyle uyumlu; eksiklik yayını durdurmaz).
- **Kod (repo verirsen):** commit edilmiş `.env`, prod'a sızan noindex, rızaya bağlanmamış analitik,
  sabit dev URL'leri, eksik favicon/OG görseli; kullanıyorsan Supabase ve ödeme kontrolleri.

Sonuçta Türkçe bir rapor verir: KIRMIZI (yayını durdurur) → SARI → YEŞİL, her bulgu kanıtı ve
düzeltme önerisiyle birlikte. Sen onaylamadan hiçbir dosyayı değiştirmez.

## Gereksinimler

- Claude Code
- `bash` (3.2 ve üstü) ve `curl` (macOS ve Linux'ta hazır gelir; Windows'ta WSL veya Git Bash)
- `xargs`, `awk`, `sed`, `grep`, `od` — standart araçlar (BSD ve GNU sürümleri desteklenir)

İsteğe bağlı (yoksa ilgili madde "ölçülemedi" diye INFO olarak geçer):

| Araç | Ne için |
|---|---|
| `jq` veya `python3` | `psi.sh` yanıtını ayrıştırma (biri şart), `--cloudflare` ayrıntısı |
| `python3` | JSON-LD geçerliliği, og:image piksel boyutu, LocalBusiness telefon tutarlılığı |
| `openssl` | Sertifika kalan süresi, alan adı (SAN) uyumu, zincir bütünlüğü |
| `dig` | MX/SPF/DMARC, Search Console doğrulama TXT kaydı, DNS-AID |
| `gzip` | `.xml.gz` sitemap'ler |

Skill hiçbir şey kurmaz.

## Kurulum

1. Zip'i aç. Çıkan klasörün adı **`yayin-oncesi`** olmalı ve şu konuma gelmeli:

   ```bash
   mkdir -p ~/.claude/skills
   unzip yayin-oncesi.zip -d ~/.claude/skills/
   ls ~/.claude/skills/yayin-oncesi/SKILL.md   # bu dosya görünmeli
   ```

   Klasör adı skill adıyla aynı olmak zorunda. Zip'ten iç içe bir klasör çıkarsa
   (`yayin-oncesi/yayin-oncesi/…`), içteki klasörü bir üst seviyeye taşı.
   Yalnız tek bir projede kullanmak istersen aynı klasörü o projenin `.claude/skills/` dizinine koy.

2. Claude Code'u yeniden başlat. `/yayin-oncesi` komutu görünür.

## Kullanım

```
/yayin-oncesi https://site.com
/yayin-oncesi https://staging.site.com ~/projeler/site
```

İkinci argüman (repo yolu) isteğe bağlıdır; verirsen kod kontrolleri de yapılır. "Bu site yayına
hazır mı?", "KVKK kontrol", "pre-launch checklist" gibi isteklerde Claude skill'i kendisi de açabilir.

Script'leri tek başına da çalıştırabilirsin:

```bash
S=~/.claude/skills/yayin-oncesi/scripts
bash $S/kontrol.sh https://site.com            # tek sayfa, derin
bash $S/tarama.sh --sayfa 25 https://site.com  # sitemap'ten çok sayfa
bash $S/psi.sh --strateji ikisi https://site.com
```

`scripts/lib/` altındaki dosyalar ortak yardımcılar ve `kontrol.sh`'in ek bölümleridir; ayrıca
çalıştırılmaz, `scripts/` klasörüyle birlikte kopyalanmalıdır.

`kontrol.sh` bayrakları:

| Bayrak | Ne yapar |
|---|---|
| `--profil icerik` | Varsayılan. Ajan hazırlığında içerik/tanıtım sitesi kontrolleri |
| `--profil tum` | Ayrıca API, OAuth, MCP sunucu kartı, A2A ve ödeme protokolü keşif dosyalarını dener |
| `--cloudflare` | URL'yi Cloudflare'in isitagentready.com tarayıcısına gönderir; seviyeyi ve bir sonraki seviye için eksikleri yazar. **Varsayılan kapalı** — açtığında site adresi Cloudflare'e gider |

İkinci konumsal argüman zaman aşımıdır (sn, varsayılan 20).

`tarama.sh` bayrakları:

| Bayrak | Ne yapar |
|---|---|
| `--sayfa N` | Taranacak en fazla sayfa (varsayılan 25, üst sınır 200). Kaynak: robots.txt'deki Sitemap satırları veya `/sitemap.xml` (index'ler açılır, en fazla 12 sitemap dosyası ve 5000 URL); sitemap yoksa ana sayfanın iç bağlantıları. Sayfalar sitemap boyunca eşit aralıkla örneklenir |
| (2. argüman) | İstek başına zaman aşımı, sn (varsayılan 15) |

4 paralel istek atar, her istekten önce 0,4 sn bekler. 25 sayfa tipik olarak 10–30 sn sürer.
Çıktı: sayfa tablosu, gruplu bulgular, en kötü 10 sayfa, PASS/WARN/FAIL sayımı.

`psi.sh` bayrakları:

| Bayrak | Ne yapar |
|---|---|
| `--strateji mobile\|desktop\|ikisi` | Varsayılan `ikisi` |
| `PSI_API_KEY` (ortam değişkeni) | Google Cloud'da PageSpeed Insights API anahtarı. URL'ye değil `X-goog-api-key` başlığına konur. **Anahtarsız istekler paylaşılan kotayı kullanır ve sık sık 429 döner** (Aralık 2026'da anahtarsız günlük kota 0 ölçüldü). Ortamda yoksa claude-seo kuruluysa onun `~/.config/claude-seo/google-api.json` dosyasındaki `api_key` kullanılır (yol `CLAUDE_SEO_GOOGLE_AYAR` ile değişir) |

Not: `psi.sh` URL'yi Google'a gönderir; yalnız herkese açık siteler için kullanın.

Çıkış kodları (üçü için): 0 = FAIL yok, 1 = en az bir FAIL, 2 = kullanım hatası; `psi.sh` için
ayrıca 3 = ölçülemedi (kota, ağ, API hatası). CI'da yayın öncesi adım olarak kullanılabilir.

## İsteğe bağlı: Cloudflare "Is It Agent Ready" MCP sunucusu

Cloudflare'in ajan hazırlığı tarayıcısı anahtarsız bir MCP sunucusu da yayımlıyor
(`https://isitagentready.com/.well-known/mcp/server-card.json`; araç: `scan_site`). Bağlıysa skill
Cloudflare taramasını bu araçla yapar; değilse `kontrol.sh --cloudflare` kullanır. Eklemek için:

```bash
claude mcp add --transport http --scope user isitagentready https://isitagentready.com/mcp
```

Taranan URL her iki yolda da Cloudflare'e gider; skill bunu çalıştırmadan önce söyler.

## İsteğe bağlı: claude-seo eklentisi

Derin SEO/GEO analizi için skill, [claude-seo](https://github.com/AgriciDaniel/claude-seo)
eklentisi kuruluysa ana sayfa ve en önemli 1–2 sayfada `/seo technical`, `/seo schema`, `/seo geo`
komutlarını çalıştırır (tam `/seo audit` yalnız istenirse). Kurmak için Claude Code içinde:

```
/plugin marketplace add AgriciDaniel/claude-seo
/plugin install claude-seo@agricidaniel-claude-seo
```

Kurulu değilse skill kendi script'i ve kontrol listeleriyle çalışır.

## İsteğe bağlı araçlar

Skill bunlar olmadan çalışır; ikinci görüş veya daha derin veri için:

| Araç | Ne işe yarar | Bedel / lisans |
|---|---|---|
| [isitagentready.com](https://isitagentready.com) | Cloudflare'in ajan hazırlığı tarayıcısı (web arayüzü ve API; script'te `--cloudflare`) | Ücretsiz web servisi; URL Cloudflare'e gider |
| [is-agent-ready](https://github.com/erkamyaman/is-agent-ready) | Aynı alanı yerelde inceleyen bağımsız Rust CLI: `npx @erkamyaman/is-agent-ready audit https://site.com` | Ücretsiz, MIT |
| [claude-seo](https://github.com/AgriciDaniel/claude-seo) `/seo-agentic` | Lighthouse Agentic Browsing, erişilebilirlik ağacı, WebMCP, llms.txt, ai-catalog | Ücretsiz, MIT |
| [OpenSEO](https://github.com/every-app/open-seo) | Anahtar kelime, sıralama takibi, backlink, site denetimi; MCP sunucusu ve skill'ler. Yayın sonrası takip için | Kod MIT; veri için ücretli DataForSEO anahtarı veya barındırılan abonelik gerekir |
| [open-seo-mcp-claude-skills](https://github.com/Ryze-AI-Adgent/open-seo-mcp-claude-skills) | Search Console / GA4 verisiyle SEO denetimi ve AI referans trafiği analizi | Skill'ler MIT; canlı veri için ticari Ryze AI MCP bağlayıcısı (plan veya deneme) gerekir |

Yayın öncesi için en çok işe yarayanlar ilk üçü. OpenSEO ve Ryze, site yayına girip Search Console
verisi oluştuktan sonra anlam kazanır.

## Sınırlar

- Script'ler sunucunun döndürdüğü ilk HTML'e bakar. JavaScript ile sonradan çizilen menüleri ve
  banner'ları göremez (bunu "GEO: ham HTML" bölümünde işaretler). Bot koruması (WAF) 403
  döndürebilir. Claude'un tarayıcı aracı varsa çerez banner'ını, mobil görünümü, konsolu ve
  formları gözle de doğrular; yoksa bunları "elle doğrulanacaklar" listesine yazar.
- Bot erişimi testi gerçek bot IP'lerinden yapılmaz; sahte Googlebot'u engelleyen WAF doğru
  çalışıyor olabilir. TTFB tek ölçümdür ve çalıştırdığınız konuma bağlıdır.
- Hangi maddenin hangi araçla ölçüldüğü ve eşiklerin kaynakları: `referans/kapsam.md`.
- Hukuki kontrol listesi Aralık 2026 itibarıyla birincil kaynaklardan (mevzuat.gov.tr, kvkk.gov.tr)
  hazırlandı. Mevzuat değişir; kaynak bağlantıları `referans/hukuk-tr.md` içinde.

## Önemli uyarı

**Bu skill hukuki görüş değildir.** Rapor ve `sablonlar/` altındaki aydınlatma metni ve çerez
politikası iskeletleri yalnızca eksikleri görünür kılmak içindir. Metinleri yayımlamadan önce bir
KVKK / tüketici hukuku uzmanına onaylatın.
