# @ofis/role — Meanval Cep rölesi

Telefon (PWA) ile Mac arasındaki tek bulut parçası. Kod çalıştırmaz, iş dağıtmaz; yalnız:

- uçtan uca şifreli zarfları kuyrukta tutar ve iletir (içeriği açamaz, yalnız Ed25519 imzasını doğrular),
- QR eşlemede katılımın sahiplik imzasını doğrulayıp Mac'e iletir (eşleme kodunu görmez),
- Mac'in önceden şifrelediği Web Push gövdelerini zamanı gelince gönderir (RFC 8291 gövdesini açamaz),
- soru-cevap için Gemini ya da Anthropic API'ye araçsız istek yapar (ayrı modül `src/soru`, ayrı sır, ayrı `soru.db`);
  Mac çevrimiçiyse soru önce Mac'e denenir (aşağıda "Mac-önce soru"),
- PWA'yı aynı kökten sunar.

Protokol ve kripto: `@ofis/mobil-protokol`.

## Yerel çalıştırma

```bash
pnpm --filter "@ofis/role..." build && pnpm --filter @ofis/cep build
ROLE_GELISTIRME=1 ROLE_MAC_ANAHTARI=<Telefon kartındaki Mac anahtarı> \
  node --disable-warning=ExperimentalWarning packages/role/dist/main.js
curl -s http://127.0.0.1:8787/v1/saglik   # {"tamam":true,"surum":1}
```

`ROLE_MAC_ANAHTARI`, masaüstü Bağlantılar → Telefon kartında görünen (`mobil.durum.macAnahtari`) Ed25519 açık
anahtarıdır. ofis.yaml'da `mobil: {etkin: true, roleUrl: http://127.0.0.1:8787}` verilir.

VAPID anahtarı üretmek için: `pnpm --filter @ofis/role vapid-uret` (çıktıdaki gizli değer yalnız ortam
değişkenine yazılır; repoya girmez).

## Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `ROLE_PORT` | `8787` | Dinleme portu |
| `ROLE_ADRES` | `127.0.0.1` (Docker `0.0.0.0`) | Dinleme adresi |
| `ROLE_VERI_DIZINI` | `./veri` (Docker `/veri`) | `role.db` ve `soru.db` |
| `ROLE_MAC_ANAHTARI` | — | Mac Ed25519 açık anahtarı; yoksa Mac WS ve eşleme `yetkisiz`. Değişirse açılışta tüm cihazlar iptal |
| `ROLE_GENEL_URL` | — | Genel köken (ör. `https://cep.ornek.example`); POST ve WS Origin denetimi |
| `ROLE_VAPID_ACIK` / `ROLE_VAPID_GIZLI` / `ROLE_VAPID_KONU` | — | Üçü birlikte; yoksa push kapalı (`push_kapali`), plan saklanır ama gönderilmez |
| `ROLE_SORU_SAGLAYICI` | — | `gemini` ya da `anthropic`. Verilirse o kullanılır (anahtarı yoksa soru kapalı); verilmezse Gemini anahtarı varsa `gemini`, yoksa Anthropic anahtarı varsa `anthropic`, hiçbiri yoksa soru kapalı (`soru_kapali`) |
| `ROLE_GEMINI_API_KEY` | — | Gemini API anahtarı (`x-goog-api-key`; SDK'sız, `streamGenerateContent` SSE) |
| `ROLE_ANTHROPIC_API_KEY` | — | Anthropic API anahtarı |
| `ROLE_SORU_MODEL` | `gemini-3.8-flash` / `claude-sonnet-5-5` | Soru modeli; varsayılan seçilen sağlayıcıya göre |
| `ROLE_GUNLUK_TOKEN_TAVANI` | `100000` | Günlük token tavanı (`soru_tavan`) |
| `ROLE_SORU_CIKTI_TAVANI` | `1024` | İstek başına en çok çıktı token'ı |
| `ROLE_SORU_SAATLIK` | `30` | Saatlik soru sınırı (`soru_saatlik`) |
| `ROLE_SAAT_DILIMI` | `Europe/Istanbul` | Bütçe günü |
| `ROLE_PWA_DIZINI` | `apps/cep/dist` (Docker `/app/pwa`) | PWA statik dosyaları |
| `ROLE_PUSH_IZINLI_KOKLER` | FCM, Mozilla, Apple, `*.notify.windows.com` | Virgüllü push uç kökleri |
| `ROLE_ZARF_EN_BUYUK` | `524288` | Zarf ve istek gövdesi üst sınırı (bayt) |
| `ROLE_KUYRUK_EN_COK` | `1000` | Yön başına bekleyen zarf sınırı (toplam 50 MB) |
| `ROLE_GUVENILIR_VEKIL` | `0` | Önündeki güvenilir vekil sayısı (Coolify/Traefik arkasında `1`): hız sınırı istemci adresini X-Forwarded-For'un sağdan bu kadarıncı öğesinden alır. 0'da soket adresi; vekil arkasında 0 bırakılırsa tüm kimliksiz istemciler tek kovayı paylaşır |
| `ROLE_GELISTIRME` | `0` | `1`: loopback http push kökleri ve loopback Origin serbest |

Hız sınırı (dakikada): kimliksiz trafik IP başına (statik 300, `saglik`/`vapid` 120, `esleme/katil` 10); imzalı
istekler cihaz başına 240 (kimliksiz sel telefonu engellemez). İmzalı POST'ta kayıtsız/iptal cihaz gövde okunmadan
reddedilir.

Log yalnız izinli alanları yazar: zaman, olay, kısa kimlik (8), yön, sınıf, boyut, durum kodu. Gövde, soru
metni, endpoint yolu ve IP yazılmaz.

## Uçlar

- WS `/v1/ws`: `merhaba → meydan → kanit (10 sn) → hazir`; kimlik başına tek bağlantı (4409); 60 sn sessizlikte
  4408; Mac'e özel çerçeveler (`esleme.*`, `cihaz.iptal`, `push.plan`, `push.simdi`, `soru.kabul|ret|parca|bitti`).
- HTTP: `GET /v1/saglik`, `GET /v1/vapid`, `POST /v1/esleme/katil`, `GET /v1/esleme/durum`, `POST /v1/zarf`,
  `GET /v1/zarflar`, `POST /v1/teslim`, `POST /v1/push/abone`, `POST /v1/push/ertele`, `GET /v1/durum`,
  `POST /v1/soru` (SSE), `GET /v1/soru/butce`; diğer GET yolları PWA (bilinmeyen yol → `index.html`).

## Mac-önce soru

`POST /v1/soru` önce Mac'i dener (`src/soru/macYolu.ts`): Mac WS'i çevrimiçi ve Mac'te bekleyen soru yoksa röle
`soru.sor` gönderir. Mac 8 sn içinde `soru.kabul` ya da `soru.ret` der; kabulden sonra ilk `soru.parca` için 60 sn
beklenir. İlk parçadan önce ret, süre dolması, Mac kopması ya da boş `soru.bitti` olursa röle Mac'e `soru.iptal`
gönderip API yoluna düşer (telefona henüz bir bayt yazılmamıştır). İlk parçadan sonra hata SSE `hata`
(`soru_model_hatasi`) olur, API'ye düşülmez; telefon koparsa Mac'e `soru.iptal` gider. Bütçe yalnız API yoluna
işlenir; Mac yolunun `bitti` olayındaki `kalan`/`yenilenme` API bütçesinden gelir. SSE'nin ilk olayı `kaynak`
(`mac`, `gemini` ya da `anthropic`). `GET /v1/soru/butce` `etkin` alanı "API açık VEYA Mac çevrimiçi"dir. Mac
tarafı: `packages/host/src/mobil/soru.ts` (GM Claude hesabı, araçsız haiku, tek tur; kota eşiği, saatte 30 soru).

## Docker

```bash
docker build -f packages/role/Dockerfile -t meanval-cep-role .
docker run --rm -p 8787:8787 -v meanval-cep-veri:/veri \
  -e ROLE_MAC_ANAHTARI=... -e ROLE_GENEL_URL=https://cep.ornek.example meanval-cep-role
```

Bu turda Coolify'a deploy yok (M-cep-2'de kullanıcı onayıyla).
