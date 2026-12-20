#!/usr/bin/env bash
# Yayın öncesi çok sayfalı tarama.
# Kullanım: tarama.sh [--sayfa N] <url> [zaman_asimi_sn]
#   --sayfa N   taranacak en fazla sayfa (varsayılan 25, üst sınır 200)
# URL kaynağı: robots.txt'deki Sitemap satırı veya /sitemap.xml (index ise alt sitemap'ler);
# sitemap yoksa ana sayfanın iç bağlantıları. Sayfalar 4 paralel istekle, her istekten önce
# kısa beklemeyle alınır.
# Bağımlılık: bash 3.2+, curl, grep, sed, awk, tr, xargs. gzip varsa .xml.gz sitemap'ler açılır.
# Çıkış kodu: 0 = FAIL yok, 1 = en az bir FAIL, 2 = kullanım hatası.

export LC_ALL=C
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
UA="Mozilla/5.0 (compatible; yayin-oncesi-tarama/1.0)"
PARALEL=4
BEKLEME=0.4

# shellcheck source=lib/ortak.sh
. "$SCRIPT_DIR/lib/ortak.sh"

# ---------------------------------------------------------------- İşçi (tek sayfa)
# tarama.sh --_isci CIKTI_DIZINI ZAMAN_ASIMI SIRA URL KAYNAK
# Çıktı: CIKTI_DIZINI/p_SIRA.txt — anahtar=değer satırları
isci() {
  OUT=$1; TO=$2; IDX=$3; U=$4; SRC=$5
  D="$OUT/w$IDX"; mkdir -p "$D"
  F="$OUT/p_$IDX.txt"
  kv() { printf '%s=%s\n' "$1" "$(printf '%s' "$2" | tr '\t\r\n' '   ')" >> "$F"; }
  : > "$F"
  kv url "$U"; kv src "$SRC"
  sleep "$BEKLEME"
  R=$(curl -sS -L --max-redirs 10 --compressed -A "$UA" --max-time "$TO" -o "$D/b" -D "$D/h" \
      -w '%{http_code}|%{url_effective}|%{num_redirects}|%{content_type}' "$U" 2>/dev/null); RC=$?
  if [ $RC -ne 0 ] && [ -z "$R" ]; then kv code 000; kv err "$(curl_err $RC)"; return 0; fi
  CODE=${R%%|*}; R1=${R#*|}; FIN=${R1%%|*}; R2=${R1#*|}; NRED=${R2%%|*}; CT=${R2#*|}
  [ $RC -ne 0 ] && kv err "$(curl_err $RC)"
  kv code "$CODE"; kv final "$FIN"; kv nred "$NRED"; kv ctype "$CT"
  kv size "$(wc -c < "$D/b" 2>/dev/null | tr -d ' ')"
  LH=$(last_headers "$D/h")
  kv xrobots "$(hdr "$LH" x-robots-tag)"
  is_html "$CT" "$D/b" || { kv html 0; return 0; }
  kv html 1
  FL="$D/flat"; tr '\r\n\t' '   ' < "$D/b" > "$FL"
  METAS=$(grep -oiE '<meta[[:space:]][^>]*>' "$FL")
  LINKS=$(grep -oiE '<link[[:space:]][^>]*>' "$FL")
  mb() { printf '%s\n' "$METAS" | grep -iE "(name|property)=[\"']?$1[\"' />]" | head -1; }

  T=$(grep -oiE '<title[^>]*>[^<]*</title>' "$FL" | head -1 | sed -E 's/<[^>]*>//g; s/^[[:space:]]+|[[:space:]]+$//g')
  kv title "$T"; kv tlen "$(charlen "$T")"
  DS=$(attr "$(mb description)" content)
  kv desc "$DS"; kv dlen "$(charlen "$DS")"
  kv h1 "$(grep -oiE '<h1[[:space:]>]' "$FL" | wc -l | tr -d ' ')"
  kv lang "$(attr "$(grep -oiE '<html[^>]*>' "$FL" | head -1)" lang)"
  CAN=$(attr "$(printf '%s\n' "$LINKS" | grep -iE "rel=[\"']?canonical[\"' ]" | head -1)" href | sed 's/&amp;/\&/g')
  kv canon "$CAN"
  kv mrobots "$(attr "$(printf '%s\n' "$METAS" | grep -iE "name=[\"']?(robots|googlebot)[\"' ]" | head -1)" content)"
  kv ogt "$(attr "$(mb og:title)" content | cut -c1-80)"
  kv ogi "$(attr "$(mb og:image)" content | cut -c1-200)"
  IMGS=$(grep -oiE '<img[[:space:]][^>]*>' "$FL")
  NIMG=$(printf '%s' "$IMGS" | grep -c . ); NOALT=$(printf '%s\n' "$IMGS" | grep . | grep -viEc '[[:space:]]alt([[:space:]]*=|[[:space:]/>])')
  kv imgs "$NIMG"; kv noalt "$NOALT"
  kv words "$(word_count "$FL")"
  kv ld "$(grep -oE '"@type"[[:space:]]*:[[:space:]]*"[^"]+"' "$FL" | sed -E 's/.*"([^"]+)"$/\1/' | sort -u | tr '\n' ' ')"
  PH=$(host_of "$FIN")
  kv links "$(grep -oiE '<a[[:space:]][^>]*>' "$FL" | grep -oiE "[[:space:]]href=(\"[^\"]*\"|'[^']*'|[^[:space:]>]+)" \
     | sed -E 's/^[[:space:]]*[hH][rR][eE][fF]=//; s/^["'"'"']//; s/["'"'"']$//; s/#.*$//' \
     | awk -v h="$PH" '
        /^(mailto|tel|javascript|data):/ || $0=="" { next }
        /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\// || /^\/\// { x=$0; sub(/^[a-zA-Z0-9+.-]*:?\/\//, "", x); sub(/[\/:?].*$/, "", x); if (tolower(x)!=h) next }
        { if (!seen[$0]++) n++ } END { print n+0 }')"
  case "$FIN" in https://*)
    kv mixa "$(grep -oiE '<(script|iframe)[^>]*src=["'"'"']http://[^"'"'"' >]+' "$FL" | wc -l | tr -d ' ')"
    kv mixp "$(grep -oiE '<(img|source|video|audio)[^>]*src=["'"'"']http://[^"'"'"' >]+' "$FL" | wc -l | tr -d ' ')" ;;
  esac
  HL=""
  printf '%s\n' "$LINKS" | grep -iE "hreflang=" > "$D/hl"
  while IFS= read -r l; do
    [ -n "$l" ] || continue
    HL="$HL $(attr "$l" hreflang | tr 'A-Z' 'a-z')>$(attr "$l" href | sed 's/&amp;/\&/g')"
  done < "$D/hl"
  kv hreflang "$HL"
  # canonical başka URL'yi gösteriyorsa hedefin durumu
  case "$CAN" in
    http://*|https://*)
      if [ "$CAN" != "$FIN" ]; then
        kv canon_code "$(curl -sS -A "$UA" --max-time "$TO" -o /dev/null -w '%{http_code}' "$CAN" 2>/dev/null)"
      fi ;;
  esac
  rm -rf "$D"
}

if [ "${1:-}" = "--_isci" ]; then shift; isci "$@"; exit 0; fi

# ---------------------------------------------------------------- Argümanlar
usage() {
  echo "Kullanım: $0 [--sayfa N] <url> [zaman_asimi_sn]" >&2
  echo "Örnek:    $0 --sayfa 25 https://ornek.com.tr" >&2
  exit 2
}
URL=""; NMAX=25; TO=15
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage ;;
    --sayfa) [ $# -ge 2 ] || usage; NMAX=$2; shift ;;
    --sayfa=*) NMAX=${1#--sayfa=} ;;
    -*) usage ;;
    *) if [ -z "$URL" ]; then URL=$1; else TO=$1; fi ;;
  esac
  shift
done
[ -n "$URL" ] || usage
case "$NMAX" in ''|*[!0-9]*) usage ;; esac
case "$TO" in ''|*[!0-9]*) usage ;; esac
[ "$NMAX" -ge 1 ] || usage
[ "$NMAX" -gt 200 ] && NMAX=200
command -v curl >/dev/null 2>&1 || { echo "curl bulunamadı." >&2; exit 2; }
case "$URL" in http://*|https://*) ;; *) URL="https://$URL" ;; esac

TMP=$(mktemp -d 2>/dev/null || mktemp -d -t yayinoncesitarama)
trap 'rm -rf "$TMP"' EXIT
T0=$(date +%s)

printf '%sYayın öncesi tarama:%s %s (en fazla %s sayfa)\n' "$C_H" "$C_0" "$URL" "$NMAX"

# ---------------------------------------------------------------- Ana sayfa, robots, sitemap
section "URL kaynağı"
RES=$(fetch "$URL" "$TMP/home.html" "$TMP/home.h"); RC=$?
if [ $RC -ne 0 ]; then fail "Ana sayfa alınamadı: $(curl_err $RC) — $URL"; summary; fi
HOME_FINAL=$(printf '%s' "$RES" | cut -d'|' -f2)
SITE_HOST=$(host_of "$HOME_FINAL")
SCHEME=${HOME_FINAL%%://*}
ORIGIN="$SCHEME://$SITE_HOST"

RCODE=$(curl -sS -L --max-redirs 5 -A "$UA" --max-time "$TO" -o "$TMP/robots.txt" -w '%{http_code}' "$ORIGIN/robots.txt" 2>/dev/null)
[ "$RCODE" = "200" ] && ! is_html "" "$TMP/robots.txt" || : > "$TMP/robots.txt"
SMS=$(tr -d '\r' < "$TMP/robots.txt" | grep -iE '^[[:space:]]*sitemap[[:space:]]*:' | sed -E 's/^[^:]*:[[:space:]]*//; s/[[:space:]]+$//')

LOCS="$TMP/locs.txt"; : > "$LOCS"
SMCAP=5000
# sm_get URL DOSYA -> 0 = XML alındı
sm_get() {
  c=$(curl -sS -L --max-redirs 5 --compressed -A "$UA" --max-time "$TO" -o "$2.raw" -w '%{http_code}' "$1" 2>/dev/null)
  [ "$c" = "200" ] || return 1
  if head -c 2 "$2.raw" | od -An -tx1 | grep -q '1f 8b'; then
    command -v gzip >/dev/null 2>&1 || return 1
    gzip -dc < "$2.raw" > "$2" 2>/dev/null || return 1
  else mv "$2.raw" "$2"; fi
  grep -qiE '<urlset|<sitemapindex' "$2"
}
sm_locs() { tr '\r\n' '  ' < "$1" | grep -oiE '<loc>[^<]*</loc>' | sed -E 's#</?loc>##g; s/^[[:space:]]+|[[:space:]]+$//g; s/&amp;/\&/g'; }
SM_USED=""; NCHILD=0
# robots.txt'deki tüm Sitemap satırları (yoksa varsayılan yollar). Index'ler kuyrukla açılır;
# toplam en fazla 12 sitemap dosyası okunur.
Q="$TMP/smq.txt"
if [ -n "$SMS" ]; then printf '%s\n' "$SMS" > "$Q"; else printf '%s\n' "$ORIGIN/sitemap.xml" "$ORIGIN/sitemap_index.xml" > "$Q"; fi
QI=0
while [ $NCHILD -lt 12 ]; do
  QI=$((QI+1)); s=$(sed -n "${QI}p" "$Q"); [ -n "$s" ] || break
  [ "$(wc -l < "$LOCS")" -ge $SMCAP ] && break
  sm_get "$s" "$TMP/sm.xml" || continue
  NCHILD=$((NCHILD+1))
  if grep -qi '<sitemapindex' "$TMP/sm.xml"; then sm_locs "$TMP/sm.xml" | grep -vxFf "$Q" >> "$Q"
  else sm_locs "$TMP/sm.xml" >> "$LOCS"; fi
  [ $QI -le "$(printf '%s\n' "$SMS" | grep -c .)" ] && SM_USED="$SM_USED $s"
  [ -z "$SMS" ] && [ -z "$SM_USED" ] && SM_USED=" $s"
  [ -z "$SMS" ] && grep -qi '<urlset' "$TMP/sm.xml" && [ $QI -eq 1 ] && break
done
SM_USED=${SM_USED# }
awk '!seen[$0]++' "$LOCS" | grep -E '^https?://' | head -$SMCAP > "$LOCS.u"; mv "$LOCS.u" "$LOCS"
NLOCS=$(grep -c . "$LOCS")

JOBS="$TMP/jobs.txt"; : > "$JOBS"
ok_url() { case "$1" in *[\ \'\"\\]*|'') return 1 ;; esac; return 0; }
printf '1 %s ana\n' "$HOME_FINAL" >> "$JOBS"
if [ "$NLOCS" -gt 0 ]; then
  info "Sitemap: $SM_USED ($NCHILD sitemap dosyası okundu, üst sınır 12) — $NLOCS URL$([ "$NLOCS" -ge $SMCAP ] && echo " (üst sınır)")"
  grep -vxF "$HOME_FINAL" "$LOCS" | awk -v n=$((NMAX-1)) '
    { a[++m]=$0 } END { if (n<=0) exit; if (m<=n) { for(i=1;i<=m;i++) print a[i]; exit }
      st=m/n; for(i=0;i<n;i++) print a[int(i*st)+1] }' > "$TMP/sec.txt"
  SRC=sitemap
else
  info "Sitemap bulunamadı; ana sayfanın iç bağlantıları taranıyor"
  tr '\r\n\t' '   ' < "$TMP/home.html" | grep -oiE '<a[[:space:]][^>]*>' | grep -oiE "[[:space:]]href=(\"[^\"]*\"|'[^']*'|[^[:space:]>]+)" \
    | sed -E 's/^[[:space:]]*[hH][rR][eE][fF]=//; s/^["'"'"']//; s/["'"'"']$//; s/#.*$//; s/&amp;/\&/g' \
    | while IFS= read -r h; do
        case "$h" in ''|mailto:*|tel:*|javascript:*|data:*) continue ;; esac
        u=$(absolutize "$h")
        [ "$(host_of "$u")" = "$SITE_HOST" ] || continue
        case "$u" in *.jpg|*.jpeg|*.png|*.gif|*.webp|*.svg|*.pdf|*.zip|*.mp4|*.mp3|*.css|*.js|*.xml) continue ;; esac
        printf '%s\n' "$u"
      done | awk '!seen[$0]++' | grep -vxF "$HOME_FINAL" | head -$((NMAX-1)) > "$TMP/sec.txt"
  SRC=baglanti
fi
i=1
while IFS= read -r u; do
  ok_url "$u" || continue
  i=$((i+1)); printf '%s %s %s\n' "$i" "$u" "$SRC" >> "$JOBS"
done < "$TMP/sec.txt"
NJOB=$(grep -c . "$JOBS")
info "$NJOB sayfa taranacak ($PARALEL paralel, istek başına ${BEKLEME} sn bekleme, User-Agent: $UA)"

# ---------------------------------------------------------------- Paralel tarama
OUT="$TMP/out"; mkdir -p "$OUT"
awk '{print $1, $2, $3}' "$JOBS" | xargs -P "$PARALEL" -n 3 bash "$SCRIPT_DIR/tarama.sh" --_isci "$OUT" "$TO"

# ---------------------------------------------------------------- Sonuçları oku
# Her sayfa için düz bir satır: TAB ile ayrılmış alanlar
FIELDS="url src code final nred ctype size xrobots html title tlen desc dlen h1 lang canon mrobots ogt ogi imgs noalt words ld links mixa mixp hreflang canon_code err"
to_row() {
  awk -F'=' -v fields="$FIELDS" '
    { k=$1; v=substr($0, length(k)+2); val[k]=v }
    END { n=split(fields, fl, " "); line=""; for (i=1;i<=n;i++) line=line (i>1?"\t":"") val[fl[i]]; print line }' "$1"
}
ROWS="$TMP/rows.tsv"; : > "$ROWS"
for f in "$OUT"/p_*.txt; do
  [ -f "$f" ] && to_row "$f" >> "$ROWS"
done
# Sütun numaraları
col() { i=0; for x in $FIELDS; do i=$((i+1)); [ "$x" = "$1" ] && { echo $i; return; }; done; }
for x in $FIELDS; do eval "C_$x=$(col "$x")"; done

ISS="$TMP/issues.tsv"; : > "$ISS"   # SEV \t ANAHTAR \t URL \t AYRINTI
# Sayfa düzeyi kontroller (awk)
awk -F'\t' -v OFS='\t' -v host="$SITE_HOST" \
  -v cu=$C_url -v cs=$C_src -v cc=$C_code -v cf=$C_final -v cn=$C_nred -v ch=$C_html -v ct=$C_title -v ctl=$C_tlen \
  -v cdl=$C_dlen -v ch1=$C_h1 -v cl=$C_lang -v ccan=$C_canon -v cmr=$C_mrobots -v cxr=$C_xrobots -v cogt=$C_ogt \
  -v cogi=$C_ogi -v cim=$C_imgs -v cna=$C_noalt -v cw=$C_words -v cld=$C_ld -v clk=$C_links -v cma=$C_mixa \
  -v cmp=$C_mixp -v csz=$C_size -v ccc=$C_canon_code -v cer=$C_err '
  function out(sev, key, det) { print sev, key, u, det }
  function hostof(x) { sub(/^[a-zA-Z]+:\/\//, "", x); sub(/[\/:?#].*$/, "", x); return tolower(x) }
  {
    u=$cu; code=$cc; src=$cs; fin=$cf
    if (code=="000" || code=="") { out("FAIL", "Sayfa alınamadı", $cer); next }
    if (code ~ /^[45]/) {
      if (src=="sitemap") out("FAIL", "Sitemap URL hata dönüyor (4xx/5xx)", code)
      else if (code ~ /^(401|403|429|503)$/) out("WARN", "Erişim engellendi (WAF/bot koruması olabilir)", code)
      else out("FAIL", "İç bağlantı hata dönüyor (4xx/5xx)", code)
      next
    }
    if (code != "200") out("WARN", "Son durum 200 değil", code)
    if ($cn+0 > 0) {
      if (src=="sitemap") out("WARN", "Sitemap URL yönleniyor (sitemap son adresi listelemeli)", "→ " fin)
      else if (src=="baglanti") out("INFO", "İç bağlantı yönleniyor", "→ " fin)
    }
    if ($ch != "1") { out("INFO", "HTML değil", ""); next }
    ni = (tolower($cmr) ~ /noindex|none/) || (tolower($cxr) ~ /noindex|none/)
    if (ni) {
      if (src=="ana") out("FAIL", "Ana sayfa noindex", $cmr " " $cxr)
      else if (src=="sitemap") out("WARN", "Sitemap URL noindex (sitemap\047ten çıkarın ya da noindex\047i kaldırın)", $cmr " " $cxr)
      else out("INFO", "noindex sayfa", $cmr " " $cxr)
    }
    can=$ccan
    if (can=="") out("WARN", "canonical yok", "")
    else if (can !~ /^https?:\/\//) out("WARN", "canonical mutlak URL değil", can)
    else {
      chost=hostof(can)
      if (can ~ /localhost|127\.0\.0\.1/) out("FAIL", "canonical geliştirme adresini gösteriyor", can)
      else if (chost != host && chost != "www." host && "www." chost != host) out("FAIL", "canonical başka alan adını gösteriyor", can)
      else if (chost != host) out("WARN", "canonical www/kök farklı sürümü gösteriyor", can)
      if (can != fin) {
        if (src=="sitemap") out("WARN", "Sitemap URL başka bir URL\047ye canonical veriyor", can)
        else out("INFO", "canonical kendini göstermiyor", can)
        cc2=$ccc
        if (cc2 ~ /^(404|410|5)/) out("FAIL", "canonical hedefi hata dönüyor", can " (" cc2 ")")
        else if (cc2 ~ /^3/) out("WARN", "canonical hedefi yönleniyor", can " (" cc2 ")")
        else if (cc2 ~ /^4/) out("WARN", "canonical hedefi 200 dönmüyor", can " (" cc2 ")")
      }
    }
    if ($ct=="") out("FAIL", "title yok", "")
    else if ($ctl+0 > 60) out("WARN", "title 60 karakterden uzun (SERP\047te kesilebilir)", $ctl " kr")
    else if ($ctl+0 < 10) out("WARN", "title çok kısa", $ctl " kr")
    if ($cdl+0 == 0) out("WARN", "meta description yok", "")
    else if ($cdl+0 > 160 || $cdl+0 < 50) out("INFO", "meta description 50–160 karakter dışında", $cdl " kr")
    if ($ch1+0 == 0) out("WARN", "H1 yok", "")
    else if ($ch1+0 > 1) out("INFO", "Birden fazla H1", $ch1)
    if ($cl=="") out("WARN", "html lang yok", "")
    if ($cogt=="") out("WARN", "og:title yok", "")
    if ($cogi=="") out("WARN", "og:image yok", "")
    if ($cim+0 > 0 && $cna+0 > 0) out("WARN", "alt özniteliği olmayan görsel", $cna "/" $cim " (%" int(100*$cna/$cim) ")")
    w=$cw+0
    if (w < 50) out("WARN", "Ham HTML\047de 50\047den az kelime (JS ile çiziliyor ya da boş)", w " kelime")
    else if (w < 200) out("INFO", "Az metin (200 kelimeden az; ince içerik olabilir, gözden geçir)", w " kelime")
    if ($clk+0 == 0) out("WARN", "Sunucu HTML\047inde iç bağlantı yok", "")
    if ($csz+0 > 2097152) out("WARN", "HTML 2 MB\047tan büyük (Googlebot ilk 2 MB\047ı işler)", int($csz/1024) " KB")
    if ($cma+0 > 0) out("FAIL", "Karışık içerik: http:// script/iframe", $cma)
    else if ($cmp+0 > 0) out("WARN", "Karışık içerik: http:// medya", $cmp)
  }' "$ROWS" >> "$ISS"

# Sayfalar arası: yinelenenler
dup() { # SÜTUN ANAHTAR
  awk -F'\t' -v c="$1" -v cc=$C_code -v ch=$C_html '$cc=="200" && $ch=="1" && $c!="" {print $c}' "$ROWS" | sort | uniq -d | head -20 |
  while IFS= read -r v; do
    awk -F'\t' -v c="$1" -v v="$v" -v OFS='\t' -v k="$2" '$c==v {print "WARN", k, $1, substr(v,1,80)}' "$ROWS"
  done >> "$ISS"
}
dup "$C_title" "Yinelenen title"
dup "$C_desc" "Yinelenen meta description"
# Aynı canonical'ı gösteren farklı sayfalar
awk -F'\t' -v c=$C_canon -v f=$C_final -v cc=$C_code '$cc=="200" && $c!="" {print $c "\t" $f}' "$ROWS" | sort -u \
  | awk -F'\t' '{n[$1]++; u[$1]=u[$1] " " $2} END {for (k in n) if (n[k]>1) print "WARN\tAynı canonical birden fazla sayfada\t" k "\t" n[k] " sayfa:" u[k]}' >> "$ISS"

# Site genelinde noindex
NHTML=$(awk -F'\t' -v ch=$C_html '$ch=="1"' "$ROWS" | grep -c .)
NNI=$(awk -F'\t' -v ch=$C_html -v a=$C_mrobots -v b=$C_xrobots '$ch=="1" && (tolower($a) ~ /noindex|none/ || tolower($b) ~ /noindex|none/)' "$ROWS" | grep -c .)
if [ "$NHTML" -ge 2 ] && [ $((NNI * 2)) -ge "$NHTML" ]; then
  printf 'FAIL\tTaranan sayfaların yarısından fazlası noindex (site genelinde noindex sızıntısı?)\t%s\t%s/%s sayfa\n' "$ORIGIN" "$NNI" "$NHTML" >> "$ISS"
fi

# hreflang: kendine referans, x-default, karşılıklılık. Taranmamış hedeflerden en fazla 6'sı
# yalnız bu kontrol için ayrıca alınır.
HLT="$TMP/hl_targets.txt"
awk -F'\t' -v h=$C_hreflang '$h!="" { n=split($h, a, " "); for (i=1;i<=n;i++) { split(a[i], p, ">"); if (p[2] ~ /^https?:\/\//) print p[2] } }' "$ROWS" \
  | awk '!seen[$0]++' > "$HLT"
ROWS2="$TMP/rows2.tsv"; : > "$ROWS2"
if [ -s "$HLT" ]; then
  awk -F'\t' -v u=$C_url -v f=$C_final -v c=$C_canon '{print $u; print $f; print $c}' "$ROWS" | grep . | sort -u > "$TMP/known.txt"
  grep -vxFf "$TMP/known.txt" "$HLT" | head -6 > "$TMP/hl_fetch.txt"
  if [ -s "$TMP/hl_fetch.txt" ]; then
    OUT2="$TMP/out2"; mkdir -p "$OUT2"
    j=1000; while IFS= read -r u; do ok_url "$u" || continue; j=$((j+1)); echo "$j $u hreflang"; done < "$TMP/hl_fetch.txt" \
      | xargs -P "$PARALEL" -n 3 bash "$SCRIPT_DIR/tarama.sh" --_isci "$OUT2" "$TO"
    for f in "$OUT2"/p_*.txt; do [ -f "$f" ] && to_row "$f" >> "$ROWS2"; done
  fi
  # 1. geçiş: kimlik eşlemesi (url/final/canonical -> final); 2. geçiş: kontroller
  { awk -v OFS='\t' '{print $0, "1"}' "$ROWS"; awk -v OFS='\t' '{print $0, "0"}' "$ROWS2"; } > "$TMP/rowsall.tsv"
  NF1=$(echo $FIELDS | wc -w | tr -d ' '); NF1=$((NF1+1))
  awk -F'\t' -v OFS='\t' -v cu=$C_url -v cf=$C_final -v cc=$C_canon -v ch=$C_hreflang -v pr=$NF1 '
    function al(x) { return (x in alias) ? alias[x] : x }
    FNR==NR { if ($cf!="") { alias[$cu]=$cf; alias[$cf]=$cf; if ($cc ~ /^https?:/) alias[$cc]=$cf }; next }
    $cf!="" && $ch!="" {
      S=$cf; prim[S]=($pr=="1"); pg[S]=1; n=split($ch, a, " ")
      for (i=1;i<=n;i++) { split(a[i], p, ">"); t=al(p[2]); has[S, t]=1; if (p[1]=="x-default") xd[S]=1
        if (prim[S]) { m++; src[m]=S; lng[m]=p[1]; tgt[m]=t } } }
    END {
      for (P in pg) if (prim[P]) {
        if (!((P, P) in has)) print "WARN", "hreflang kendine referans vermiyor", P, ""
        if (!xd[P]) print "INFO", "hreflang x-default yok (dil seçici/varsayılan sayfa için önerilir)", P, "" }
      for (i=1;i<=m;i++) { if (tgt[i]==src[i]) continue
        if (tgt[i] in pg) { ok++; if (!((tgt[i], src[i]) in has)) print "WARN", "hreflang karşılıksız (hedef sayfa geri bağlantı vermiyor)", src[i], lng[i] " → " tgt[i] }
        else unv++ }
      if (ok) print "INFO", "hreflang karşılıklılığı denetlenen bağlantı", "-", ok " bağlantı"
      if (unv) print "INFO", "hreflang hedefi alınamadığı için karşılıklılığı doğrulanamadı", "-", unv " bağlantı"
    }' "$TMP/rowsall.tsv" "$TMP/rowsall.tsv" >> "$ISS"
fi

# Sitemap URL'leri ile robots.txt ve canonical host'u
if [ "$NLOCS" -gt 0 ]; then
  if [ -s "$TMP/robots.txt" ]; then
    # Googlebot grubu varsa o, yoksa * grubu; en uzun eşleşen kural kazanır, eşitlikte Allow
    tr -d '\r' < "$TMP/robots.txt" | awk -v OFS='\t' '
      function rx(p,   i, c, r, L) { r=""; L=length(p)
        for (i=1;i<=L;i++) { c=substr(p,i,1)
          if (c=="*") r=r ".*"; else if (c=="$" && i==L) r=r "$"
          else if (index(".+?(){}|^[]\\", c)) r=r "\\" c; else r=r c }
        return "^" r }
      FNR==NR {
        line=$0; sub(/#.*/, "", line); gsub(/^[ \t]+|[ \t]+$/, "", line); if (line=="") next
        k=tolower(line); sub(/:.*/, "", k); gsub(/[ \t]/, "", k); v=line; sub(/^[^:]*:/, "", v); gsub(/^[ \t]+|[ \t]+$/, "", v)
        if (k=="user-agent") { if (inr) { ng=0; inr=0 }; g[++ng]=tolower(v) }
        else if (k=="allow" || k=="disallow") { inr=1; if (v=="") next
          for (j=1;j<=ng;j++) { a=g[j]; nr[a]++; rt[a, nr[a]]=k; rp[a, nr[a]]=v } }
        next }
      { if (!init) { t=("googlebot" in nr) ? "googlebot" : "*"; init=1 }
        url=$0; path=url; sub(/^[a-zA-Z]+:\/\/[^\/]+/, "", path); if (path=="") path="/"
        best=-1; dec="allow"
        for (i=1;i<=nr[t];i++) { p=rp[t,i]; if (match(path, rx(p))) { L=length(p)
            if (L>best || (L==best && rt[t,i]=="allow")) { best=L; dec=rt[t,i] } } }
        if (dec=="disallow") print url }' - "$LOCS" > "$TMP/blocked.txt"
    NB=$(grep -c . "$TMP/blocked.txt")
    if [ "$NB" -gt 0 ]; then
      head -5 "$TMP/blocked.txt" | while IFS= read -r b; do printf 'WARN\trobots.txt tarafından engellenen sitemap URL (%s toplam)\t%s\t\n' "$NB" "$b"; done >> "$ISS"
    fi
  fi
  SMH=$(sed -E 's#^[a-zA-Z]+://([^/:?#]+).*#\1#' "$LOCS" | tr 'A-Z' 'a-z' | sort -u | tr '\n' ' ')
  CANH=$(awk -F'\t' -v c=$C_canon '$c ~ /^https?:\/\// {print $c}' "$ROWS" | sed -E 's#^[a-zA-Z]+://([^/:?#]+).*#\1#' | tr 'A-Z' 'a-z' | sort -u | tr '\n' ' ')
  if [ -n "$CANH" ] && [ "$SMH" != "$CANH" ]; then
    printf 'WARN\tcanonical host ile sitemap host tutarsız\t%s\tsitemap: %s/ canonical: %s\n' "$SM_USED" "$SMH" "$CANH" >> "$ISS"
  fi
fi

# ---------------------------------------------------------------- Çıktı
section "Sayfa tablosu"
printf '%-4s %-4s %-5s %-5s %-3s %-6s %-7s %-5s %-6s %s\n' "#" "Kod" "Tit" "Desc" "H1" "Kelime" "Altsız" "İçLnk" "KB" "URL"
awk -F'\t' -v cu=$C_url -v cc=$C_code -v ctl=$C_tlen -v cdl=$C_dlen -v ch1=$C_h1 -v cw=$C_words -v cna=$C_noalt \
    -v cim=$C_imgs -v clk=$C_links -v csz=$C_size -v cn=$C_nred '
  { u=$cu; if (length(u)>70) u=substr(u,1,67) "..."; k=$cc ($cn+0>0 ? "*" : "")
    printf "%-4s %-4s %-5s %-5s %-3s %-6s %-7s %-5s %-6s %s\n", NR, k, $ctl, $cdl, $ch1, $cw, ($cim+0 ? $cna "/" $cim : "-"), $clk, int($csz/1024), u }' "$ROWS"
printf '(* = yönlendirme sonrası kod; Tit/Desc = karakter; Altsız = alt özniteliği olmayan/toplam görsel)\n'

section "Bulgular (gruplu)"
for sev in FAIL WARN INFO; do
  awk -F'\t' -v s="$sev" '$1==s {print $2}' "$ISS" | awk '!seen[$0]++' | while IFS= read -r key; do
    N=$(awk -F'\t' -v s="$sev" -v k="$key" '$1==s && $2==k' "$ISS" | grep -c .)
    EX=$(awk -F'\t' -v s="$sev" -v k="$key" '$1==s && $2==k { d=($4!="" ? " [" $4 "]" : ""); print "       " $3 d }' "$ISS" | head -3)
    printf '%s\t%s\t%s\n' "$sev" "$key ($N)" "$EX" | tr '\n' '\001'; printf '\n'
  done
done > "$TMP/groups.txt"
while IFS= read -r g; do
  [ -n "$g" ] || continue
  g=$(printf '%s' "$g" | tr '\001' '\n')
  sev=${g%%	*}; rest=${g#*	}; key=${rest%%	*}; ex=${rest#*	}
  msg="$key
$ex"
  case "$sev" in FAIL) fail "$msg" ;; WARN) warn "$msg" ;; INFO) info "$msg" ;; esac
done < "$TMP/groups.txt"
NOK=$(awk -F'\t' '$1=="FAIL" || $1=="WARN" {print $3}' "$ISS" | sort -u | grep -c .)
[ "$NOK" -eq 0 ] && pass "Taranan sayfalarda FAIL/WARN düzeyinde bulgu yok"
NCLEAN=$((NJOB - NOK))
[ "$NOK" -gt 0 ] && [ $NCLEAN -gt 0 ] && pass "$NCLEAN / $NJOB sayfada FAIL/WARN yok"

section "En kötü 10 sayfa"
awk -F'\t' '$1=="FAIL" {s[$3]+=10; f[$3]++} $1=="WARN" {s[$3]+=1; w[$3]++} END {for (u in s) printf "%d\t%d\t%d\t%s\n", s[u], f[u], w[u], u}' "$ISS" \
  | sort -t'	' -k1,1nr | head -10 | awk -F'\t' '{printf "  %2d FAIL · %2d WARN  %s\n", $2, $3, $4}'
[ "$NOK" -eq 0 ] && echo "  (yok)"

T1=$(date +%s)
printf '\nTarama süresi: %s sn · %s sayfa · sitemap URL: %s\n' "$((T1 - T0))" "$NJOB" "$NLOCS"
summary
