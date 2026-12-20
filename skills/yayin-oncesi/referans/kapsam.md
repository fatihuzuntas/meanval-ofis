# Kapsam matrisi — ne, hangi araçla, neden

Her eksende her madde için ölçüm aracı ve gerekçe. Araç kısaltmaları:

| Kısaltma | Ne |
|---|---|
| `kontrol` | `scripts/kontrol.sh` — tek URL, derin (ana sayfa ve kritik sayfalar) |
| `tarama` | `scripts/tarama.sh` — sitemap'ten çok sayfa, sayfalar arası kontroller |
| `psi` | `scripts/psi.sh` — PageSpeed Insights API (Lighthouse + CrUX) |
| `cf` | Cloudflare "Is It Agent Ready" (MCP aracı `scan_site` veya `kontrol.sh --cloudflare`) |
| `tarayıcı` | Claude'un tarayıcı aracı (Chrome/Playwright): JS sonrası DOM, banner, ekran görüntüsü |
| `claude-seo` | claude-seo eklentisi (`/seo technical`, `/seo schema`, `/seo geo`, `/seo-agentic`) |
| `elle` | Otomatikleşemeyen: hesap erişimi, iş kararı veya hukukçu gerektirir |

Eşik sütununda **(B)** birincil kaynakla doğrulandı (Aralık 2026), **(Y)** yaygın öneri — birincil
kaynakta sayı yok, **(D)** doğrulanmadı. Kaynak numaraları en alttaki listede.

## 1. Teknik SEO

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| Ana sayfa 200, HTTPS'e 301/308 | kontrol | İndekslenemeyen ana sayfa her şeyi durdurur | 200 değil = FAIL |
| Yönlendirme zinciri adım sayısı | kontrol | Her adım gecikme; Google 10 adımdan sonra bırakır | >1 adım WARN (Y); 10 adım sınırı (B)[G1] |
| www/kök ve sondaki eğik çizgi tutarlılığı | kontrol | İki sürüm 200 = yinelenen URL | ikisi 200 ve canonical birleştirmiyorsa WARN |
| robots.txt erişimi, `Disallow: /` | kontrol | Tüm siteyi taramaya kapatır | `*` için `Disallow: /` = FAIL |
| Sitemap varlığı, XML geçerliliği, dev host | kontrol | Keşif; staging adresinin indekslenmesi | dev/önizleme host = FAIL |
| Sitemap URL'leri 200 mü | tarama | Sitemap yalnız kanonik, erişilebilir URL listelemeli [G2] | 4xx/5xx = FAIL; yönlenen = WARN |
| Sitemap URL'si noindex / başka yere canonical | tarama | Çelişkili sinyal; Google sitemap'i kanonik tercih sayar [G2] | WARN |
| robots.txt'nin engellediği sitemap URL'si | tarama | Engelli sayfa taranamaz, noindex görülemez [G3] | WARN (Googlebot grubu, yoksa `*`; en uzun kural) |
| canonical: var, mutlak, aynı host, kendini gösteriyor, hedef 200 | kontrol, tarama | Yanlış canonical sayfayı indeksten düşürebilir; mutlak yol önerilir [G4] | başka host / localhost / hedef 404-5xx = FAIL |
| canonical host ile sitemap host'u | tarama | www/kök karışıklığı | tutarsız = WARN |
| noindex (meta + X-Robots-Tag) | kontrol, tarama | Staging'den sızan en pahalı hata | ana sayfa veya taranan sayfaların ≥%50'si = FAIL |
| 404 davranışı (soft 404) | kontrol | Hata sayfası indekslenir, tarama bütçesi | 5xx = FAIL, 200 = WARN |
| hreflang: kendine referans, karşılıklılık, x-default | tarama | Karşılıksız hreflang yok sayılır [G5] | karşılıksız = WARN; x-default yok = INFO |
| HTML boyutu | tarama | Googlebot HTML'in ilk 2 MB'ını işler [G6] | >2 MB WARN (B) |
| JS'e bağımlı içerik | kontrol, tarama, tarayıcı | Ham HTML boşsa içerik render'a kalır; SSR/ön-render önerilir [G7] | <50 kelime WARN; boş SPA kökü + <100 kelime WARN |
| Search Console'a sitemap gönderimi, URL Denetimi | elle | Hesap erişimi gerekir | — |

## 2. Sayfa içi

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| `<title>` var, uzunluk | kontrol, tarama | SERP başlığı; Google uzunluk sınırı koymaz, cihaz genişliğine göre keser [G8] | yok = FAIL; >60 kr WARN (Y) |
| meta description var, uzunluk | kontrol, tarama | Snippet adayı; Google sınır koymaz [G9] | yok WARN; 50–160 kr dışı (Y) |
| Yinelenen title / description | tarama | Şablondan gelen aynı başlık sık hata | WARN |
| H1 sayısı | kontrol, tarama | Konu sinyali, erişilebilirlik başlık yapısı | 0 = WARN; >1 INFO (Y) |
| `html lang` | kontrol, tarama | Ekran okuyucu, dil hedefleme | yok = WARN |
| Open Graph (`og:title`, `og:image`) ve `twitter:card` | kontrol, tarama | Paylaşım önizlemesi | yok = WARN |
| İç bağlantı sayısı, kırık iç bağlantı | kontrol (ilk 20), tarama (sayı) | Tarama ve kullanıcı akışı | 0 iç bağlantı WARN; kırık WARN |
| Karışık içerik | kontrol, tarama | HTTPS sayfada http:// script tarayıcıda engellenir | aktif = FAIL, medya = WARN |
| Başlık hiyerarşisi atlamasız (H1→H2→H3) | claude-seo, tarayıcı | Erişilebilirlik ve yapı | — |

## 3. İçerik

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| Görünür kelime sayısı (ince içerik) | kontrol, tarama | Yalnız gözden geçirme işareti: Google tercih ettiği kelime sayısı olmadığını söylüyor [G10] | <50 WARN (büyük olasılıkla JS/boş), 50–199 INFO (Y) |
| Lorem ipsum, TODO, "Yakında", İngilizce şablon metni | kontrol | Şablon kalıntısı, güven | WARN |
| Sahte istatistik/referans, dil uyumu | tarayıcı + elle | İçeriğin doğruluğunu yalnız sahibi bilir | — |
| E-E-A-T, "kim/nasıl/neden" [G10] | claude-seo (`/seo content`) | Kalite değerlendirmesi | — |

## 4. Görseller

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| `alt` özniteliği olmayan görsel oranı | tarama, psi (`image-alt`) | Google alt metni görseli anlamak için kullanır; erişilebilirlik [G11] | ≥1 eksik WARN |
| og:image 200, Content-Type, boyut (px, bayt) | kontrol (python3 ile px) | Kırık önizleme | 200 değil WARN; <200 px WARN; 1200×630 (Y); >5 MB WARN (Y) |
| favicon, apple-touch-icon, manifest 200 | kontrol | Sekme/SERP simgesi | 200 değil WARN |
| Modern biçim, boyutlandırma, lazy-load, LCP görseli | psi (fırsatlar), claude-seo (`/seo images`) | LCP ve bant genişliği | PSI fırsat listesi |

## 5. Yapılandırılmış veri

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| JSON-LD var ve JSON olarak geçerli | kontrol | Zengin sonuç ve varlık anlaşılırlığı | yok WARN, geçersiz WARN |
| Sayfa başına JSON-LD türleri | tarama | Şablon tutarlılığı | INFO |
| Organization/Person `sameAs` | kontrol | Varlık eşleştirmesi (GEO) | INFO |
| LocalBusiness zorunlu alanları (name, address) ve telefon | kontrol (python3) | Yerel sonuçlar [G12] | eksik WARN |
| Google zengin sonuç uygunluğu, kullanımdan kalkmış türler | claude-seo (`/seo schema`), elle (Zengin Sonuçlar Testi) | Türlere özgü kurallar sık değişir | — |

## 6. Performans / Core Web Vitals

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| Lighthouse kategori puanları | psi | Özet sinyal | 90–100 iyi, 50–89 iyileştirme, 0–49 kötü (B)[W7] |
| Lab LCP / CLS / FCP | psi | Yükleme ve kararlılık | LCP ≤2,5 sn / >4 sn; CLS ≤0,1 / >0,25; FCP ≤1,8 sn / >3 sn (B)[W1–W4] |
| Lab TBT | psi | INP'nin laboratuvar vekili | mobil 200/600 ms, masaüstü 150/350 ms (B)[W6] |
| Lab Speed Index | psi | Görsel ilerleme | mobil 3,4/5,8 sn, masaüstü 1,3/2,3 sn (B)[W8] |
| Alan (CrUX) LCP, INP, CLS — 75. yüzdelik | psi | Gerçek kullanıcı deneyimi; Search'te sayfa deneyimi | INP ≤200 / >500 ms (B)[W2]; diğerleri yukarıda |
| TTFB (tek ölçüm) | kontrol | Sunucu/önbellek gecikmesi | ≤0,8 sn iyi, >1,8 sn kötü (B)[W5] |
| Sıkıştırma (br/gzip), HTTP/2, HTTP/3 | kontrol | Aktarım boyutu ve paralellik | sıkıştırma yok WARN; HTTP/3 isteğe bağlı |
| Statik varlık Cache-Control | kontrol | Tekrar ziyaret hızı | yok/no-store WARN; <7 gün INFO; sürümlü dosyada 1 yıl (Y) |

## 7. Mobil ve erişilebilirlik

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| viewport | kontrol | Mobil öncelikli indeksleme | yok = FAIL |
| Lighthouse erişilebilirlik denetimleri | psi | Kontrast, ad, rol, alt metin | başarısız denetim WARN |
| Mobil görünüm ekran görüntüsü, dokunma hedefleri, taşma | tarayıcı | Görsel doğrulama | — |
| Klavye ile gezinme, odak sırası | tarayıcı + elle | Otomatik denetim kapsamaz | — |

## 8. GEO / yapay zekâ görünürlüğü

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| İçerik JS'siz okunabiliyor | kontrol, tarama | AI tarayıcılarının çoğu JS çalıştırmaz (D: satıcı belgesi yok, yaygın gözlem) | bkz. §1 |
| Bot erişimi: Googlebot, bingbot, GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot vs. tarayıcı | kontrol | WAF/bot koruması AI botlarını 403/challenge ile kesebilir | durum veya gövde farkı WARN |
| robots.txt AI bot kararları (arama vs eğitim) | kontrol, cf | Arama botu engeli AI yanıtlarını etkiler, eğitim botu engeli etkilemez [C3] | INFO |
| Soru biçimli başlıklar, SSS | kontrol | Alıntılanabilir yanıt blokları | INFO |
| Yazar, `datePublished`/`dateModified` | kontrol | Güncellik ve kaynak gösterimi | INFO |
| Hakkında / iletişim bağlantısı, `sameAs` | kontrol | Varlık netliği | INFO |
| `llms.txt` (ilk satır H1) | kontrol | İsteğe bağlı; Google Arama kullanmıyor [G13] | biçim bozuksa WARN |
| AI yanıtlarında marka görünürlüğü, alıntı oranı | claude-seo (`/seo geo`) | Derin analiz, dış veri | — |

## 9. Ajan hazırlığı

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| Content Signals / Content-Usage | kontrol, cf | Kullanım tercihi makinece okunur [C2] | yok INFO; anahtar tanınmıyorsa WARN |
| Link başlıkları (api-catalog, service-desc, service-doc, describedby, ai-catalog/ard; alternate) | kontrol, cf | HTML ayrıştırmadan keşif [C4] | INFO |
| Markdown pazarlığı + iki yanıtta `Vary: Accept` | kontrol, cf | Önbellek karışmaması [C5] | Vary eksik WARN |
| Search for Agents | kontrol, cf | Tek istekle arama [C6]; seviyeyi etkilemez | INFO |
| DNS-AID (SVCB/HTTPS, `_index` TXT) | kontrol (dig), cf | Ajan uç noktası keşfi [C7] | INFO |
| `/.well-known/` catch-all 200 | kontrol | Sahte keşif dosyası | WARN |
| API/OAuth/MCP/A2A/ödeme keşfi | kontrol `--profil tum`, cf | Yalnız API/ajan hizmeti sunan siteler | INFO |
| Cloudflare seviyesi ve sonraki seviye gereksinimleri | cf | Dış ölçüt, yerel bulgularla karşılaştırma | INFO |
| Lighthouse Agentic Browsing, erişilebilirlik ağacı, WebMCP | claude-seo (`/seo-agentic`) | Tarayıcı gerektirir | — |

## 10. Güvenlik, TLS, DNS, e-posta

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| Sertifika kalan gün (ana host ve www/kök varyantı) | kontrol (openssl) | Süresi dolan sertifika siteyi kapatır | 90 günlükte <14 gün FAIL, <30 gün WARN; kısa ömürlüde ölçekli: FAIL < min(14, ömür/6), WARN < min(30, ömür/3). Let's Encrypt 90 günlüğü 60. günde, 6 günlüğü 3. günde yenilemeyi öneriyor ve 2028'e kadar 45 güne iniyor [L1] (eşik sayıları Y) |
| Zincir ve alan adı (SAN) uyumu | kontrol (curl + openssl) | Eksik ara sertifika bazı istemcileri keser | SAN uyumsuz FAIL; eksik ara WARN |
| Güvenlik başlıkları (HSTS, CSP, nosniff, Referrer, Permissions, frame) | kontrol | XSS, clickjacking, sızıntı | yok WARN |
| Çerez bayrakları (Secure, HttpOnly, SameSite) | kontrol | Oturum çalınması; `SameSite=None` Secure'suz reddedilir [M1] | WARN |
| MX, SPF (tek kayıt), DMARC | kontrol (dig) | Form bildirimlerinin spam'e düşmemesi; SPF tek kayıt [R1], DMARC [R2] | formlu sitede eksik WARN, değilse INFO |
| DKIM | elle | Seçici adı bilinmeden DNS'ten ölçülemez | — |
| `.env`, sır, test anahtarı | kontrol (HTML), kod taraması (repo) | Sızıntı | FAIL |
| Yedekleme, uptime izleme | elle | Altyapı erişimi | — |

## 11. Analitik ve Search Console

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| Search Console doğrulama izi (meta / DNS TXT) | kontrol | Mülk kurulmuş mu [G14] | yok INFO (başka yöntemle doğrulanmış olabilir) |
| Bing doğrulama (`msvalidate.01`, BingSiteAuth.xml) | kontrol | Bing/Copilot görünürlüğü | yok INFO (D: Bing belgesi JS ile yüklendiği için metin okunamadı) |
| GA4 / GTM varlığı | kontrol | Ölçüm kurulu mu | INFO |
| Consent Mode v2 (`ad_user_data`, `ad_personalization`) | kontrol | AEA'da Google Ads ölçümü [G15] | Ads varken v2 yok WARN |
| Rıza reddinde verinin gitmediği | tarayıcı | Ağ isteği gözlemi | KIRMIZI (doğrulanırsa) |
| Search Console'da sitemap gönderimi, kapsam raporu | elle | Hesap erişimi | — |

## 12. Yerel SEO

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| LocalBusiness şeması ve sayfada NAP | kontrol | Yerel paket ve harita [G12] | şema yok ama NAP var: INFO |
| Şema telefonu = sayfa telefonu | kontrol (python3) | NAP tutarlılığı | uyumsuz WARN |
| Google İşletme Profili, dizin kayıtları (citation) | elle / claude-seo (`/seo local`) | Hesap ve dış kaynak | — |

## 13. Hukuk

| Madde | Araç | Neden | Eşik / kaynak |
|---|---|---|---|
| Aydınlatma/çerez/mesafeli satış bağlantıları ve 2xx | kontrol | KVKK, 6563 | kırık = FAIL |
| İlk HTML'de takip script'i, rıza aracı ipucu | kontrol | Rıza öncesi yükleme | WARN; tarayıcıda doğrulanırsa KIRMIZI |
| Üçüncü taraf alan adı envanteri | kontrol | Yurt dışı aktarım | INFO |
| Çerez banner'ı (Reddet eşitliği, rıza öncesi istek) | tarayıcı | JS ile çalışır | — |
| Form alanı ↔ aydınlatma metni içeriği | tarayıcı + `hukuk-tr.md` | Metin karşılaştırması | — |
| Metinlerin hukuki onayı | elle (hukukçu) | Hukuki görüş | — |

## Bot UA kaynakları

`kontrol.sh` bot erişimi testinde kullanılan dizgeler:

| Bot | Durum | Kaynak |
|---|---|---|
| Googlebot (akıllı telefon) | (B) — `W.X.Y.Z` yerine sabit Chrome sürümü yazıldı | [G16] |
| GPTBot, OAI-SearchBot | (B) "version number may change" | [O1] |
| PerplexityBot | (B) | [P1] |
| ClaudeBot | (D) Anthropic yalnız `ClaudeBot` jetonunu ve iletişim adresini yayımlıyor; tam dizge yaygın gözlem | [A1] |
| bingbot | (D) Bing'in tarayıcı sayfası JS ile yükleniyor, metin doğrulanamadı; yaygın dizge kullanıldı | [B1] |

İstekler gerçek bot IP'lerinden gelmez: WAF sahte Googlebot/bingbot'u engelliyorsa bu doğru bir
korumadır. WARN çıkarsa Search Console URL Denetimi ve WAF kayıtlarıyla doğrulayın.

## KIRMIZI ölçütleri (rapor) ve kaynakları

| KIRMIZI | Ölçen | Kaynak |
|---|---|---|
| noindex (ana sayfa veya site geneli), `Disallow: /` | kontrol, tarama | [G3] |
| Başka host'a / localhost'a canonical; canonical hedefi 404/5xx | kontrol, tarama | [G4] |
| Sitemap URL'lerinde 4xx/5xx | tarama | [G2] |
| Sertifika süresi dolmuş, <14 gün (kısa ömürlüde ölçekli), SAN uyumsuz | kontrol | (Y) [L1] |
| Ana sayfa 200 değil, HTTP'de içerik, aktif karışık içerik, viewport yok | kontrol | — |
| Mobil performans <50 **ve** CrUX alan verisinde "kötü" metrik | psi | [W7], [W1–W2] |
| Rıza öncesi takip (tarayıcıda doğrulanmış), eksik aydınlatma, e-ticarette eksik ön bilgilendirme | tarayıcı, hukuk | `hukuk-tr.md` |
| Sır sızıntısı, test CAPTCHA, yer tutucu analitik kimliği | kontrol, kod | — |

## Kaynaklar (Aralık 2026'da okundu)

- [G1] Google — HTTP durum kodları, "follow up to 10 redirect hops": https://developers.google.com/crawling/docs/troubleshooting/http-status-codes
- [G2] Google — Sitemap oluşturma, kanonik URL'ler: https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap
- [G3] Google — noindex, robots.txt ile engellenen sayfada görülmez: https://developers.google.com/search/docs/crawling-indexing/block-indexing
- [G4] Google — Yinelenen URL'ler, mutlak canonical: https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls
- [G5] Google — Yerelleştirilmiş sürümler, karşılıklılık ve x-default: https://developers.google.com/search/docs/specialty/international/localized-versions
- [G6] Google — Googlebot ilk 2 MB: https://developers.google.com/search/docs/crawling-indexing/googlebot
- [G7] Google — JavaScript SEO temelleri: https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics
- [G8] Google — Başlık bağlantıları, uzunluk sınırı yok: https://developers.google.com/search/docs/appearance/title-link
- [G9] Google — Snippet, meta description sınırı yok: https://developers.google.com/search/docs/appearance/snippet
- [G10] Google — Faydalı içerik, "preferred word count? (No, we don't.)": https://developers.google.com/search/docs/fundamentals/creating-helpful-content
- [G11] Google — Görsel SEO, alt metin: https://developers.google.com/search/docs/appearance/google-images
- [G12] Google — LocalBusiness yapılandırılmış verisi: https://developers.google.com/search/docs/appearance/structured-data/local-business
- [G13] Google — AI özellikleri ve siteniz: https://developers.google.com/search/docs/appearance/ai-features
- [G14] Search Console — HTML etiketiyle doğrulama: https://support.google.com/webmasters/answer/9008080
- [G15] Google — Consent Mode, `ad_user_data` / `ad_personalization`: https://developers.google.com/tag-platform/security/guides/consent
- [G16] Google — Googlebot UA dizgeleri: https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers
- [W1] web.dev LCP: https://web.dev/articles/lcp · [W2] INP: https://web.dev/articles/inp · [W3] CLS: https://web.dev/articles/cls · [W4] FCP: https://web.dev/articles/fcp · [W5] TTFB: https://web.dev/articles/ttfb
- [W6] Lighthouse TBT bantları: https://developer.chrome.com/docs/lighthouse/performance/lighthouse-total-blocking-time
- [W7] Lighthouse puan bantları: https://developer.chrome.com/docs/lighthouse/performance/performance-scoring
- [W8] Lighthouse Speed Index bantları: https://developer.chrome.com/docs/lighthouse/performance/speed-index
- [W9] CWV eşiklerinin tanımı (75. yüzdelik): https://web.dev/articles/defining-core-web-vitals-thresholds
- [PSI] PageSpeed Insights API v5: https://developers.google.com/speed/docs/insights/v5/about · yanıt alanları: https://developers.google.com/speed/docs/insights/v5/reference/pagespeedapi/runpagespeed · API anahtarı başlığı: https://cloud.google.com/docs/authentication/api-keys-use
- [O1] OpenAI botları: https://platform.openai.com/docs/bots
- [P1] Perplexity botları: https://docs.perplexity.ai/guides/bots
- [A1] Anthropic tarayıcıları: https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler
- [B1] Bing tarayıcıları: https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0
- [C2]–[C7] Cloudflare agent-skills (content-signals, link-headers, markdown-negotiation, search-for-agents, dns-aid, ai-rules): https://isitagentready.com/.well-known/agent-skills/index.json
- [L1] Let's Encrypt SSS — "renewing 90 day certificates every 60 days and six day certificates every three days": https://letsencrypt.org/docs/faq/ · 45 güne iniş: https://letsencrypt.org/2025/12/02/from-90-to-45
- [M1] MDN Set-Cookie (`SameSite=None; Secure`): https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie
- [R1] RFC 7208 §3.2 (tek SPF kaydı): https://www.rfc-editor.org/rfc/rfc7208 · [R2] RFC 7489 (DMARC): https://www.rfc-editor.org/rfc/rfc7489 · RFC 7505 (null MX)
