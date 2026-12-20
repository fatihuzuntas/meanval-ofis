---
name: yayin-oncesi
description: Bir web sitesini canlıya almadan önce hukuki (KVKK, çerez, e-ticaret), SEO/GEO, performans, güvenlik ve ajan hazırlığı kontrolü yapar; KIRMIZI/SARI/YEŞİL Türkçe rapor verir. Kullan — "yayın öncesi kontrol", "canlıya almadan önce", "go-live", "pre-launch", "launch checklist", "KVKK kontrol", "çerez banner kontrol", "SEO/GEO kontrol" istendiğinde veya bir site/staging URL'i yayına hazır mı diye sorulduğunda.
argument-hint: "<url> [repo yolu]"
---

# Yayın Öncesi Kontrol

Hedef: siteyi yayına **engel olan** her şeyi kanıtıyla bulmak ve ölçülebilen her şeyi gerçekten
ölçmek. Sen denetçisin; onay gelmeden hiçbir dosyayı değiştirmezsin. Kullanıcıyla Türkçe konuş.

Bu skill'in dizinindeki dosyalar (yolları skill'in base directory'sine göre çöz):

- `scripts/kontrol.sh` — tek URL, derin: erişim, TLS, başlıklar, HTTP/2-3, önbellek, çerez, e-posta DNS,
  indekslenme, HTML, GEO (JS bağımlılığı, bot erişimi), yerel, hukuki bağlantılar, ajan hazırlığı
- `scripts/tarama.sh` — sitemap'ten çok sayfa; yinelenen title/description/canonical, sitemap tutarlılığı, hreflang
- `scripts/psi.sh` — PageSpeed Insights (Lighthouse puanları, lab metrikleri, CrUX alan verisi)
- `referans/kapsam.md` — her maddenin aracı, eşiği ve birincil kaynağı; KIRMIZI ölçütleri
- `referans/hukuk-tr.md` — KVKK, çerez, e-ticaret, 5651, FSEK, abonelik kontrol listesi
- `referans/seo-geo-teknik.md` — kontrollerin gerekçesi, script dışı maddeler, puanlama, ajan hazırlığı
- `sablonlar/` — robots.txt, llms.txt, aydınlatma metni, çerez politikası iskeletleri

## 1. Girdi ve site türü

Kullanıcıdan al: canlı veya staging **URL** ve/veya proje **repo yolu**. İkisi de yoksa sor.

Site türünü belirle — hukuki kapsam buna bağlı (`referans/hukuk-tr.md` §1 tablosu):
**kurumsal tanıtım** · **form toplayan** · **üyelikli** · **e-ticaret** · **abonelik / ücretsiz
deneme** · **kullanıcı içeriği** · **çocuklara yönelik** (birden fazlası olabilir). Sayfadan
çıkaramıyorsan sor. Ayrıca not et: yurt dışı hosting/CDN/analitik var mı, bülten/SMS gidecek mi,
site **herkese açık mı** (staging, şifre korumalı veya IP kısıtlı ise dış servis adımları atlanır).

Tamam sayılır: URL (veya repo), site türü, erişim durumu belli.

## 2. Ölçüm — zorunlu sıra

Hepsi çalıştırılır; atlanan adım gerekçesiyle rapora yazılır. Site herkese açıksa önce tek satır
söyle: "URL ölçüm için Google PageSpeed Insights ve Cloudflare'e gönderilecek." Kullanıcı itiraz
ederse 2c ve 2d'yi atla, yerel kontrollerle devam et.

**2a. Derin tek sayfa** — ana sayfa, sonra iletişim/form, ürün ve ödeme sayfası:
```bash
bash <skill-dizini>/scripts/kontrol.sh [--profil icerik|tum] <url>
```
API/MCP/ödeme sunan sitede `--profil tum`. Çıkış 1 = en az bir FAIL.

**2b. Çok sayfa:**
```bash
bash <skill-dizini>/scripts/tarama.sh --sayfa 25 <url>
```
Sitemap (index dahil) veya iç bağlantılardan örnek sayfa alır; 4 paralel, nazik bekleme.

**2c. Performans** (herkese açıksa, mobil ve masaüstü):
```bash
bash <skill-dizini>/scripts/psi.sh --strateji ikisi <url>
```
Anahtar sırası: `PSI_API_KEY` ortam değişkeni, yoksa claude-seo'nun `~/.config/claude-seo/google-api.json`
dosyasındaki `api_key`. İkisi de yoksa paylaşılan kota kullanılır ve 429 dönebilir; çıkış 3 = ölçülemedi.
O zaman raporda "PSI ölçülemedi" yaz ve kullanıcıya anahtar ya da https://pagespeed.web.dev/ öner.

**2d. Ajan hazırlığı — Cloudflare** (herkese açıksa). Cloudflare'in "Is It Agent Ready" MCP aracı
(`scan_site`) bağlıysa onu `url` ve `profile: "content"` (API/ajan hizmeti sunan sitede `"all"`)
ile çağır; bağlı değilse:
```bash
bash <skill-dizini>/scripts/kontrol.sh --cloudflare <url>
```
Seviyeyi, bir sonraki seviyenin gereksinimlerini ve yerel "Ajan hazırlığı" bulgularıyla
farkları not et (fark varsa hangisinin doğru olduğunu curl/dig ile kontrol et).

Script'ler yalnız sunucunun ilk HTML'ini görür. WAF 403 dönerse veya içerik JS ile çiziliyorsa
(kontrol.sh "GEO: ham HTML" WARN) tarayıcıyla doğrula. Bot erişimi WARN'ı sahte UA'dan da
kaynaklanabilir (`referans/kapsam.md` "Bot UA kaynakları").

Tamam sayılır: her script'in çıktısı elinde; her FAIL ve WARN rapora taşınacak, FAIL'ler curl ile
teyit edildi.

## 3. Tarayıcı kontrolleri (tarayıcı aracın varsa)

Gizli oturumda ve mobil boyutta aç, hiçbir şeye tıklamadan:
- **Çerez banner'ı** — ağ isteklerini ve çerezleri listele (googletagmanager, google-analytics,
  connect.facebook.net, hotjar, clarity.ms, mc.yandex, analytics.tiktok; `_ga`, `_fbp`, `_hj*`,
  `_clck`); sonra Reddet → yenile → tekrar listele; Reddet ile Kabul et boyut/renk olarak eşit mi.
- **Mobil görünüm** — ekran görüntüsü al: taşma, örtülen içerik, okunmayan yazı.
- **JS sonrası içerik** — render edilmiş DOM'da title, H1, ana metin ve menü bağlantıları ham
  HTML'den farklı mı (kontrol.sh ile karşılaştır).
- **Konsol** — hatalar ve başarısız istekler.
- **Formlar** — zorunlu alan ve hata mesajları, aydınlatma bağlantısı, ayrı ve işaretsiz rıza kutusu.
  **Gerçek gönderim yapma**; yalnız istemci doğrulamasını gözle.

Tarayıcı aracın yoksa bu maddeleri raporda "tarayıcıda doğrulanmadı" diye işaretle.

## 4. Hukuki kontrol

`referans/hukuk-tr.md`'yi oku ve site türüne düşen her maddeyi işle:

- **Sayfalar var mı** — aydınlatma metni, çerez politikası, (e-ticarette) mesafeli satış
  sözleşmesi, ön bilgilendirme, iade/cayma, "İletişim" ve "İşlem rehberi".
- **Footer'dan bağlı mı** ve bağlantı 2xx mı (kontrol.sh "Hukuki bağlantı ipuçları").
- **İçerik zorunlu unsurları kapsıyor mu** — aydınlatma için KVKK m.10 dört unsur + m.11 hakları;
  formda toplanan veriyle karşılaştır.
- **Formlar** — aydınlatma bağlantısı; açık rıza gerekiyorsa ayrı ve işaretsiz kutu; ticari ileti
  onayı KVKK rızasından ayrı.
- **Ek yükümlülükler** — kullanıcı içeriğinde şikâyet/kaldırma ve telif kanalı (5651, FSEK);
  abonelikte otomatik uzama ve iptal yolu; üçüncü taraf envanterindeki her alan adı aydınlatmada.
- **Çerez banner'ı** — 3. adımın bulgusu.

Tamam sayılır: site türüne düşen her maddenin durumu (var / eksik / doğrulanamadı) belli.

## 5. İçerik kalıntıları

kontrol.sh "kalıntı" ve tarama.sh tablosundan başla: lorem ipsum, "Yakında/TODO"; **sahte
istatistik ve referanslar** (kullanıcıya gerçek olup olmadığını sor); **dil karışıklığı**; kırık
iç bağlantılar; ince sayfalar (tarama.sh kelime sütunu — Google kelime sayısı istemez, yalnız
gözden geçirme işareti).

## 6. claude-seo ile derinleştirme

Kullanılabilir skill'lerde **claude-seo** varsa bunlar **gerçekten çalıştırılır** — ana sayfa ve en
önemli 1–2 sayfa (iletişim, ürün/hizmet) için:
- `/seo technical <url>` · `/seo schema <url>` · `/seo geo <url>`
- `/seo-agentic <url>` — Cloudflare seviyesi düşükse veya site API/ajan hizmeti sunuyorsa

Tam `/seo audit` kotayı çok harcar; **yalnız kullanıcı isterse** çalıştır. Bulgularını script
sonuçlarıyla birleştir, çelişkide kanıta (curl çıktısı) bak. claude-seo yoksa
`referans/seo-geo-teknik.md` §B'yi kontrol listesi olarak kullan.

## 7. Kod kontrolleri (repo yolu verildiyse)

Repo kökünde çalış; `node_modules`, `.git`, build çıktıları ve test dosyalarını hariç tut.
Başlangıç komutları:

```bash
git ls-files | grep -E '(^|/)\.env($|\.)' | grep -vE '\.(example|sample|template)$'
git log --all --oneline -- '.env' '*/.env' '.env.*' | head
grep -rnE 'noindex|X-Robots-Tag' --exclude-dir={node_modules,.git,dist,build,.next} .
grep -rnE 'localhost:[0-9]+|127\.0\.0\.1|staging\.|\.vercel\.app|\.netlify\.app' --exclude-dir={node_modules,.git,dist,build,.next} .
grep -rnE 'googletagmanager|gtag\(|fbq\(|clarity|hotjar|ym\(' --exclude-dir={node_modules,.git,dist,build,.next} .
grep -rniE 'GTM-X{3,}|G-X{5,}|UA-X{3,}|6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI|[123]x0{20}[A-F]{2}|example\.(com|org)|lorem ipsum|Yakında|coming soon' --exclude-dir={node_modules,.git,dist,build,.next} .
grep -rnE 'TODO|FIXME' --exclude-dir={node_modules,.git,dist,build,.next} . | wc -l
grep -rhoE "[\"'](/[^\"' ]+\.(png|jpe?g|webp|svg|ico))[\"']" app src pages components 2>/dev/null | tr -d "\"'" | sort -u | while read -r f; do [ -e "public$f" ] || [ -e "static$f" ] || echo "YOK: $f"; done
```

| Kontrol | Nereye bak | KIRMIZI ne zaman |
|---|---|---|
| `.env` commit edilmiş mi | İlk iki komut | Takipte gerçek `.env`; geçmişte varsa içindeki anahtarlar değiştirilmeli |
| robots / sitemap üretimi | `robots.ts`/`sitemap.ts` (Next.js), `next-sitemap.config.*`, `@astrojs/sitemap`, `public/robots.txt` | Prod alan adı sabit yanlış veya env'den boş geliyor |
| Metadata | `metadata`/`generateMetadata`, `<Head>`, `useHead`, layout dosyaları | Tüm sayfalarda aynı title/canonical |
| 404 sayfası | `not-found.*`, `404.*`, sunucu yapılandırması | Hata sayfası 200 dönüyor (script'in 404 bulgusuyla eşleştir) |
| noindex sızıntısı | Üçüncü komut | Koşulsuz noindex; env'e bağlıysa prod değerini doğrula |
| Analitiğin rızaya bağlanması | Beşinci komutun bulduğu init yerleri | Init rıza kontrolünün arkasında değil, layout'ta koşulsuz |
| Sabit ortam URL'leri | Dördüncü komut | Prod kodunda (fallback değerler dahil) sabit dev/staging URL |
| Sahte değer ve kalıntı | Altıncı ve yedinci komut | Yer tutucu analitik kimliği, test reCAPTCHA/Turnstile anahtarı; example.*, lorem, TODO sayısı SARI |
| Eksik görsel | Son komut (favicon, OG görseli, metadata'da adı geçen dosyalar) | Metadata'daki favicon/OG görseli diskte yok |

**Proje kullanıyorsa** ek kontroller:
- **Supabase** — istemciye giden kodda/bundle'da `service_role` anahtarı (`grep -rn service_role`
  ve build çıktısında JWT araması) = KIRMIZI; RLS kapalı tablo; `using (true)` veya rol kontrolsüz
  yazma politikası (migration'larda ve `pg_policies`'te bak).
- **Ödeme** — webhook isteğinin imzası sağlayıcının SDK'sı ile doğrulanıyor; tutar istemciden değil
  sunucuda ürün/fiyat kaydından hesaplanıyor; ödeme oluşturma ve webhook işleme idempotent
  (aynı olay iki kez gelirse çift sipariş/tahsilat yok); canlıda test anahtarı yok.

Tamam sayılır: tablodaki dokuz satırın (ve kullanılıyorsa ek kontrollerin) her biri için bulgu veya "temiz".

## 8. Rapor

Türkçe, şu sırayla. Her bulgu: **kanıt** (URL + script satırı veya `dosya:satır`) + tek satır
**düzeltme önerisi**.

```
## Yayın Öncesi Rapor — <alan adı> (<site türü>)

**Karar:** Yayına HAZIR DEĞİL / KOŞULLU HAZIR / HAZIR — <tek cümle gerekçe>

| Eksen | KIRMIZI | SARI | Ölçüm |
|---|---|---|---|
| Hukuk | n | n | kontrol + tarayıcı + elle |
| İndekslenme / teknik SEO | n | n | kontrol + tarama |
| Sayfa içi ve içerik | n | n | kontrol + tarama |
| Performans / CWV | n | n | psi (mobil <puan>, masaüstü <puan>; alan verisi var/yok) |
| Mobil ve erişilebilirlik | n | n | psi + tarayıcı |
| GEO ve ajan hazırlığı | n | n | kontrol + Cloudflare seviye <n> (<ad>) |
| Güvenlik / TLS / e-posta | n | n | kontrol |
| Analitik ve Search Console | n | n | kontrol + elle |
| Yerel | n | n | kontrol |

### KIRMIZI — yayını durdurur
1. <bulgu> — kanıt: <url/dosya:satır> → <düzeltme>

### SARI — yayından kısa süre sonra düzelt
### YEŞİL — temiz çıkanlar
### Ajan hazırlığı
Cloudflare seviyesi, sonraki seviye için gerekenler, yerel bulgularla farklar.
### Ölçülemeyenler ve elle yapılacaklar
- <PSI kotası, tarayıcıda doğrulanmayanlar, Search Console, İşletme Profili, hukukçu onayı…>
```

KIRMIZI ölçütleri (kaynakları `referans/kapsam.md`): noindex (ana sayfa veya site geneli),
`Disallow: /`, başka host'a veya 404'e canonical, sitemap URL'lerinde 4xx/5xx; 200 dönmeyen ana
sayfa, HTTP'de içerik, aktif karışık içerik, viewport yok; sertifika dolmuş, <14 gün (kısa ömürlü
sertifikada ölçekli) veya ad uyumsuz; mobil performans <50 **ve** alan verisinde "kötü" metrik;
sır sızıntısı, test CAPTCHA, yer tutucu analitik kimliği; tarayıcıda doğrulanmış rıza öncesi takip;
veri toplayan sitede eksik aydınlatma; e-ticarette eksik ön bilgilendirme / mesafeli satış / cayma.
Kararı `referans/seo-geo-teknik.md` §C kuralıyla ver; ölçülemeyen zorunlu adım varken en fazla
KOŞULLU HAZIR.

Raporun son satırı her zaman:

> Bu bir hukuki görüş değildir; metinleri bir KVKK hukukçusuna onaylatın.

Sonra kullanıcıya hangi maddeleri düzeltmek istediğini sor; varsayılan öneri KIRMIZI blok.

## 9. Düzeltme — yalnız onaylanan maddeler

- Eksik **robots.txt / sitemap / llms.txt**: `sablonlar/`'daki iskeletten üret, yer
  tutucuları sitenin gerçek alan adı ve sayfalarıyla doldur; framework sitemap'i kendisi
  üretiyorsa dosya yerine framework yapılandırmasını düzelt.
- **Aydınlatma metni / çerez politikası**: `sablonlar/aydinlatma-metni.md` ve
  `sablonlar/cerez-politikasi.md`'yi siteden ve koddan topladığın gerçek bilgilerle (formdaki
  alanlar, kullanılan servisler, çerez adları) doldurmaya yardım et. Bilmediğin alanı köşeli
  parantezli yer tutucu olarak bırak ve listele. Metnin başındaki "hukukçu onayı" kutusunu
  koru; metni "hazır" veya "yayımlanabilir" diye sunma — "hukukçu incelemesine hazır taslak"
  diye sun.
- Kod düzeltmelerinden sonra ilgili kontrolü (script veya grep) tekrar çalıştır ve sonucu göster.
