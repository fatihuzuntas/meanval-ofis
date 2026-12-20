# kontrol.sh ek bölümleri — TLS, HTTP protokolü, hız/yönlendirme, çerezler, e-posta DNS.
# kontrol.sh tarafından `.` ile yüklenir; şu değişkenleri kullanır:
#   HOST SITE_HOST FINAL ORIGIN LASTH HDRS BODY TMP UA TO
# Eşiklerin kaynağı: referans/kapsam.md.

alt_host() { case "$1" in www.*) printf '%s' "${1#www.}" ;; *) printf 'www.%s' "$1" ;; esac; }

# Kayıtlı alan adına yakın taban (www atılır). E-posta DNS için kullanılır.
MAIL_DOM=${SITE_HOST#www.}

# to_epoch "Feb 22 23:53:08 2027 GMT" -> saniye (GNU date, BSD date veya python3)
to_epoch() {
  date -u -d "$1" +%s 2>/dev/null || date -j -u -f '%b %d %T %Y %Z' "$1" +%s 2>/dev/null || {
    command -v python3 >/dev/null 2>&1 && python3 -I -c 'import sys,calendar,time;print(calendar.timegm(time.strptime(" ".join(sys.argv[1].split()),"%b %d %H:%M:%S %Y %Z")))' "$1" 2>/dev/null; }
}

# cert_eval PEM_DOSYASI ETİKET — kalan gün. Eşikler sertifika ömrüne göre ölçeklenir:
# FAIL < min(14, ömür/6) gün, WARN < min(30, ömür/3) gün. 90 günlük sertifikada 14/30 gün
# (Let's Encrypt 90 günlüğü 60. günde yeniler); 45 ve 6 günlük sertifikalarda yanlış alarm vermez.
cert_eval() {
  _end=$(openssl x509 -noout -enddate -in "$1" 2>/dev/null | sed 's/^notAfter=//')
  _beg=$(openssl x509 -noout -startdate -in "$1" 2>/dev/null | sed 's/^notBefore=//')
  [ -n "$_end" ] || { info "$2: bitiş tarihi okunamadı"; return; }
  _es=$(to_epoch "$_end"); _bs=$(to_epoch "$_beg")
  if [ -z "$_es" ]; then
    if ! openssl x509 -noout -checkend 0 -in "$1" >/dev/null 2>&1; then fail "$2: süresi dolmuş ($_end)"
    elif ! openssl x509 -noout -checkend 1209600 -in "$1" >/dev/null 2>&1; then fail "$2: 14 günden kısa sürede bitiyor ($_end)"
    elif ! openssl x509 -noout -checkend 2592000 -in "$1" >/dev/null 2>&1; then warn "$2: 30 günden kısa sürede bitiyor ($_end)"
    else pass "$2: en az 30 gün daha geçerli ($_end)"; fi
    return
  fi
  _days=$(( (_es - $(date -u +%s)) / 86400 ))
  _life=90; [ -n "$_bs" ] && _life=$(( (_es - _bs) / 86400 ))
  _ft=$(( _life / 6 )); [ $_ft -gt 14 ] && _ft=14
  _wt=$(( _life / 3 )); [ $_wt -gt 30 ] && _wt=30
  if [ "$_days" -lt 0 ]; then fail "$2: süresi dolmuş ($_end)"
  elif [ "$_days" -lt "$_ft" ]; then fail "$2: bitmesine $_days gün var ($_end; ömür $_life gün) — otomatik yenileme çalışmıyor olabilir"
  elif [ "$_days" -lt "$_wt" ]; then warn "$2: bitmesine $_days gün var ($_end; ömür $_life gün); otomatik yenilemeyi doğrula"
  else pass "$2: $_days gün daha geçerli ($_end; ömür $_life gün)"; fi
}

# ---------------------------------------------------------------- TLS
section "TLS sertifikası"
case "$FINAL" in
  https://*)
    pass "Sertifika zinciri ve alan adı curl tarafından doğrulandı (sistem güven deposu)"
    if command -v openssl >/dev/null 2>&1; then
      SCO="$TMP/sclient.txt"; LEAF="$TMP/leaf.pem"
      with_timeout 15 openssl s_client -connect "$SITE_HOST:443" -servername "$SITE_HOST" -showcerts \
        </dev/null >"$SCO" 2>&1
      awk '/-----BEGIN CERTIFICATE-----/{f=1} f{print} /-----END CERTIFICATE-----/{exit}' "$SCO" > "$LEAF"
      if [ -s "$LEAF" ]; then
        cert_eval "$LEAF" "Sertifika"
        # Alan adı uyumu (SAN)
        SANS=$(openssl x509 -noout -text -in "$LEAF" 2>/dev/null | grep -oE 'DNS:[^,[:space:]]+' | sed 's/^DNS://' | tr 'A-Z' 'a-z')
        HM=0
        while IFS= read -r n; do
          case "$n" in
            "$SITE_HOST") HM=1 ;;
            \*.*) [ "${SITE_HOST#*.}" = "${n#\*.}" ] && HM=1 ;;
          esac
        done <<EOF
$SANS
EOF
        if [ -z "$SANS" ]; then info "Sertifikanın SAN listesi okunamadı"
        elif [ $HM -eq 1 ]; then pass "Sertifika $SITE_HOST adını kapsıyor"
        else fail "Sertifika $SITE_HOST adını kapsamıyor (SAN: $(printf '%s' "$SANS" | tr '\n' ' ' | cut -c1-120))"; fi
        # Zincir bütünlüğü: openssl AIA ile eksik ara sertifikayı indirmez (bazı istemciler gibi)
        NCERT=$(grep -c 'BEGIN CERTIFICATE' "$SCO")
        VRC=$(grep -oE 'Verify return code: [0-9]+' "$SCO" | tail -1 | grep -oE '[0-9]+$')
        case "$VRC" in
          0) pass "Sertifika zinciri openssl ile de doğrulandı ($NCERT sertifika gönderiliyor)" ;;
          2|21) warn "Sunucu ara sertifikayı göndermiyor olabilir (openssl kodu $VRC, $NCERT sertifika); bazı istemciler/botlar bağlanamaz" ;;
          20) info "openssl zinciri yerel güven deposuyla doğrulayamadı (kod 20; çoğunlukla yerel CA deposu eksik — curl doğruladı)" ;;
          '') info "openssl doğrulama kodu okunamadı" ;;
          *) warn "openssl zincir doğrulama kodu $VRC ($NCERT sertifika)" ;;
        esac
      else
        info "TLS ayrıntısı ölçülemedi: openssl s_client sertifika alamadı"
      fi
    else
      info "TLS bitiş tarihi ölçülemedi: openssl bulunamadı"
    fi ;;
  *) info "Son adres HTTPS değil; TLS kontrolü atlandı" ;;
esac

# www/kök varyantının sertifikası (DNS kaydı varsa): ziyaretçi o adresi yazarsa ilk o sertifikayı görür
ALT_T=$(alt_host "$SITE_HOST")
curl -sS -o /dev/null -A "$UA" --max-time 10 "https://$ALT_T/" >/dev/null 2>&1; ARC=$?
case "$ARC" in
  0)
    if command -v openssl >/dev/null 2>&1; then
      with_timeout 15 openssl s_client -connect "$ALT_T:443" -servername "$ALT_T" </dev/null >"$TMP/alt.txt" 2>&1
      if openssl x509 -noout -in "$TMP/alt.txt" >/dev/null 2>&1; then cert_eval "$TMP/alt.txt" "$ALT_T sertifikası"; fi
    fi ;;
  35|51|60) warn "https://$ALT_T/ sertifika hatası ($(curl_err $ARC)); bu adresi yazan ziyaretçi tarayıcı uyarısı görür" ;;
esac

# ---------------------------------------------------------------- HTTP protokolü
section "HTTP protokolü, sıkıştırma ve önbellek"
if curl -V 2>/dev/null | grep -qi 'HTTP2'; then
  HV=$(curl -sS -o /dev/null --http2 -A "$UA" --max-time "$TO" -w '%{http_version}' "$FINAL" 2>/dev/null)
  case "$HV" in
    2|3) pass "HTTP/$HV destekleniyor" ;;
    '') info "HTTP sürümü ölçülemedi" ;;
    *) warn "Sunucu HTTP/$HV ile yanıt veriyor; HTTP/2 yok (çoklu istekte gecikme)" ;;
  esac
else info "HTTP/2 ölçülemedi: bu curl HTTP/2 desteklemiyor"; fi
ALTSVC=$(hdr "$LASTH" alt-svc)
if printf '%s' "$ALTSVC" | grep -q 'h3'; then pass "HTTP/3 duyuruluyor (Alt-Svc: $(printf '%s' "$ALTSVC" | cut -c1-60))"
else info "HTTP/3 duyurusu (Alt-Svc h3) yok — isteğe bağlı"; fi

ENC=$(curl -sS -o /dev/null -D - -A "$UA" --max-time "$TO" -H 'Accept-Encoding: br, gzip' "$FINAL" 2>/dev/null \
      | tr -d '\r' | grep -i '^content-encoding:' | tail -1 | sed -E 's/^[^:]*:[[:space:]]*//')
HSIZE=$(wc -c < "$BODY" | tr -d ' ')
case "$ENC" in
  *br*|*gzip*|*zstd*|*deflate*) pass "HTML sıkıştırılıyor (Content-Encoding: $ENC)" ;;
  *) if [ "$HSIZE" -gt 1400 ]; then warn "HTML sıkıştırılmadan gönderiliyor ($HSIZE bayt; br/gzip önerilir)"
     else info "HTML sıkıştırılmıyor ama küçük ($HSIZE bayt)"; fi ;;
esac

# Bir statik varlık: ilk script src veya stylesheet href
ASSET=$(tr '\r\n\t' '   ' < "$BODY" | grep -oiE '<script[^>]*[[:space:]]src=[^>]*>' | head -1)
[ -n "$ASSET" ] && ASSET=$(attr "$ASSET" src)
if [ -z "$ASSET" ]; then
  ASSET=$(tr '\r\n\t' '   ' < "$BODY" | grep -oiE '<link[^>]*>' | grep -iE "rel=[\"']?stylesheet" | head -1)
  [ -n "$ASSET" ] && ASSET=$(attr "$ASSET" href)
fi
if [ -n "$ASSET" ]; then
  case "$ASSET" in //*) ASSET="https:$ASSET" ;; http://*|https://*) ;; *) ASSET=$(absolutize "$ASSET") ;; esac
  CC=$(curl -sS -L --max-redirs 3 -o /dev/null -D - -A "$UA" --max-time "$TO" "$ASSET" 2>/dev/null \
       | tr -d '\r' | grep -i '^cache-control:' | tail -1 | sed -E 's/^[^:]*:[[:space:]]*//')
  MAXAGE=$(printf '%s' "$CC" | grep -oiE '(s-)?max-age=[0-9]+' | grep -oE '[0-9]+' | sort -n | tail -1)
  SA=$(printf '%s' "$ASSET" | cut -c1-80)
  if printf '%s' "$CC" | grep -qiE 'no-store|no-cache'; then warn "Statik varlık önbelleğe alınmıyor ($CC): $SA"
  elif [ -z "$CC" ]; then warn "Statik varlıkta Cache-Control yok: $SA"
  elif [ -z "$MAXAGE" ] || [ "$MAXAGE" -lt 604800 ]; then info "Statik varlık önbellek süresi kısa ($CC): $SA — sürümlenmiş dosyalarda uzun süre (yaygın öneri: 1 yıl, immutable)"
  else pass "Statik varlık önbelleği: $CC"; fi
else info "İlk HTML'de statik script/stylesheet bulunamadı; önbellek kontrolü atlandı"; fi

# ---------------------------------------------------------------- Hız ve yönlendirme
section "Hız ve yönlendirme zinciri"
TT=$(curl -sS -o /dev/null -A "$UA" --max-time "$TO" -w '%{time_starttransfer}' "$FINAL" 2>/dev/null)
TTMS=$(printf '%s' "$TT" | awk '{printf "%d", $1*1000}')
if [ -z "$TT" ] || [ "$TTMS" -eq 0 ]; then info "TTFB ölçülemedi"
elif [ "$TTMS" -le 800 ]; then pass "TTFB ${TTMS} ms (iyi ≤ 800 ms; tek ölçüm, bu konumdan)"
elif [ "$TTMS" -le 1800 ]; then info "TTFB ${TTMS} ms (iyileştirme gerekli: 800–1800 ms; tek ölçüm, bu konumdan)"
else warn "TTFB ${TTMS} ms (kötü > 1800 ms; tek ölçüm — sunucu/önbellek/CDN'e bak)"; fi

# chain BASLANGIC -> "adim|zincir"
chain() {
  : > "$TMP/chain.h"
  curl -sS -L --max-redirs 10 -o /dev/null -D "$TMP/chain.h" -A "$UA" --max-time "$TO" "$1" >/dev/null 2>&1
  _n=$(tr -d '\r' < "$TMP/chain.h" 2>/dev/null | grep -ciE '^location:')
  _c=$(tr -d '\r' < "$TMP/chain.h" 2>/dev/null | grep -iE '^location:' | sed -E 's/^[^:]*:[[:space:]]*//' | tr '\n' ' ')
  printf '%s|%s' "$_n" "$_c"
}
ALT_H=$(alt_host "$SITE_HOST")
WORST=0
for start in "http://$SITE_HOST/" "http://$ALT_H/" "https://$ALT_H/"; do
  [ "$start" = "$FINAL" ] && continue
  R=$(chain "$start"); N=${R%%|*}; C=${R#*|}
  [ -n "$N" ] || continue
  if [ "$N" -gt 1 ]; then WORST=1; warn "$start → $N adımlı yönlendirme zinciri: $C (tek adımda son adrese gitmeli)"; fi
done
[ $WORST -eq 0 ] && pass "Yönlendirme zincirleri en fazla tek adım (http/https, www/kök varyantları)"

# ---------------------------------------------------------------- Çerezler
section "Çerezler (Set-Cookie)"
tr -d '\r' < "$HDRS" | grep -i '^set-cookie:' | sed -E 's/^[^:]*:[[:space:]]*//' > "$TMP/cookies.txt"
NCK=$(grep -c . "$TMP/cookies.txt" 2>/dev/null); NCK=${NCK:-0}
if [ "$NCK" -eq 0 ]; then pass "İlk yanıtta Set-Cookie yok (rızasız çerez riski düşük; JS ile konan çerezler hariç)"
else
  NOSEC=""; NOHTTP=""; NOSAME=""; BADNONE=""; NAMES=""
  while IFS= read -r ck; do
    nm=${ck%%=*}; lc=$(printf '%s' "$ck" | tr 'A-Z' 'a-z')
    NAMES="$NAMES $nm"
    printf '%s' "$lc" | grep -qE ';[[:space:]]*secure([;[:space:]]|$)' || NOSEC="$NOSEC $nm"
    printf '%s' "$lc" | grep -qE ';[[:space:]]*samesite=' || NOSAME="$NOSAME $nm"
    if printf '%s' "$lc" | grep -qE ';[[:space:]]*samesite=none' && ! printf '%s' "$lc" | grep -qE ';[[:space:]]*secure([;[:space:]]|$)'; then BADNONE="$BADNONE $nm"; fi
    if ! printf '%s' "$lc" | grep -qE ';[[:space:]]*httponly'; then
      printf '%s' "$nm" | grep -qiE 'sess|sid$|^sid|token|auth|laravel|csrf|xsrf' && NOHTTP="$NOHTTP $nm"
    fi
  done < "$TMP/cookies.txt"
  info "$NCK çerez ilk yanıtta yazılıyor:$NAMES — rızadan önce konuyorsa zorunlu çerez olduklarını doğrula"
  if [ -n "$BADNONE" ]; then warn "SameSite=None ama Secure yok (tarayıcılar reddeder):$BADNONE"; fi
  case "$FINAL" in https://*) [ -n "$NOSEC" ] && warn "HTTPS sitede Secure bayrağı olmayan çerez:$NOSEC" ;; esac
  [ -n "$NOHTTP" ] && warn "Oturum/kimlik çerezine benzeyen ama HttpOnly olmayan çerez:$NOHTTP"
  [ -n "$NOSAME" ] && info "SameSite belirtilmemiş (tarayıcı varsayılanı Lax):$NOSAME"
  [ -z "$NOSEC$NOHTTP$BADNONE" ] && pass "Çerez bayrakları (Secure, HttpOnly, SameSite) sorunsuz"
fi

# ---------------------------------------------------------------- E-posta DNS
section "E-posta DNS (MX, SPF, DMARC)"
HASFORM=0; grep -qi '<form' "$BODY" && HASFORM=1
if command -v dig >/dev/null 2>&1; then
  dq() { dig +short +time=3 +tries=1 -t "$1" "$2" 2>/dev/null | grep -v '^;'; }
  D=$MAIL_DOM
  MX=$(dq MX "$D"); SPF=$(dq TXT "$D" | tr -d '"' | grep -i '^v=spf1'); DM=$(dq TXT "_dmarc.$D" | tr -d '"' | grep -i '^v=dmarc1')
  if [ -z "$MX$SPF$DM" ]; then
    P=${D#*.}
    case "$P" in *.*) case "${P%%.*}" in com|net|org|gov|edu|co|ac|gen|bel|k12|biz|info|av|dr|pol|tsk|web|tv|name) ;;
      *) D=$P; MX=$(dq MX "$D"); SPF=$(dq TXT "$D" | tr -d '"' | grep -i '^v=spf1'); DM=$(dq TXT "_dmarc.$D" | tr -d '"' | grep -i '^v=dmarc1')
         info "$MAIL_DOM için e-posta kaydı yok; üst alan adı $D denetlendi" ;; esac ;; esac
  fi
  lvl() { if [ $HASFORM -eq 1 ]; then warn "$@"; else info "$@"; fi; }
  if [ "$(printf '%s' "$MX" | head -1)" = "0 ." ]; then info "$D null MX (RFC 7505): alan adı bilerek e-posta kabul etmiyor"
  elif [ -n "$MX" ]; then pass "MX: $(printf '%s' "$MX" | head -2 | tr '\n' ' ')"
  else lvl "$D için MX kaydı yok (alan adına e-posta gelmez)"; fi
  NSPF=$(printf '%s' "$SPF" | grep -c . )
  if [ "$NSPF" -gt 1 ]; then warn "$D için $NSPF SPF kaydı var — RFC 7208'e göre tek olmalı (permerror)"
  elif [ "$NSPF" -eq 1 ]; then pass "SPF: $(printf '%s' "$SPF" | cut -c1-100)"
  else lvl "$D için SPF kaydı yok (formdan/siteden giden e-postalar spam'e düşebilir)"; fi
  if [ -n "$DM" ]; then
    if printf '%s' "$DM" | grep -qiE 'p=none'; then info "DMARC izleme modunda (p=none): $(printf '%s' "$DM" | cut -c1-80)"
    else pass "DMARC: $(printf '%s' "$DM" | cut -c1-80)"; fi
  else lvl "_dmarc.$D için DMARC kaydı yok"; fi
  [ $HASFORM -eq 1 ] && info "Sayfada form var: form bildirimleri bu alan adından gönderiliyorsa SPF/DKIM/DMARC gerekli (DKIM seçici adı bilinmeden ölçülemez)"
else
  info "E-posta DNS ölçülemedi: dig bulunamadı"
fi
