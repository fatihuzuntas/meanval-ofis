# SEO, GEO ve teknik kontrol listesi

Dört bölüm: (A) `scripts/kontrol.sh`'in temel kontrolleri ve **neden** önemli oldukları;
(B) script'lerin göremedikleri — tarayıcı veya elle yapılacaklar; (C) rapor puanlaması; (D) ajan hazırlığı.
Tüm maddelerin araç eşlemesi, eşikleri ve kaynakları: `referans/kapsam.md`.

## A. Script'in kontrolleri — neden

| Kontrol | Neden | Ne zaman KIRMIZI |
|---|---|---|
| HTTP → HTTPS 301/308 | Tek kanonik sürüm; tarayıcı uyarısı ve sıralama sinyali. 302 geçici sayılır, sinyal aktarımı belirsiz. | HTTP'de içerik sunuluyorsa |
| www / kök tutarlılığı | İkisi de 200 dönerse yinelenen içerik ve bölünen bağlantı değeri. | — (SARI) |
| Son durum kodu | Ana sayfa 200 değilse hiçbir şey indekslenmez. | 200 değilse |
| HSTS | HTTPS'e zorlamayı tarayıcıya kalıcı öğretir; SSL stripping'e karşı. | — |
| CSP | XSS etkisini sınırlar; üçüncü taraf script envanteri çıkarır. | — |
| X-Content-Type-Options, Referrer-Policy, Permissions-Policy | MIME koklama, URL sızıntısı, gereksiz tarayıcı API izni. | — |
| X-Frame-Options / `frame-ancestors` | Clickjacking (özellikle form/ödeme sayfaları). | — |
| `X-Robots-Tag: noindex`, `<meta name="robots" content="noindex">` | Staging'den prod'a sızan en yaygın ve en pahalı hata: site arama sonuçlarından kaybolur. | Her zaman |
| robots.txt `Disallow: /` (`User-agent: *`) | Tüm siteyi taramaya kapatır. | Her zaman |
| robots.txt `Sitemap:` satırı | Arama motorlarının sitemap'i bulmasının standart yolu. | — |
| AI bot kuralları (GPTBot, ClaudeBot, Google-Extended, PerplexityBot, CCBot) | Bilgi amaçlı. Engellemek bir **tercih**: içeriğin yapay zekâ yanıtlarında görünmesini istiyorsanız engellemeyin; eğitimde kullanılmasını istemiyorsanız engelleyin. `Google-Extended` yalnız robots.txt'de kontrol amaçlı bir token'dır, ayrı tarayıcı değildir ve Google Arama'daki görünürlüğü etkilemez. | — |
| sitemap.xml | Geçerli XML, URL sayısı, içinde localhost/staging/önizleme alan adı olmaması. | Dev/önizleme host'u varsa |
| `/llms.txt` | İsteğe bağlı bir topluluk önerisi. **Google Arama kullanmıyor** (bkz. aşağıdaki kaynak). Yoksa sorun değil. | Asla |
| `/.well-known/security.txt` | Güvenlik açığı bildirimi için iletişim noktası (RFC 9116). | Asla |
| `<html lang>` | Ekran okuyucu, çeviri, dil hedefleme. | — |
| `<title>` | SERP başlığı; ~60 karakteri aşan kısım kesilebilir. | Yoksa |
| meta description | SERP snippet adayı; 50–160 karakter pratik aralık. | — |
| canonical | Yinelenen URL'leri tek sürümde toplar. Başka alan adına veya localhost'a işaret eden canonical sayfayı indeksten düşürebilir. | Başka host / localhost |
| Open Graph (`og:title`, `og:description`, `og:image`), `twitter:card` | WhatsApp, LinkedIn, X, Slack önizlemeleri. `og:image` mutlak https URL olmalı. | — |
| viewport | Mobil öncelikli indeksleme; yoksa mobilde masaüstü düzeni küçülür. | Yoksa |
| favicon / apple-touch-icon | SERP'te ve sekmede marka; yoksa genel ikon. | — |
| JSON-LD | Zengin sonuç uygunluğu ve varlık (entity) anlaşılırlığı — GEO için de temel. | — |
| Tek H1 | Sayfa konusunun net sinyali; erişilebilirlik başlık hiyerarşisi. | — |
| Olmayan sayfa → 404/410 | "Soft 404" (200 dönen hata sayfası veya ana sayfaya yönlendirme) tarama bütçesini harcar, hatalı sayfa indekslenir. | 5xx |
| Karışık içerik | HTTPS sayfada `http://` script/iframe/stylesheet tarayıcıda engellenir → bozuk sayfa. | Aktif içerik |
| localhost / staging / `*.vercel.app` vb. bağlantılar | Build sırasında sabitlenmiş ortam URL'leri; kırık bağlantı ve önizleme sitesinin indekslenmesi. | localhost |
| Yer tutucu analitik kimliği (`GTM-XXXX`, `G-XXXXXXX`, `UA-XXXX`) | Şablondan kalmış; analitik hiç çalışmıyor veya yanlış hesaba veri gidiyor. | Her zaman |
| Test CAPTCHA anahtarı (reCAPTCHA `6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI`, Turnstile `1x…AA`, `2x…AB`, `1x…BB`, `2x…BB`, `3x…FF`) | Test anahtarları her isteği geçirir (veya hep engeller): formlar spama açık ya da çalışmaz. | Her zaman |
| Stripe `pk_test_` | Canlıda test modu ödeme; gerçek tahsilat yok. | — (SARI; ödeme sayfasında KIRMIZI say) |
| `example.com/.org` bağlantısı, lorem ipsum, "TODO/Yakında/Coming soon" | Şablon kalıntısı; güven kaybı, thin content. | — |
| TR sayfada İngilizce şablon metni ("Submit", "Read more"…) | Dil karışıklığı; kullanıcı güveni ve `lang` tutarlılığı. | — |
| Üçüncü taraf envanteri | Her harici alan adı IP aktarımı demek: aydınlatma, yurt dışı aktarım, çerez kapsamı (bkz. `hukuk-tr.md` §13). Oturum kaydı aracı ayrıca uyarılır. | — |
| İç bağlantılar (ilk 20) | Kırık menü/footer bağlantısı; tarama ve kullanıcı deneyimi. | — (SARI) |
| İlk yüklemede takip script'leri | KVKK çerez rızası (bkz. `hukuk-tr.md` §5). Script yalnız HTML'de referans arar; gerçekte rıza öncesi yüklenip yüklenmediğini **tarayıcıda** doğrulayın. | — (tarayıcıda doğrulanırsa KIRMIZI) |
| Hukuki bağlantı ipuçları | Footer'da aydınlatma/çerez/gizlilik/mesafeli satış/iade/iletişim bağlantıları var mı ve 2xx dönüyor mu. | Kırık bağlantı |

Ek kontroller (TLS süresi, HTTP/2-3, sıkıştırma, önbellek, TTFB, yönlendirme zinciri, çerez bayrakları,
e-posta DNS, Search Console/Bing doğrulama izi, GA4/GTM ve Consent Mode, simge/og:image dosyaları,
eğik çizgi tutarlılığı, GEO: JS bağımlılığı, bot erişimi, alıntılanabilirlik, yerel işletme) için
araç, eşik ve kaynak: `referans/kapsam.md`. Çok sayfalı kontroller `scripts/tarama.sh`, performans
`scripts/psi.sh`.

Script'lerin sınırları: yalnız sunucunun döndürdüğü **ilk HTML**'e bakar (JS ile sonradan eklenen
menü, banner, meta etiketleri göremez); WAF/bot koruması 403 dönebilir. Bu durumlarda tarayıcı
aracıyla veya elle doğrulayın.

## B. Script'lerin göremedikleri

Aşağıdakiler dışında kalan her madde `kontrol.sh`, `tarama.sh`, `psi.sh` veya Cloudflare tarayıcısıyla
ölçülüyor (`referans/kapsam.md`).

### Tarayıcı aracıyla
- [ ] Çerez banner'ı: rıza öncesi ağ istekleri ve çerezler; Reddet ile Kabul et eşit mi; tercih değiştirilebiliyor mu.
- [ ] Mobil görünüm ekran görüntüsü (taşma, dokunma hedefi, yapışkan öğelerin içeriği örtmesi).
- [ ] JS sonrası içerik: ham HTML ile render edilmiş DOM arasında başlık, metin, bağlantı farkı.
- [ ] Konsol hataları ve başarısız ağ istekleri.
- [ ] Form doğrulaması: zorunlu alan, hata mesajı, aydınlatma bağlantısı, ayrı ve işaretsiz rıza kutusu — **gönderim yapmadan**.

### Elle (hesap erişimi veya karar gerektirir)
- [ ] **Google Search Console**'a alan adını ekleyin (DNS ile Domain mülkü), sitemap'i gönderin, ana sayfayı URL Denetimi ile test edin.
- [ ] Bing Webmaster Tools (Search Console'dan içe aktarılabilir).
- [ ] **Google İşletme Profili** (yerel işletmeyse), adres/telefon sitedekiyle aynı.
- [ ] Analitikte gerçekten veri geldiği ve **rıza reddedilince** gitmediği (tarayıcı gözlemiyle birlikte).
- [ ] DKIM (seçici adı bilinmeden DNS'ten ölçülemez); iletişim formunun gerçekten e-posta ulaştırdığı.
- [ ] Eski siteden geçişte **301 haritası** ve Search Console adres değişikliği aracı.
- [ ] Yedekleme ve uptime izleme.
- [ ] Hukuki metinlerin bir KVKK/tüketici hukuku uzmanınca onayı.

### claude-seo ile derinleştirme
- `/seo technical`, `/seo schema`, `/seo geo` (ve gerekiyorsa `/seo-agentic`) ana sayfa ve en önemli 1–2 sayfada.
- Google zengin sonuç uygunluğu: https://search.google.com/test/rich-results (türlere özgü kurallar sık değişir).
- `llms.txt` isteğe bağlı; Google Arama "AI metin dosyaları"nı kullanmadığını belirtiyor:
  https://developers.google.com/search/docs/appearance/ai-features

## C. Puanlama (rapor için)

Amaç sıralama değil, karar: **yayına çıkılır mı**. Her bulgu bir eksene ve bir renge yazılır.

| Eksen | Kapsam | KIRMIZI örnekleri |
|---|---|---|
| Hukuk | KVKK, çerez, 6563/mesafeli satış, 5651, abonelik | Veri toplayan sitede aydınlatma yok; tarayıcıda doğrulanmış rıza öncesi takip; e-ticarette ön bilgilendirme/cayma yok |
| İndekslenme / teknik SEO | robots, sitemap, noindex, canonical, hreflang, yönlendirme | noindex (ana sayfa/site geneli), `Disallow: /`, başka host'a canonical, canonical hedefi 404/5xx, sitemap URL'lerinde 4xx/5xx |
| Sayfa içi ve içerik | title, description, H1, OG, kalıntılar, kırık bağlantı | Ana akışta lorem ipsum / kırık ödeme-iletişim bağlantısı; title yok |
| Performans / CWV | PSI lab + CrUX, TTFB, sıkıştırma, önbellek | Mobil performans <50 **ve** alan verisinde "kötü" metrik |
| Mobil ve erişilebilirlik | viewport, Lighthouse a11y, tarayıcı gözlemi | viewport yok |
| GEO ve ajan hazırlığı | JS bağımlılığı, bot erişimi, AI bot kuralları, Content Signals, Cloudflare seviyesi | — (yalnız SARI/INFO; AI arama botlarının istemeden engellenmesi SARI) |
| Güvenlik / TLS / e-posta | HTTPS, sertifika, başlıklar, çerez bayrakları, SPF/DMARC, sırlar | Sertifika süresi dolmuş, <14 gün (kısa ömürlüde ölçekli) veya ad uyumsuz; aktif karışık içerik; commit'li `.env`; test CAPTCHA/yer tutucu kimlik |
| Analitik ve Search Console | doğrulama izi, GA4/GTM, Consent Mode | — (Consent Mode/doğrulama eksikliği SARI veya elle) |
| Yerel | LocalBusiness, NAP | — |

Eşiklerin kaynakları `referans/kapsam.md` "KIRMIZI ölçütleri" tablosunda.

Karar kuralı (eksen başına ve genel):

| Durum | Karar |
|---|---|
| Herhangi bir eksende ≥1 KIRMIZI | **HAZIR DEĞİL** |
| KIRMIZI yok, toplam SARI > 5 veya Hukuk ekseninde ≥1 SARI | **KOŞULLU HAZIR** — SARI'lar için tarih ver |
| KIRMIZI yok, SARI ≤ 5 ve Hukuk temiz | **HAZIR** |

INFO bulguları puana girmez. "Elle doğrulanacaklar" tamamlanmadan HAZIR denmez; en fazla KOŞULLU HAZIR.

## D. Ajan hazırlığı (agent readiness)

Yapay zekâ ajanlarının siteyi bulması, okuması ve kullanım tercihlerinizi anlaması için sinyaller.
Ölçüt seti Cloudflare'in **Is Your Site Agent-Ready?** tarayıcısından (https://isitagentready.com)
alındı; her kontrolün neye baktığı tarayıcının API çıktısındaki kanıt adımlarından ve
`https://isitagentready.com/.well-known/agent-skills/<ad>/SKILL.md` belgelerinden doğrulandı
(Aralık 2026). **Hiçbiri yasal zorunluluk veya Google sıralama sinyali değildir**; eksiklik yayını
durdurmaz. Script yokluğu INFO, yanlış yapılandırmayı WARN olarak raporlar.

Varsayılan profil **içerik sitesi**: Cloudflare'in "Content Site" profilindeki sekiz kontrol
(robotsTxt, sitemap, linkHeaders, dnsAid, markdownNegotiation, searchForAgents, robotsTxtAiRules,
contentSignals). API, OAuth, MCP sunucu kartı, A2A, ödeme protokolleri (x402, UCP, ACP…) yalnız
`--profil tum` ile denenir; API veya ajan hizmeti sunmayan bir tanıtım sitesinde eksik olmaları
beklenen durumdur.

| Kontrol | Neye bakar | Neden | Nasıl düzeltilir |
|---|---|---|---|
| Content Signals | robots.txt'de `Content-Signal:` satırı: anahtarlar `search`, `ai-input`, `ai-train`, değerler `yes`/`no`. IETF aipref `Content-Usage:` da kabul edilir: etiketler `train-ai`, `ai-use`, `search`, değerler küçük harf `y`/`n` (ör. `Content-Usage: train-ai=n, search=y`). | İçeriğin arama, AI yanıtı (RAG) ve model eğitiminde kullanımına dair tercihi makinece okunur biçimde bildirir. | İlgili `User-agent` grubuna ekleyin: `Content-Signal: search=yes, ai-input=yes, ai-train=no` (şablon: `sablonlar/robots.txt`). Cloudflare'in örneği `ai-input=no` kullanıyor; hangisi tercih meselesi. Cloudflare'de AI Crawl Control panelinden de ayarlanır. |
| AI bot kuralları | robots.txt'de AI tarayıcılarına özel `User-agent` grupları. Cloudflare yalnız `*` grubunu da geçer sayar. | Arama botlarını (OAI-SearchBot, Claude-SearchBot, PerplexityBot…) engellemek AI yanıtlarında görünmeyi etkiler; eğitim botlarını (GPTBot, ClaudeBot, Google-Extended, CCBot…) engellemek etkilemez. Kullanıcı tetiklemeli getiriciler (ChatGPT-User vb.) robots.txt'ye uymayabilir: gizli alanları kimlik doğrulamayla koruyun. | Bilinçli karar verip ayrı gruplar yazın. |
| Link başlıkları | Ana sayfa yanıtında RFC 8288 `Link` başlığı ve `api-catalog`, `service-desc`, `service-doc`, `describedby`, `ai-catalog`/`ard` rel değerleri. `alternate` belgede yok ama tarayıcı "agent-useful" sayıyor (blog.cloudflare.com taramasında gözlendi, Aralık 2026). `preload`, `sitemap` sayılmıyor. | Ajan HTML'i ayrıştırmadan makinece okunur kaynaklara ulaşır. | nginx: `add_header Link '</llms.txt>; rel="describedby"; type="text/plain"' always;` — Cloudflare'de Transform Rules veya Workers. |
| Markdown pazarlığı | Sayfaya `Accept: text/markdown` ile istek → `Content-Type: text/markdown; charset=utf-8`; **hem HTML hem Markdown** yanıtında `Vary: Accept` (script ikisini de denetler). Accept başlığı olmayan isteklere HTML dönmeye devam eder. | Ajanlar daha az token ile temiz metin alır. `Vary: Accept` yoksa CDN önbelleği HTML ve Markdown sürümlerini karıştırabilir. | Cloudflare'de "Markdown for Agents" ayarı (desteklenen planlarda). Next.js: `next.config` `rewrites` içinde `has: [{ type: 'header', key: 'accept', value: '(.*)text/markdown(.*)' }]` ile Markdown üreten bir route'a yönlendirme. Astro: `.md.ts` statik dosya endpoint'i ile her sayfanın Markdown sürümünü üretip aynı sunucu kuralıyla yönlendirme. nginx örneği için `/seo-agentic`. |
| Search for Agents | `GET /.well-known/search?q=…` başarılı yanıtta `Content-Type: text/markdown` ve `Accept-Query` başlığı, gövde `# Search results` ile başlar (tarayıcı en az birini arar). İndeks hazır değilse HTML yerine açık hata (`503` + `Retry-After`). Duyuru: `<meta name="agent:endpoint">` (+ `agent:instructions`, `agent:method`) veya Markdown front-matter'da `agent: endpoint:`. Sonucu yalnız uç noktanın kendisi belirler; **bilgi amaçlıdır, seviyeyi etkilemez**. | Ajan tüm siteyi taramak yerine tek istekle arar. | Cloudflare'de zone için Search for Agents açılınca AI Search indeksi, uç nokta ve meta etiketleri otomatik gelir; yoksa site arama motorunuzu bu yola Markdown döndürecek şekilde bağlayın. İçerik sitesi için düşük öncelik. |
| DNS-AID | DNS-over-HTTPS ile `_index._agents`, `_a2a._agents`, `_mcp._agents` adlarında SVCB kaydı (ve `_index`'te TXT). Belge SVCB diyor; tarayıcının API kanıtında HTTPS (tip 65) da sorgulanıyor ve kabul ediliyor (blog.cloudflare.com'da yalnız HTTPS kaydıyla "pass", Aralık 2026). Script `dig` ile TYPE64, TYPE65 ve `_index` TXT sorar; eski `dig` sürümlerinin `\#` biçimini de okur. | Ajan uç noktalarının (A2A, MCP) DNS'ten keşfi. | Yalnız ajan veya MCP uç noktası yayımlıyorsanız. Her protokol için ajanın kendi adında ServiceMode SVCB (`alpn=h2,h3 proto=mcp path=/mcp`), `_mcp._agents`/`_a2a._agents`'ta AliasMode (öncelik 0), katalog için `_index._agents`; `alpn`'e protokol adı yazılmaz; mümkünse DNSSEC. |
| `/.well-known/` keşif dosyaları | `ai-catalog.json`, `api-catalog`, `agent-skills/index.json`. Olmayan bir `/.well-known/...` yolu 200 dönüyorsa (catch-all) WARN. | Catch-all 200, ajanlara sahte keşif dosyası gösterir. | Bilinmeyen yollar için gerçek 404 döndürün. |

`llms.txt` için Cloudflare'in ölçütü: düz metin 200, ilk satır `# Site adı` (script ilk satırı denetler),
kısa özet, önemli bölümlere bağlantı; sayfalardan `rel="describedby"` ile işaret edilebilir.

Cloudflare tarayıcısı iki yoldan çağrılır. **MCP:** `https://isitagentready.com/mcp` (streamable HTTP,
anahtarsız; araç `scan_site`, parametreler `url`, `profile` = `all`|`content`|`apiApp`, `enabledChecks`) —
sunucu kartı `https://isitagentready.com/.well-known/mcp/server-card.json`. **Script:** `--cloudflare` bayrağı: URL'yi
`POST https://isitagentready.com/api/scan` ile Cloudflare'e gönderir, `level`/`levelName`, her
kontrolün durumunu ve `nextLevel.requirements` listesini yazar. Varsayılan kapalıdır.
Gözlenen seviye adları: 0 Not Ready, 1 Basic Web Presence, 2 Bot-Aware, 4 Agent-Integrated,
5 Agent-Native (3. seviyenin adı ve seviyelerin tam ölçütü doğrulanmadı).

Kaynaklar:
- Cloudflare tarayıcısı ve beceri belgeleri: https://isitagentready.com/.well-known/agent-skills/index.json
- Markdown for Agents: https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents/
- Search for Agents: https://developers.cloudflare.com/ai-search/how-to/search-for-agents/
- RFC 8288 (Web Linking): https://www.rfc-editor.org/rfc/rfc8288 · RFC 9727 (api-catalog): https://www.rfc-editor.org/rfc/rfc9727
- IETF aipref: https://datatracker.ietf.org/doc/draft-ietf-aipref-attach/
- Next.js rewrites (`has` header): https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites
- Astro endpoint'leri: https://docs.astro.build/en/guides/endpoints/
- Derin denetim (Lighthouse Agentic Browsing, erişilebilirlik ağacı, WebMCP, ai-catalog): claude-seo `/seo-agentic`
