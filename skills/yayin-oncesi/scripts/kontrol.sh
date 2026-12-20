#!/usr/bin/env bash
# Yayın öncesi mekanik URL kontrolü.
# Kullanım: kontrol.sh [--profil icerik|tum] [--cloudflare] <url> [zaman_asimi_sn]
#   --profil icerik  (varsayılan) ajan hazırlığında içerik sitesi kontrolleri
#   --profil tum     API, OAuth, MCP, A2A ve ödeme keşif dosyalarını da dener
#   --cloudflare     URL'i Cloudflare'in isitagentready.com tarayıcısına gönderir (varsayılan kapalı)
# Bağımlılık: bash 3.2+, curl, grep, sed, awk, tr. İsteğe bağlı: python3 (JSON-LD, og:image boyutu,
#   NAP), openssl (sertifika süresi/zinciri), dig (e-posta DNS, doğrulama TXT, DNS-AID), jq (--cloudflare).
# Yardımcılar ve ek bölümler scripts/lib/ altında; betik tek komutla çalışır.
# Çıkış kodu: 0 = FAIL yok, 1 = en az bir FAIL (ağ hatası dahil), 2 = kullanım hatası.

export LC_ALL=C
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)

usage() {
  echo "Kullanım: $0 [--profil icerik|tum] [--cloudflare] <url> [zaman_asimi_sn]" >&2
  echo "Örnek:    $0 https://ornek.com.tr" >&2
  exit 2
}

PROFIL=icerik; CF=0; URL=""; TO=20
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage ;;
    --profil) [ $# -ge 2 ] || usage; PROFIL=$2; shift ;;
    --profil=*) PROFIL=${1#--profil=} ;;
    --cloudflare) CF=1 ;;
    -*) usage ;;
    *) if [ -z "$URL" ]; then URL=$1; else TO=$1; fi ;;
  esac
  shift
done
[ -n "$URL" ] || usage
case "$PROFIL" in icerik|tum) ;; *) usage ;; esac
case "$TO" in ''|*[!0-9]*) usage ;; esac
UA="Mozilla/5.0 (compatible; yayin-oncesi-kontrol/1.0)"

command -v curl >/dev/null 2>&1 || { echo "curl bulunamadı." >&2; exit 2; }

case "$URL" in
  http://*|https://*) ;;
  *) URL="https://$URL" ;;
esac
SCHEME=${URL%%://*}
REST=${URL#*://}
HOSTPORT=${REST%%/*}
HOSTPORT=${HOSTPORT##*@}
HOST=$(printf '%s' "${HOSTPORT%%:*}" | tr 'A-Z' 'a-z')
ORIGIN="$SCHEME://$HOSTPORT"

TMP=$(mktemp -d 2>/dev/null || mktemp -d -t yayinoncesi)
trap 'rm -rf "$TMP"' EXIT

# Ortak yardımcılar (renk, sayaçlar, fetch, attr, absolutize…)
# shellcheck source=lib/ortak.sh
. "$SCRIPT_DIR/lib/ortak.sh"

printf '%sYayın öncesi kontrol:%s %s\n' "$C_H" "$C_0" "$URL"

# ---------------------------------------------------------------- Erişim
section "Erişim ve yönlendirme"

BODY="$TMP/body.html"; HDRS="$TMP/headers.txt"
RES=$(fetch "$URL" "$BODY" "$HDRS"); RC=$?
if [ $RC -ne 0 ]; then
  fail "Sayfa alınamadı: $(curl_err $RC) — $URL"
  summary
fi
CODE=${RES%%|*}; R1=${RES#*|}; FINAL=${R1%%|*}; R2=${R1#*|}; NRED=${R2%%|*}; CTYPE=${R2#*|}
LASTH=$(last_headers "$HDRS")

if [ "$CODE" = "200" ]; then
  pass "Son durum kodu 200 ($NRED yönlendirme) → $FINAL"
else
  case "$CODE" in
    401|403|429|503) fail "Son durum kodu $CODE → $FINAL (yetki, WAF/bot koruması veya kapalı servis olabilir; tarayıcıda doğrula)" ;;
    *) fail "Son durum kodu $CODE → $FINAL" ;;
  esac
fi

FINAL_HOST=$(printf '%s' "$FINAL" | sed -E 's#^[a-zA-Z]+://([^/:]+).*#\1#' | tr 'A-Z' 'a-z')
case "$FINAL" in
  https://*) ;;
  *) fail "Son adres HTTPS değil: $FINAL" ;;
esac
if [ -n "$FINAL_HOST" ] && [ "$FINAL_HOST" != "$HOST" ]; then
  info "İstek $HOST için yapıldı, son adres $FINAL_HOST — kanonik alan adı bu mu?"
fi
SITE_HOST=${FINAL_HOST:-$HOST}
ORIGIN="https://$SITE_HOST"
SCHEME=https

P=$(curl -sS -A "$UA" --max-time "$TO" -o "$TMP/http.html" -w '%{http_code}|%{redirect_url}' "http://$HOST/" 2>/dev/null)
PC=${P%%|*}; PT=${P#*|}
case "$PC" in
  301|308)
    case "$PT" in
      https://*) pass "HTTP → HTTPS kalıcı yönlendirme ($PC → $PT)" ;;
      *) warn "HTTP $PC ile yönleniyor ama hedef HTTPS değil: $PT" ;;
    esac ;;
  302|303|307)
    case "$PT" in
      https://*) warn "HTTP → HTTPS geçici yönlendirme ($PC); 301/308 olmalı → $PT" ;;
      *) warn "HTTP geçici yönlendirme ($PC) → $PT" ;;
    esac ;;
  000) info "HTTP (80) üzerinden yanıt yok; HTTPS dışında erişim kapalı olabilir" ;;
  2*)
    if grep -qiE 'location|reload|http-equiv=.?refresh' "$TMP/http.html" 2>/dev/null; then
      warn "HTTP $PC dönüyor; sunucu tarafı 301 yok, sayfa JS/meta ile yönlendiriyor olabilir (WAF sayfası?)"
    else fail "HTTP üzerinden içerik sunuluyor ($PC), HTTPS'e yönlenmiyor"; fi ;;
  *) warn "HTTP isteği beklenmeyen kod döndü: $PC" ;;
esac

case "$HOST" in
  www.*) ALT=${HOST#www.} ;;
  *) ALT="www.$HOST" ;;
esac
P=$(probe "https://$ALT/"); PC=${P%%|*}; PT=${P#*|}
PT_HOST=$(printf '%s' "$PT" | sed -E 's#^[a-zA-Z]+://([^/:]+).*#\1#' | tr 'A-Z' 'a-z')
case "$PC" in
  000) info "$ALT yanıt vermiyor (DNS kaydı yoksa sorun değil; varsa sertifika/yönlendirme ekleyin)" ;;
  301|308)
    if [ "$PT_HOST" = "$SITE_HOST" ]; then pass "www/kök tutarlı: $ALT → $SITE_HOST ($PC)"
    else warn "$ALT başka yere yönleniyor: $PT"; fi ;;
  302|303|307) warn "$ALT geçici yönlendirme ($PC) → $PT; kalıcı (301/308) olmalı" ;;
  2*) warn "Hem $HOST hem $ALT 200 dönüyor; birini diğerine 301 ile yönlendirin (yinelenen içerik)" ;;
  *) info "$ALT durum kodu $PC" ;;
esac

# ---------------------------------------------------------------- Güvenlik başlıkları
section "Güvenlik başlıkları"

V=$(hdr "$LASTH" strict-transport-security)
if [ -n "$V" ]; then
  MA=$(printf '%s' "$V" | sed -n -E 's/.*max-age=([0-9]+).*/\1/p')
  if [ -n "$MA" ] && [ "$MA" -lt 15552000 ]; then warn "HSTS var ama max-age kısa ($MA sn; ≥ 6 ay önerilir)"
  else pass "HSTS: $V"; fi
else warn "Strict-Transport-Security yok"; fi

CSP=$(hdr "$LASTH" content-security-policy)
if [ -n "$CSP" ]; then pass "Content-Security-Policy var"
elif [ -n "$(hdr "$LASTH" content-security-policy-report-only)" ]; then warn "CSP yalnız Report-Only modunda"
else warn "Content-Security-Policy yok"; fi

V=$(hdr "$LASTH" x-content-type-options)
if printf '%s' "$V" | grep -qi nosniff; then pass "X-Content-Type-Options: nosniff"
else warn "X-Content-Type-Options: nosniff yok"; fi

V=$(hdr "$LASTH" referrer-policy)
if [ -n "$V" ]; then pass "Referrer-Policy: $V"; else warn "Referrer-Policy yok"; fi

V=$(hdr "$LASTH" permissions-policy)
if [ -n "$V" ]; then pass "Permissions-Policy var"; else warn "Permissions-Policy yok"; fi

XFO=$(hdr "$LASTH" x-frame-options)
if [ -n "$XFO" ]; then pass "X-Frame-Options: $XFO"
elif printf '%s' "$CSP" | grep -qi 'frame-ancestors'; then pass "Clickjacking koruması: CSP frame-ancestors"
else warn "X-Frame-Options da CSP frame-ancestors da yok (clickjacking)"; fi

# TLS, HTTP protokolü, hız/yönlendirme zinciri, çerezler, e-posta DNS
# shellcheck source=lib/kontrol-teknik.sh
. "$SCRIPT_DIR/lib/kontrol-teknik.sh"

# ---------------------------------------------------------------- İndekslenebilirlik
section "İndekslenebilirlik"

FLAT="$TMP/flat.html"
tr '\r\n\t' '   ' < "$BODY" > "$FLAT"
METAS=$(grep -oiE '<meta[[:space:]][^>]*>' "$FLAT")
LINKS=$(grep -oiE '<link[[:space:]][^>]*>' "$FLAT")

meta_by() { printf '%s\n' "$METAS" | grep -iE "(name|property)=[\"']?$1[\"' />]" | head -1; }

V=$(hdr "$LASTH" x-robots-tag)
if printf '%s' "$V" | grep -qiE 'noindex|none'; then fail "X-Robots-Tag başlığında noindex var: $V (staging ayarı sızmış olabilir)"
elif [ -n "$V" ]; then info "X-Robots-Tag: $V"
else pass "X-Robots-Tag noindex yok"; fi

ROBOTS_META=$(printf '%s\n' "$METAS" | grep -iE "name=[\"']?(robots|googlebot)[\"' ]" )
if printf '%s' "$ROBOTS_META" | grep -qiE 'noindex|none'; then
  fail "<meta name=\"robots\"> noindex içeriyor: $(attr "$(printf '%s\n' "$ROBOTS_META" | head -1)" content)"
else pass "meta robots noindex yok"; fi

# robots.txt
RB="$TMP/robots.txt"; RH="$TMP/robots.h"
RES=$(fetch "$ORIGIN/robots.txt" "$RB" "$RH"); RC=$?
RCODE=${RES%%|*}; RCT=${RES##*|}
ROBOTS_OK=0
if [ $RC -ne 0 ]; then warn "robots.txt alınamadı: $(curl_err $RC)"
elif [ "$RCODE" != "200" ]; then warn "robots.txt yok (durum $RCODE)"
elif is_html "$RCT" "$RB"; then warn "robots.txt HTML döndürüyor (soft 404); düz metin olmalı"
else ROBOTS_OK=1; pass "robots.txt var"; fi

# robots_group AJAN -> blocked | rule | none
robots_group() {
  tr -d '\r' < "$RB" | awk -v t="$1" '
    { line=$0; sub(/#.*/, "", line); gsub(/^[ \t]+|[ \t]+$/, "", line); if (line=="") next
      k=tolower(line); sub(/:.*/, "", k); gsub(/[ \t]/, "", k)
      v=line; sub(/^[^:]*:/, "", v); gsub(/^[ \t]+|[ \t]+$/, "", v)
      if (k=="user-agent") { if (inrules) { ing=0; inrules=0 }; if (tolower(v)==tolower(t)) { ing=1; found=1 } }
      else if (k=="disallow" || k=="allow") { inrules=1; if (ing && k=="disallow" && v=="/") blocked=1 }
    }
    END { if (blocked) print "blocked"; else if (found) print "rule"; else print "none" }'
}

SITEMAPS=""
if [ $ROBOTS_OK -eq 1 ]; then
  if [ "$(robots_group '*')" = "blocked" ]; then
    fail "robots.txt 'User-agent: *' için 'Disallow: /' — tüm site taramaya kapalı"
  else pass "robots.txt tüm siteyi kapatmıyor"; fi
  SITEMAPS=$(tr -d '\r' < "$RB" | grep -iE '^[[:space:]]*sitemap[[:space:]]*:' | sed -E 's/^[^:]*:[[:space:]]*//; s/[[:space:]]+$//')
  if [ -n "$SITEMAPS" ]; then pass "robots.txt Sitemap satırı: $(printf '%s' "$SITEMAPS" | head -1)"
  else warn "robots.txt içinde Sitemap satırı yok"; fi
  # Bot listeleri: isitagentready.com ai-rules beceri dokümanı (arama ve eğitim tarayıcıları)
  AI_RULES=0
  for grp in "arama:OAI-SearchBot Claude-SearchBot PerplexityBot Amzn-SearchBot DuckAssistBot Meta-WebIndexer" \
             "eğitim:GPTBot ClaudeBot Google-Extended Applebot-Extended CCBot Bytespider Amazonbot"; do
    AI_LINE=""
    for b in ${grp#*:}; do
      case "$(robots_group "$b")" in
        blocked) AI_LINE="$AI_LINE $b=engelli"; AI_RULES=1 ;;
        rule) AI_LINE="$AI_LINE $b=kural-var"; AI_RULES=1 ;;
        *) AI_LINE="$AI_LINE $b=-" ;;
      esac
    done
    info "AI ${grp%%:*} botları:$AI_LINE"
  done
  info "'-' = özel kural yok, '*' grubu geçerli. Arama botunu engellemek AI yanıtlarında görünmeyi etkiler; eğitim botunu engellemek etkilemez — tercih meselesi"
fi

# sitemap
section "Sitemap"
SM_FOUND=""
for s in $SITEMAPS "$ORIGIN/sitemap.xml" "$ORIGIN/sitemap_index.xml"; do
  case "$s" in *.gz) info "Sıkıştırılmış sitemap atlandı: $s"; continue ;; esac
  RES=$(fetch "$s" "$TMP/sm.xml" "$TMP/sm.h"); RC=$?
  if [ $RC -eq 0 ] && [ "${RES%%|*}" = "200" ]; then SM_FOUND=$s; SM_CT=${RES##*|}; break; fi
done
if [ -z "$SM_FOUND" ]; then
  warn "Sitemap bulunamadı (robots.txt satırı, /sitemap.xml, /sitemap_index.xml)"
else
  if grep -qiE '<urlset|<sitemapindex' "$TMP/sm.xml"; then
    NLOC=$(grep -oi '<loc>' "$TMP/sm.xml" | wc -l | tr -d ' ')
    if grep -qi '<sitemapindex' "$TMP/sm.xml"; then pass "Sitemap index: $SM_FOUND ($NLOC alt sitemap)"
    else
      if [ "$NLOC" -gt 0 ]; then pass "Sitemap: $SM_FOUND ($NLOC URL)"
      else warn "Sitemap boş: $SM_FOUND"; fi
    fi
    LOCS=$(tr '\r\n' '  ' < "$TMP/sm.xml" | grep -oiE '<loc>[^<]*</loc>' | sed -E 's#</?loc>##g; s/^[[:space:]]+|[[:space:]]+$//g')
    BADLOC=$(printf '%s\n' "$LOCS" | grep -iE '://(localhost|127\.0\.0\.1|0\.0\.0\.0)|staging|\.vercel\.app|\.netlify\.app|\.pages\.dev|\.herokuapp\.com' | head -3)
    if [ -n "$BADLOC" ]; then fail "Sitemap içinde geliştirme/önizleme adresi: $(printf '%s' "$BADLOC" | tr '\n' ' ')"; fi
    OTHER=$(printf '%s\n' "$LOCS" | sed -E 's#^[a-zA-Z]+://([^/:]+).*#\1#' | tr 'A-Z' 'a-z' | grep -v "^$SITE_HOST\$" | grep -v '^$' | sort -u | head -3)
    if [ -n "$OTHER" ]; then warn "Sitemap'te farklı alan adları: $(printf '%s' "$OTHER" | tr '\n' ' ')"; fi
    if printf '%s\n' "$LOCS" | grep -q '^http://'; then warn "Sitemap'te http:// URL'ler var; https olmalı"; fi
  elif is_html "$SM_CT" "$TMP/sm.xml"; then
    fail "Sitemap adresi HTML döndürüyor (soft 404): $SM_FOUND"
  else
    warn "Sitemap XML görünmüyor: $SM_FOUND (Content-Type: $SM_CT)"
  fi
fi

# ---------------------------------------------------------------- İsteğe bağlı dosyalar
section "İsteğe bağlı dosyalar"
RES=$(fetch "$ORIGIN/llms.txt" "$TMP/llms.txt" "$TMP/llms.h"); RC=$?
if [ $RC -eq 0 ] && [ "${RES%%|*}" = "200" ] && ! is_html "${RES##*|}" "$TMP/llms.txt"; then
  if head -1 "$TMP/llms.txt" | grep -q '^# '; then info "/llms.txt var"
  else warn "/llms.txt var ama ilk satırı '# Site adı' biçiminde H1 değil (llmstxt.org biçimi)"; fi
else info "/llms.txt yok — isteğe bağlı bir öneri; Google Arama kullanmıyor"; fi

RES=$(fetch "$ORIGIN/.well-known/security.txt" "$TMP/sec.txt" "$TMP/sec.h"); RC=$?
if [ $RC -eq 0 ] && [ "${RES%%|*}" = "200" ] && grep -qi '^contact:' "$TMP/sec.txt"; then
  info "/.well-known/security.txt var"
else info "/.well-known/security.txt yok (isteğe bağlı; güvenlik bildirimi için iletişim noktası)"; fi

# ---------------------------------------------------------------- 404
section "404 davranışı"
RND="$ORIGIN/yayin-oncesi-olmayan-sayfa-$$-${RANDOM:-0}"
RES=$(fetch "$RND" "$TMP/404.html" "$TMP/404.h"); RC=$?
C404=${RES%%|*}; R1=${RES#*|}; F404=${R1%%|*}
if [ $RC -ne 0 ]; then warn "404 testi yapılamadı: $(curl_err $RC)"
else
  case "$C404" in
    404|410) pass "Olmayan sayfa $C404 dönüyor" ;;
    200)
      if [ "$F404" != "$RND" ]; then warn "Olmayan sayfa ana sayfaya/başka yere yönleniyor ve 200 dönüyor (soft 404): $F404"
      else warn "Olmayan sayfa 200 dönüyor (soft 404)"; fi ;;
    5*) fail "Olmayan sayfa sunucu hatası veriyor ($C404)" ;;
    *) warn "Olmayan sayfa $C404 dönüyor (404/410 beklenir)" ;;
  esac
fi

if [ "$CODE" != "200" ] || ! is_html "$CTYPE" "$BODY"; then
  section "Sayfa içeriği"
  warn "Sayfa 200 + HTML dönmedi (kod $CODE, Content-Type: ${CTYPE:-yok}); HTML, takip script'i ve hukuki bağlantı kontrolleri atlandı"
  summary
fi

# ---------------------------------------------------------------- HTML
section "Sayfa HTML'i ($FINAL)"

HTMLTAG=$(grep -oiE '<html[^>]*>' "$FLAT" | head -1)
LANG_V=$(attr "$HTMLTAG" lang)
if [ -n "$LANG_V" ]; then pass "<html lang=\"$LANG_V\">"; else warn "<html lang> yok"; fi

TITLE=$(grep -oiE '<title[^>]*>[^<]*</title>' "$FLAT" | head -1 | sed -E 's/<[^>]*>//g; s/^[[:space:]]+|[[:space:]]+$//g')
if [ -z "$TITLE" ]; then fail "<title> yok veya boş"
else
  L=$(charlen "$TITLE")
  if [ "$L" -gt 60 ]; then warn "<title> $L karakter (>60, SERP'te kesilebilir): $TITLE"
  elif [ "$L" -lt 10 ]; then warn "<title> çok kısa ($L karakter): $TITLE"
  else pass "<title> $L karakter: $TITLE"; fi
fi

DESC=$(attr "$(meta_by description)" content)
if [ -z "$DESC" ]; then warn "meta description yok"
else
  L=$(charlen "$DESC")
  if [ "$L" -gt 160 ] || [ "$L" -lt 50 ]; then warn "meta description $L karakter (50–160 önerilir)"
  else pass "meta description $L karakter"; fi
fi

CAN_TAG=$(printf '%s\n' "$LINKS" | grep -iE "rel=[\"']?canonical[\"' ]" | head -1)
CAN=$(attr "$CAN_TAG" href)
if [ -z "$CAN" ]; then warn "canonical bağlantısı yok"
else
  CAN_HOST=$(printf '%s' "$CAN" | sed -E 's#^[a-zA-Z]+://([^/:]+).*#\1#' | tr 'A-Z' 'a-z')
  case "$CAN" in
    *localhost*|*127.0.0.1*) fail "canonical geliştirme adresini gösteriyor: $CAN" ;;
    http://*) warn "canonical http:// kullanıyor: $CAN" ;;
    https://*)
      if [ "$CAN_HOST" = "$SITE_HOST" ]; then pass "canonical: $CAN"
      else fail "canonical başka alan adını gösteriyor: $CAN"; fi ;;
    *) warn "canonical mutlak URL değil: $CAN" ;;
  esac
fi

MISSING=""
for k in og:title og:description og:image; do
  [ -n "$(attr "$(meta_by "$k")" content)" ] || MISSING="$MISSING $k"
done
if [ -z "$MISSING" ]; then
  OGI=$(attr "$(meta_by og:image)" content)
  case "$OGI" in
    https://*) pass "Open Graph etiketleri tamam (og:image: $OGI)" ;;
    *) warn "og:image mutlak https URL değil: $OGI" ;;
  esac
else warn "Eksik Open Graph etiketleri:$MISSING"; fi

TC=$(attr "$(meta_by twitter:card)" content)
if [ -n "$TC" ]; then pass "twitter:card: $TC"; else info "twitter:card yok (X/Twitter og: etiketlerine düşer)"; fi

VP=$(attr "$(meta_by viewport)" content)
if [ -n "$VP" ]; then pass "viewport: $VP"; else fail "<meta name=\"viewport\"> yok (mobilde bozuk görünür)"; fi

ICON=$(printf '%s\n' "$LINKS" | grep -iE "rel=[\"']?(shortcut )?icon[\"' ]" | head -1)
ICON_H=$(attr "$ICON" href)
if [ -n "$ICON" ] && [ "${ICON_H#data:,}" = "" ]; then warn "favicon boş (href=\"data:,\")"
elif [ -n "$ICON" ]; then pass "favicon: $ICON_H"
else
  FC=$(probe "$ORIGIN/favicon.ico"); FC=${FC%%|*}
  if [ "$FC" = "200" ]; then pass "favicon: /favicon.ico"; else warn "favicon tanımlı değil ve /favicon.ico $FC"; fi
fi
if printf '%s\n' "$LINKS" | grep -qiE "rel=[\"']?apple-touch-icon"; then pass "apple-touch-icon var"
else info "apple-touch-icon yok"; fi

NLD=$(grep -oiE '<script[^>]*application/ld\+json' "$FLAT" | wc -l | tr -d ' ')
if [ "$NLD" -eq 0 ]; then warn "JSON-LD yapılandırılmış veri yok"
else
  TYPES=$(grep -oE '"@type"[[:space:]]*:[[:space:]]*"[^"]+"' "$FLAT" | sed -E 's/.*"([^"]+)"$/\1/' | sort -u | tr '\n' ' ')
  BAD=""
  if command -v python3 >/dev/null 2>&1; then
    BAD=$(python3 -I - "$FLAT" <<'PY' 2>/dev/null
import sys, re, json
s = open(sys.argv[1], encoding="utf-8", errors="replace").read()
blocks = re.findall(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>', s, re.S | re.I)
bad = 0
for b in blocks:
    try:
        json.loads(b)
    except Exception:
        bad += 1
print(bad)
PY
)
  fi
  if [ -n "$BAD" ] && [ "$BAD" != "0" ]; then warn "JSON-LD: $NLD blok, $BAD tanesi geçersiz JSON (türler: $TYPES)"
  else pass "JSON-LD: $NLD blok (türler: ${TYPES:-belirsiz})"; fi
fi

NH1=$(grep -oiE '<h1[[:space:]>]' "$FLAT" | wc -l | tr -d ' ')
if [ "$NH1" -eq 1 ]; then pass "Tek H1"
elif [ "$NH1" -eq 0 ]; then
  if grep -qiE 'id="(root|app|__next|__nuxt)"' "$FLAT"; then
    warn "H1 yok — sayfa JS ile çiziliyor olabilir; sunucu HTML'inde içerik yoksa tarayıcıda ve Search Console URL denetiminde doğrula"
  else warn "H1 yok"; fi
else warn "$NH1 adet H1 var (tek H1 önerilir)"; fi

# ---------------------------------------------------------------- İçerik kalıntıları
section "Karışık içerik, geliştirme ve içerik kalıntıları"
case "$FINAL" in
  https://*)
    ACTIVE=$(grep -oiE '<(script|iframe)[^>]*src=["'"'"']http://[^"'"'"' >]+' "$FLAT"; printf '%s\n' "$LINKS" | grep -iE "rel=[\"']?stylesheet" | grep -iE "href=[\"']?http://")
    PASSIVE=$(grep -oiE '<(img|source|video|audio)[^>]*src=["'"'"']http://[^"'"'"' >]+' "$FLAT")
    if [ -n "$ACTIVE" ]; then fail "HTTPS sayfada http:// script/iframe/stylesheet (tarayıcı engeller): $(printf '%s\n' "$ACTIVE" | grep -oE 'http://[^"'"'"' >]+' | head -3 | tr '\n' ' ')"
    elif [ -n "$PASSIVE" ]; then warn "HTTPS sayfada http:// medya: $(printf '%s\n' "$PASSIVE" | grep -oE 'http://[^"'"'"' >]+' | head -3 | tr '\n' ' ')"
    else pass "Karışık içerik (http:// kaynak) yok"; fi ;;
esac

DEV=$(grep -oiE 'https?://(localhost|127\.0\.0\.1|0\.0\.0\.0)(:[0-9]+)?[^"'"'"' <>)]*' "$FLAT" | sort -u | head -3)
if [ -n "$DEV" ]; then fail "HTML'de localhost adresi: $(printf '%s' "$DEV" | tr '\n' ' ')"; fi
PREV=$(grep -oiE 'https?://[a-z0-9.-]*(staging|\.vercel\.app|\.netlify\.app|\.pages\.dev|\.herokuapp\.com|\.ngrok)[a-z0-9.-]*' "$FLAT" | tr 'A-Z' 'a-z' | grep -v "://$SITE_HOST\$" | sort -u | head -3)
if [ -n "$PREV" ]; then warn "HTML'de staging/önizleme adresi: $(printf '%s' "$PREV" | tr '\n' ' ')"; fi
[ -z "$DEV$PREV" ] && pass "localhost/staging/önizleme adresi yok"

# Yer tutucu ve test değerleri
PH=$(grep -oE 'GTM-X{3,}|G-X{5,}|UA-X{3,}[-0-9X]*|UA-0{4,}-[0-9]+|G-0{6,}|GTM-0{4,}' "$FLAT" | sort -u | head -3)
if [ -n "$PH" ]; then fail "Yer tutucu analitik kimliği: $(printf '%s' "$PH" | tr '\n' ' ')"; fi
CAP=$(grep -oE '6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI|[123]x0{20}[A-F]{2}' "$FLAT" | sort -u | head -2)
if [ -n "$CAP" ]; then fail "Test CAPTCHA anahtarı (reCAPTCHA/Turnstile test anahtarı her isteği geçirir/engeller): $(printf '%s' "$CAP" | tr '\n' ' ')"; fi
if grep -qE 'pk_test_[A-Za-z0-9]{8,}' "$FLAT"; then warn "Stripe test anahtarı (pk_test_) görünüyor; canlıda pk_live_ beklenir"; fi
case "$SITE_HOST" in
  example.com|www.example.com|example.org|www.example.org) EX="" ;;
  *) EX=$(grep -oiE '(href|src|action)=["'"'"']?https?://(www\.)?example\.(com|org|net)[^"'"'"' >]*' "$FLAT" | sed -E 's/^[a-z]+=["'"'"']?//' | sort -u | head -3) ;;
esac
if [ -n "$EX" ]; then warn "Şablondan kalan example.* bağlantısı: $(printf '%s' "$EX" | tr '\n' ' ')"; fi
[ -z "$PH$CAP$EX" ] && pass "Yer tutucu analitik kimliği, test CAPTCHA anahtarı, example.* bağlantısı yok"

# Görünür metin kalıntıları (etiketler arası metin düğümleri)
TXT="$TMP/text.txt"
grep -oE '>[^<>]{2,}<' "$FLAT" | sed -E 's/^>//; s/<$//; s/^[[:space:]]+|[[:space:]]+$//g' | grep -v '^$' > "$TXT"
if grep -qiE 'lorem ipsum|dolor sit amet|consectetur adipiscing' "$TXT"; then
  warn "Lorem ipsum metni var: $(grep -iE -m1 'lorem ipsum|dolor sit amet|consectetur adipiscing' "$TXT" | cut -c1-60)"
else pass "Lorem ipsum yok"; fi
TODOS=$(grep -E '(^|[^A-Za-z])(TODO|FIXME|TBD|XXX)([^A-Za-z]|$)|Yakında|YAKINDA|Coming soon|Under construction' "$TXT" | head -2 | cut -c1-60 | tr '\n' ' ')
if [ -n "$TODOS" ]; then warn "Taslak/yer tutucu metin: $TODOS"; fi
case "$LANG_V" in
  tr*|TR*)
    EN=$(grep -xE '(Read more|Learn more|Submit|Subscribe|Send|Sign up|Sign in|Log in|Add to cart|Get started|Contact us|Home|About us|All rights reserved\.?|Search|Next|Previous|Load more|Your email|Enter your email)' "$TXT" | sort -u | head -5 | tr '\n' ',' | sed 's/,$//')
    if [ -n "$EN" ]; then warn "TR sayfada İngilizce şablon metni: $EN"; fi ;;
esac

# ---------------------------------------------------------------- Takip script'leri
section "İlk yüklemede takip script'leri (rıza)"
TRACK_FOUND=0
while IFS='|' read -r name rx; do
  [ -n "$name" ] || continue
  if grep -qiE "$rx" "$FLAT"; then
    TRACK_FOUND=1
    warn "$name ilk HTML'de referanslı — rıza öncesi yükleniyor olabilir, tarayıcıda doğrula"
  fi
done <<'EOF'
Google Tag Manager / gtag|googletagmanager\.com
Google Analytics|google-analytics\.com
Google Ads / DoubleClick|googleadservices\.com|doubleclick\.net
Meta Pixel|connect\.facebook\.net|fbevents\.js
Hotjar|static\.hotjar\.com|hotjar\.com
Microsoft Clarity|clarity\.ms
Yandex Metrika|mc\.yandex\.(ru|com)|metrika
TikTok Pixel|analytics\.tiktok\.com
LinkedIn Insight|snap\.licdn\.com
EOF
[ $TRACK_FOUND -eq 0 ] && pass "İlk HTML'de bilinen takip script'i yok (JS ile sonradan eklenebilir; tarayıcıda Ağ sekmesinden doğrula)"

CMP=""
while IFS='|' read -r name rx; do
  [ -n "$name" ] || continue
  grep -qiE "$rx" "$FLAT" && CMP="$CMP $name"
done <<'EOF'
Cookiebot|cookiebot
OneTrust|onetrust|optanon
CookieYes|cookieyes
iubenda|iubenda
Usercentrics|usercentrics
Klaro|klaro
Osano|osano
Complianz|complianz
cookieconsent|cookieconsent
Google Consent Mode|'consent'[[:space:]]*,[[:space:]]*'default'|"consent"[[:space:]]*,[[:space:]]*"default"
EOF
if [ -n "$CMP" ]; then info "Rıza yönetimi ipucu:$CMP"
elif [ $TRACK_FOUND -eq 1 ]; then warn "Takip script'i var ama bilinen bir rıza yönetim aracı görülmedi"; fi

# ---------------------------------------------------------------- Üçüncü taraf envanteri
section "Üçüncü taraf istek envanteri (ilk HTML)"
BASE_DOM=${SITE_HOST#www.}
TP="$TMP/thirdparty.txt"
grep -oiE '<(script|link|img|iframe|source|video|audio|embed)[[:space:]][^>]*>' "$FLAT" | while IFS= read -r tag; do
  u=$(attr "$tag" src); [ -n "$u" ] || u=$(attr "$tag" href)
  case "$u" in //*) u="https:$u" ;; esac
  case "$u" in http://*|https://*) printf '%s\n' "$u" | sed -E 's#^[a-zA-Z]+://([^/:?#]+).*#\1#' | tr 'A-Z' 'a-z' ;; esac
done | sort | uniq -c | sort -rn > "$TP"
N3=0; LIST=""; REPLAY=""
while read -r cnt h; do
  [ -n "$h" ] || continue
  case "$h" in "$BASE_DOM"|*."$BASE_DOM") continue ;; esac
  N3=$((N3+1))
  case "$h" in
    fonts.googleapis.com|fonts.gstatic.com|use.typekit.net|fonts.bunny.net) cat="harici font" ;;
    cdn.jsdelivr.net|unpkg.com|cdnjs.cloudflare.com|code.jquery.com|ajax.googleapis.com|*.stackpath*|*.bootstrapcdn.com|*.cloudfront.net) cat="CDN" ;;
    *sentry*|*bugsnag*|*rollbar*|*datadoghq*|*newrelic*|*nr-data.net) cat="hata/çökme raporu" ;;
    *hotjar*|*clarity.ms|*fullstory*|*logrocket*|*smartlook*|*mouseflow*|*mc.yandex*) cat="oturum kaydı/ısı haritası"; REPLAY="$REPLAY $h" ;;
    *intercom*|*tawk.to|*crisp.chat|*livechatinc*|*zopim*|*zdassets*|*zendesk*|*tidio*|*jivosite*|*drift*|*hubspot*) cat="sohbet/CRM widget'ı" ;;
    *googletagmanager*|*google-analytics*|*doubleclick*|*googleadservices*|*facebook.net|*facebook.com|*tiktok*|*licdn.com|*yandex*) cat="analitik/reklam" ;;
    *youtube*|*ytimg*|*vimeo*|maps.googleapis.com|*google.com) cat="gömülü içerik/harita" ;;
    challenges.cloudflare.com|*recaptcha*|*hcaptcha*) cat="CAPTCHA" ;;
    *stripe*|*iyzipay*|*iyzico*|*paytr*|*paypal*) cat="ödeme" ;;
    *) cat="diğer" ;;
  esac
  [ $N3 -le 15 ] && LIST="$LIST
       $h ($cat, $cnt)"
done < "$TP"
if [ $N3 -eq 0 ]; then pass "İlk HTML'de üçüncü taraf alan adı yok (JS ile sonradan yüklenenler hariç)"
else info "$N3 üçüncü taraf alan adı — yurt dışı aktarım ve aydınlatma kapsamına bak:$LIST"; fi
if [ -n "$REPLAY" ]; then warn "Oturum kaydı/ısı haritası aracı:$REPLAY — parola ve form alanlarının maskelendiğini, rızaya bağlandığını doğrula"; fi

# ---------------------------------------------------------------- Hukuki bağlantılar
section "Hukuki bağlantı ipuçları"
ANCH="$TMP/anchors.txt"
awk '{ gsub(/<[aA][ \t]/, "\n<a "); print }' "$FLAT" | grep '^<a ' | awk '{ sub(/<\/[aA]>.*/, ""); print }' > "$ANCH"
LEGAL_URLS="$TMP/legal_urls.txt"; : > "$LEGAL_URLS"
CORE=0
while IFS='|' read -r label rx; do
  [ -n "$label" ] || continue
  HIT=$(grep -iE "$rx" "$ANCH" | head -1)
  if [ -n "$HIT" ]; then
    H=$(attr "$HIT" href)
    info "$label → ${H:-(href yok)}"
    case "$label" in Aydınlatma*|KVKK*|Gizlilik*) CORE=1 ;; esac
    case "$H" in ''|'#'*|mailto:*|tel:*|javascript:*) ;; *) absolutize "$H" >> "$LEGAL_URLS"; echo >> "$LEGAL_URLS" ;; esac
  fi
done <<'EOF'
Aydınlatma metni|aydınlatma|aydinlatma|AYDINLATMA
KVKK|kvkk|kisisel-veri|kişisel veri|Kişisel Veri
Gizlilik / Privacy|gizlilik|GİZLİLİK|privacy
Çerez / Cookie|çerez|Çerez|ÇEREZ|cerez|cookie
Kullanım koşulları|kullanım koşul|Kullanım Koşul|kullanim-kosul|kullanım şart|Kullanım Şart|terms
Mesafeli satış|mesafeli|Mesafeli|MESAFEL
İade / Cayma|iade|İade|İADE|cayma|Cayma|refund
İletişim|iletişim|İletişim|İLETİŞİM|iletisim|contact
EOF
if [ $CORE -eq 0 ]; then
  warn "Sayfada aydınlatma/KVKK/gizlilik bağlantısı bulunamadı (menü JS ile çiziliyorsa tarayıcıda doğrula)"
fi
if [ -s "$LEGAL_URLS" ]; then
  BROKEN=""
  for u in $(grep -v '^$' "$LEGAL_URLS" | sort -u | head -8); do
    RES=$(fetch "$u" "$TMP/lg.html" "$TMP/lg.h"); C=${RES%%|*}
    case "$C" in 2*) ;; *) BROKEN="$BROKEN $u($C)" ;; esac
  done
  if [ -n "$BROKEN" ]; then fail "Kırık hukuki bağlantı:$BROKEN"
  else pass "Bulunan hukuki bağlantılar 2xx dönüyor"; fi
fi


# ---------------------------------------------------------------- İç bağlantılar
section "İç bağlantılar (ilk 20)"
IL="$TMP/internal.txt"
while IFS= read -r a; do
  h=$(attr "$a" href | sed 's/&amp;/\&/g; s/#.*$//')
  case "$h" in ''|mailto:*|tel:*|javascript:*|data:*) continue ;; esac
  u=$(absolutize "$h")
  uh=$(printf '%s' "$u" | sed -E 's#^[a-zA-Z]+://([^/:?#]+).*#\1#' | tr 'A-Z' 'a-z')
  [ "$uh" = "$SITE_HOST" ] && printf '%s\n' "$u"
done < "$ANCH" | awk '!seen[$0]++' | head -20 > "$IL"
NIL=$(wc -l < "$IL" | tr -d ' ')
if [ "$NIL" -eq 0 ]; then info "Sunucu HTML'inde iç bağlantı bulunamadı (menü JS ile çiziliyor olabilir)"
else
  BAD=""; NBAD=0
  ITO=$TO; [ "$ITO" -gt 10 ] && ITO=10
  while IFS= read -r u; do
    C=$(curl -sS -L --max-redirs 5 -A "$UA" --max-time "$ITO" -o /dev/null -I -w '%{http_code}' "$u" 2>/dev/null)
    case "$C" in 405|403|501|000) C=$(curl -sS -L --max-redirs 5 -A "$UA" --max-time "$ITO" -o /dev/null -w '%{http_code}' "$u" 2>/dev/null) ;; esac
    case "$C" in 4*|5*|000) NBAD=$((NBAD+1)); [ $NBAD -le 5 ] && BAD="$BAD $u($C)" ;; esac
  done < "$IL"
  if [ $NBAD -gt 0 ]; then warn "$NIL iç bağlantıdan $NBAD tanesi hatalı:$BAD"
  else pass "$NIL iç bağlantı denendi, hepsi 2xx/3xx"; fi
fi

# Arama motoru doğrulama/analitik, simge ve og:image dosyaları, URL biçimi, GEO, yerel işletme
# shellcheck source=lib/kontrol-icerik.sh
. "$SCRIPT_DIR/lib/kontrol-icerik.sh"

# ---------------------------------------------------------------- Ajan hazırlığı
section "Ajan hazırlığı (profil: $PROFIL)"
# Ölçütler: isitagentready.com kontrol tanımları ve beceri dokümanları (bkz. referans/seo-geo-teknik.md §D).
# Eksiklik yayını durdurmaz: yokluk INFO, yanlış yapılandırma WARN.

# Content Signals (robots.txt)
if [ "${ROBOTS_OK:-0}" -eq 1 ]; then
  CSIG=$(tr -d '\r' < "$RB" | grep -iE '^[[:space:]]*(content-signal|content-usage)[[:space:]]*:' | head -2)
  if [ -n "$CSIG" ]; then
    pass "robots.txt içerik sinyali: $(printf '%s' "$CSIG" | head -1 | sed -E 's/^[[:space:]]+//')"
    printf '%s\n' "$CSIG" | grep -iE '^[[:space:]]*content-signal' | grep -viqE '(ai-train|search|ai-input)=(yes|no)' \
      && warn "Content-Signal satırında tanınan anahtar=değer yok (ai-train / search / ai-input = yes|no)"
  else info "robots.txt'de Content-Signal yok (ör. 'Content-Signal: search=yes, ai-input=yes, ai-train=no')"; fi
  if [ "${AI_RULES:-0}" -eq 1 ]; then pass "robots.txt'de AI botlarına özel kural var (ayrıntı İndekslenebilirlik bölümünde)"
  else info "AI botlarına özel kural yok; '*' grubu hepsine uygulanıyor (Cloudflare bunu da geçer sayar)"; fi
else info "robots.txt yok — Content Signals ve AI bot kuralları denetlenemedi"; fi

# Link başlıkları (RFC 8288)
LINKH=$(printf '%s\n' "$LASTH" | grep -i '^link:' | sed -E 's/^[^:]*:[[:space:]]*//' | tr '\n' ',')
if [ -z "$LINKH" ]; then info "Ana sayfada Link başlığı yok (ör. rel=\"api-catalog\", rel=\"describedby\", rel=\"alternate\" type=text/markdown)"
else
  RELS=$(printf '%s' "$LINKH" | grep -oiE 'rel="?[a-z0-9. -]+"?' | tr 'A-Z' 'a-z' | sed -E 's/^rel="?//; s/"$//' | tr ' ' '\n' | grep -v '^$' | sort -u | tr '\n' ' ')
  # alternate belgede yok ama Cloudflare tarayıcısı "agent-useful" sayıyor (blog.cloudflare.com taramasında gözlendi)
  USEFUL=$(printf '%s' "$RELS" | tr ' ' '\n' | grep -xE 'api-catalog|service-desc|service-doc|describedby|ai-catalog|ard|alternate' | tr '\n' ' ')
  if [ -n "$USEFUL" ]; then pass "Link başlığında ajanlara yönelik rel: $USEFUL"
  else info "Link başlığı var ama ajanlara yönelik rel yok (bulunan: $RELS)"; fi
fi

# Markdown pazarlığı
MDH="$TMP/md.h"
MDC=$(curl -sS -L --max-redirs 5 -A "$UA" --max-time "$TO" -H 'Accept: text/markdown' -H 'Cache-Control: no-cache' \
  -o "$TMP/md.body" -D "$MDH" -w '%{content_type}' "$FINAL" 2>/dev/null)
case "$MDC" in
  text/markdown*)
    if last_headers "$MDH" | grep -i '^vary:' | grep -qiE 'accept([^-]|$)'; then pass "Accept: text/markdown → Markdown dönüyor, Vary: Accept var"
    else warn "Markdown dönüyor ama Vary: Accept yok — önbellek HTML/Markdown sürümlerini karıştırabilir"; fi
    printf '%s\n' "$LASTH" | grep -i '^vary:' | grep -qiE 'accept([^-]|$)' \
      || warn "HTML yanıtında Vary: Accept yok — Cloudflare her iki yanıtta da istiyor (önbellek karışması)" ;;
  *) info "Accept: text/markdown ile HTML dönüyor (${MDC:-yanıt yok}); Markdown pazarlığı yok" ;;
esac

# Search for Agents
AEP=$(attr "$(meta_by 'agent:endpoint')" content)
case "$MDC" in text/markdown*) [ -n "$AEP" ] || AEP=$(grep -iE '^[[:space:]]*(endpoint|search):' "$TMP/md.body" 2>/dev/null | head -1 | sed -E 's/^[^:]*:[[:space:]]*//; s/^"//; s/"$//') ;; esac
SH="$TMP/s.h"
SC=$(curl -sS -A "$UA" --max-time "$TO" -H 'Accept: text/markdown' -o "$TMP/s.body" -D "$SH" -w '%{http_code}|%{content_type}' "$ORIGIN/.well-known/search?q=iletisim" 2>/dev/null)
SCODE=${SC%%|*}; SCT=${SC#*|}
if [ "$SCODE" = "200" ] && { case "$SCT" in text/markdown*) true ;; *) false ;; esac || grep -qi '^accept-query:' "$SH" || head -c 64 "$TMP/s.body" | grep -q '^# Search results'; }; then
  pass "Search for Agents: /.well-known/search çalışıyor${AEP:+ (duyuru: $AEP)}"
elif [ -n "$AEP" ]; then warn "agent:endpoint duyurulmuş ($AEP) ama /.well-known/search arama sonucu döndürmüyor ($SCODE)"
else info "Search for Agents yok (/.well-known/search ve agent:endpoint duyurusu yok)"; fi

# DNS for AI Discovery (DNS-AID)
if command -v dig >/dev/null 2>&1; then
  DFOUND=""
  # Cloudflare tarayıcısı SVCB (64) ve HTTPS (65) kayıtlarını sorgular (API kanıt adımlarında gözlendi).
  # Eski dig sürümleri bu türleri RFC 3597 biçiminde (\# ...) yazar; CNAME satırları elenir.
  for n in _index._agents _a2a._agents _mcp._agents; do
    for t in TYPE64 TYPE65; do
      ans=$(dig +short +time=3 +tries=1 -t "$t" "$n.$SITE_HOST" 2>/dev/null | grep -E '^([0-9]+ |\\# )' | head -1)
      [ -n "$ans" ] && DFOUND="$DFOUND $n($([ "$t" = TYPE64 ] && echo SVCB || echo HTTPS))"
    done
  done
  ans=$(dig +short +time=3 +tries=1 -t TXT "_index._agents.$SITE_HOST" 2>/dev/null | grep '^"' | head -1)
  [ -n "$ans" ] && DFOUND="$DFOUND _index._agents(TXT)"
  if [ -n "$DFOUND" ]; then pass "DNS-AID kaydı:$DFOUND"
  else info "DNS-AID kaydı yok (_index/_a2a/_mcp._agents SVCB/HTTPS) — yalnız ajan uç noktası yayımlayan sitelere gerekir"; fi
else info "DNS-AID doğrulanamadı: dig bulunamadı"; fi

# /.well-known keşif dosyaları
wk_probe() { # yol -> "kod|ctype"
  curl -sS -A "$UA" --max-time "$TO" -o "$TMP/wk.body" -w '%{http_code}|%{content_type}' "$ORIGIN$1" 2>/dev/null
}
WKR=$(wk_probe "/.well-known/yayin-oncesi-yok-$$"); WK_CATCHALL=0
case "${WKR%%|*}" in 2*) WK_CATCHALL=1; warn "/.well-known/ altında olmayan dosya 200 dönüyor (catch-all) — ajanlar sahte keşif dosyası görür" ;; esac
wk_list() {
  FOUND=""
  for path in "$@"; do
    W=$(wk_probe "$path"); WC=${W%%|*}; WT=${W#*|}
    if [ "$WK_CATCHALL" -eq 0 ] && [ "${WC#2}" != "$WC" ] && ! is_html "$WT" "$TMP/wk.body"; then FOUND="$FOUND $path"; fi
  done
  printf '%s' "$FOUND"
}
F=$(wk_list /.well-known/ai-catalog.json /.well-known/api-catalog /.well-known/agent-skills/index.json)
if [ -n "$F" ]; then pass "Keşif dosyaları:$F"
else info "ai-catalog.json / api-catalog / agent-skills yok — içerik sitesine gerekmez"; fi

if [ "$PROFIL" = "tum" ]; then
  F=$(wk_list /.well-known/openid-configuration /.well-known/oauth-authorization-server /.well-known/oauth-protected-resource \
      /.well-known/mcp/server-card.json /.well-known/mcp.json /.well-known/agent-card.json \
      /.well-known/http-message-signatures-directory /.well-known/ucp /.well-known/acp.json /auth.md /openapi.json)
  if [ -n "$F" ]; then pass "API/OAuth/MCP/A2A/ödeme keşfi:$F"
  else info "API/OAuth/MCP/A2A/ödeme keşif dosyası yok (API veya ajan hizmeti sunmuyorsanız beklenen durum)"; fi
  X=$(curl -sS -A "$UA" --max-time "$TO" -o /dev/null -w '%{http_code}' "$ORIGIN/api" 2>/dev/null)
  [ "$X" = "402" ] && info "/api 402 dönüyor (x402 ödeme işareti olabilir)"
else
  info "API, OAuth, MCP, A2A ve ödeme protokolü kontrolleri atlandı — tanıtım sitesine gerekmez (--profil tum ile açılır)"
fi

# Cloudflare "Is It Agent Ready?" (isteğe bağlı)
if [ "$CF" -eq 1 ]; then
  info "Not: URL Cloudflare'in servisine (isitagentready.com) gönderiliyor"
  if [ "$PROFIL" = "tum" ]; then BODYJ="{\"url\":\"$FINAL\"}"
  else BODYJ="{\"url\":\"$FINAL\",\"enabledChecks\":[\"robotsTxt\",\"sitemap\",\"linkHeaders\",\"dnsAid\",\"markdownNegotiation\",\"searchForAgents\",\"robotsTxtAiRules\",\"contentSignals\"]}"; fi
  CFJ="$TMP/cf.json"
  CFC=$(curl -sS -X POST --max-time 120 -H 'Content-Type: application/json' --data-binary "$BODYJ" \
        -o "$CFJ" -w '%{http_code}' https://isitagentready.com/api/scan 2>/dev/null)
  if [ "$CFC" != "200" ]; then warn "Cloudflare taraması yapılamadı (HTTP ${CFC:-000})"
  elif command -v jq >/dev/null 2>&1; then
    info "Cloudflare seviyesi: $(jq -r '"\(.level) — \(.levelName)"' "$CFJ")"
    jq -r '.checks|to_entries[]|.key as $g|.value|to_entries[]|select(.value.status!="neutral")|"       \(.value.status|ascii_upcase) \($g).\(.key): \(.value.message)"' "$CFJ"
    jq -r 'if .nextLevel then "       Sonraki seviye \(.nextLevel.target) (\(.nextLevel.name)) için: " + ([.nextLevel.requirements[]?.check]|join(", ")) else empty end' "$CFJ"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -I - "$CFJ" <<'PY'
import sys, json
d = json.load(open(sys.argv[1], encoding="utf-8"))
print("[INFO] Cloudflare seviyesi: %s — %s" % (d.get("level"), d.get("levelName")))
for g, v in (d.get("checks") or {}).items():
    for k, c in v.items():
        if c.get("status") != "neutral":
            print("       %s %s.%s: %s" % (c.get("status", "").upper(), g, k, c.get("message", "")))
n = d.get("nextLevel") or {}
if n:
    print("       Sonraki seviye %s (%s) için: %s" % (n.get("target"), n.get("name"), ", ".join(r.get("check", "") for r in n.get("requirements", []))))
PY
    N_INFO=$((N_INFO+1))
  else
    info "Cloudflare seviyesi: $(grep -oE '"level":[0-9]+' "$CFJ" | head -1 | cut -d: -f2) — $(grep -oE '"levelName":"[^"]*"' "$CFJ" | head -1 | cut -d'"' -f4) (ayrıntı için jq veya python3 gerekir)"
  fi
fi

summary
