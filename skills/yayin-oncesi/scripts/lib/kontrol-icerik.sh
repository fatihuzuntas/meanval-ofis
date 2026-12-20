# kontrol.sh ek bölümleri — arama motoru doğrulama/analitik, simge ve paylaşım görseli,
# URL biçimi, GEO (JS bağımlılığı, bot erişimi, alıntılanabilirlik), yerel işletme.
# kontrol.sh tarafından `.` ile yüklenir; şu değişkenleri kullanır:
#   FLAT METAS LINKS ANCH IL BODY LASTH FINAL ORIGIN SITE_HOST TMP UA TO
# Eşiklerin kaynağı: referans/kapsam.md.

MAIL_DOM=${MAIL_DOM:-${SITE_HOST#www.}}

# ---------------------------------------------------------------- Arama motoru ve analitik
section "Arama motoru doğrulama ve analitik"
GSV=$(attr "$(meta_by google-site-verification)" content)
GDNS=""
if command -v dig >/dev/null 2>&1; then
  GDNS=$(dig +short +time=3 +tries=1 -t TXT "$MAIL_DOM" 2>/dev/null | grep -i 'google-site-verification' | head -1)
fi
if [ -n "$GSV" ]; then pass "Search Console doğrulama meta etiketi var"
elif [ -n "$GDNS" ]; then pass "Search Console doğrulama DNS TXT kaydı var ($MAIL_DOM)"
else info "Search Console doğrulama izi yok (meta/DNS TXT). HTML dosyası, GA veya GTM ile doğrulanmış olabilir — Search Console'da mülkü kontrol et"; fi

BING=$(attr "$(meta_by msvalidate.01)" content)
if [ -n "$BING" ]; then pass "Bing Webmaster doğrulama meta etiketi (msvalidate.01) var"
else
  BC=$(curl -sS -A "$UA" --max-time "$TO" -o "$TMP/bing.xml" -w '%{http_code}' "$ORIGIN/BingSiteAuth.xml" 2>/dev/null)
  if [ "$BC" = "200" ] && grep -qi '<user>' "$TMP/bing.xml" 2>/dev/null; then pass "Bing doğrulama dosyası /BingSiteAuth.xml var"
  else info "Bing Webmaster doğrulama izi yok (msvalidate.01 / BingSiteAuth.xml). DNS ile veya Search Console'dan içe aktarılarak doğrulanmış olabilir"; fi
fi

GA=$(grep -oE "G-[A-Z0-9]{6,12}" "$FLAT" | grep -vE 'G-X{5,}|G-0{6,}' | sort -u | head -3 | tr '\n' ' ')
GTM=$(grep -oE "GTM-[A-Z0-9]{4,10}" "$FLAT" | grep -vE 'GTM-X{3,}|GTM-0{4,}' | sort -u | head -3 | tr '\n' ' ')
ADS=0; grep -qE "AW-[0-9]{6,}|googleadservices\.com" "$FLAT" && ADS=1
if [ -n "$GA$GTM" ]; then
  info "Google etiketi: ${GA:+GA4 $GA}${GTM:+GTM $GTM}"
  if grep -qE "['\"]consent['\"][[:space:]]*,[[:space:]]*['\"]default['\"]" "$FLAT"; then
    if grep -qE 'ad_user_data' "$FLAT" && grep -qE 'ad_personalization' "$FLAT"; then pass "Consent Mode v2 varsayılanı ilk HTML'de (ad_user_data, ad_personalization)"
    elif [ $ADS -eq 1 ]; then warn "Consent Mode varsayılanı var ama v2 parametreleri (ad_user_data, ad_personalization) yok; Google Ads ölçümü AEA kullanıcılarında kısıtlanır"
    else info "Consent Mode varsayılanı var, v2 parametreleri görülmedi (Google Ads kullanılmıyorsa etkisi sınırlı)"; fi
  else
    info "İlk HTML'de Consent Mode varsayılanı ('consent','default') görülmedi — rıza aracı GTM içinden ayarlıyor olabilir; tarayıcıda doğrula"
  fi
else info "GA4/GTM etiketi ilk HTML'de yok (başka analitik veya JS ile sonradan yükleme olabilir)"; fi

# ---------------------------------------------------------------- Simge ve paylaşım görseli
section "Simge, manifest ve paylaşım görseli dosyaları"
code_of() { curl -sS -L --max-redirs 5 -A "$UA" --max-time "$TO" -o "${2:-/dev/null}" -w '%{http_code}|%{content_type}' "$1" 2>/dev/null; }
NICON=0
for rel in icon apple-touch-icon manifest; do
  case "$rel" in
    icon) T=$(printf '%s\n' "$LINKS" | grep -iE "rel=[\"']?(shortcut )?icon[\"' ]" | head -1) ;;
    *) T=$(printf '%s\n' "$LINKS" | grep -iE "rel=[\"']?$rel[\"' ]" | head -1) ;;
  esac
  H=$(attr "$T" href)
  case "$H" in ''|data:*) continue ;; esac
  NICON=$((NICON+1))
  case "$H" in //*) U="https:$H" ;; http://*|https://*) U=$H ;; *) U=$(absolutize "$H") ;; esac
  R=$(code_of "$U"); C=${R%%|*}
  if [ "$C" = "200" ]; then pass "$rel dosyası 200: $(printf '%s' "$U" | cut -c1-90)"
  else warn "$rel bağlantısı $C dönüyor: $U"; fi
done

[ $NICON -eq 0 ] && info "HTML'de dosyaya işaret eden icon / apple-touch-icon / manifest bağlantısı yok"
OGI=$(attr "$(meta_by og:image)" content | sed 's/&amp;/\&/g')
if [ -n "$OGI" ]; then
  case "$OGI" in //*) OGU="https:$OGI" ;; http://*|https://*) OGU=$OGI ;; *) OGU=$(absolutize "$OGI") ;; esac
  R=$(curl -sS -L --max-redirs 5 -A "$UA" --max-time "$TO" --max-filesize 15000000 -o "$TMP/og.img" \
       -w '%{http_code}|%{content_type}|%{size_download}' "$OGU" 2>/dev/null)
  C=${R%%|*}; R1=${R#*|}; OCT=${R1%%|*}; OSZ=${R1#*|}
  if [ "$C" != "200" ]; then warn "og:image $C dönüyor (paylaşım önizlemesi görselsiz çıkar): $OGU"
  else
    case "$OCT" in image/*) ;; *) warn "og:image görsel değil gibi (Content-Type: ${OCT:-yok}): $OGU" ;; esac
    if command -v python3 >/dev/null 2>&1; then
      DIM=$(python3 -I - "$TMP/og.img" <<'PY' 2>/dev/null
import sys, struct
d = open(sys.argv[1], "rb").read(600000)
w = h = None
if d[:8] == b"\x89PNG\r\n\x1a\n":
    w, h = struct.unpack(">II", d[16:24])
elif d[:6] in (b"GIF87a", b"GIF89a"):
    w, h = struct.unpack("<HH", d[6:10])
elif d[:4] == b"RIFF" and d[8:12] == b"WEBP":
    k = d[12:16]
    if k == b"VP8 ":
        w, h = struct.unpack("<HH", d[26:30]); w &= 0x3fff; h &= 0x3fff
    elif k == b"VP8L":
        b = d[21:25]; w = 1 + (((b[1] & 0x3f) << 8) | b[0]); h = 1 + (((b[3] & 0xf) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6))
    elif k == b"VP8X":
        w = 1 + int.from_bytes(d[24:27], "little"); h = 1 + int.from_bytes(d[27:30], "little")
elif d[:2] == b"\xff\xd8":
    i = 2
    while i < len(d) - 9:
        if d[i] != 0xff:
            i += 1; continue
        m = d[i + 1]
        if m in (0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf):
            h, w = struct.unpack(">HH", d[i + 5:i + 9]); break
        if m in (0xd8, 0x01) or 0xd0 <= m <= 0xd7:
            i += 2; continue
        i += 2 + struct.unpack(">H", d[i + 2:i + 4])[0]
print("%sx%s" % (w, h) if w and h else "")
PY
)
      if [ -z "$DIM" ]; then info "og:image 200 ($OSZ bayt, $OCT); boyut okunamadı (PNG/JPEG/WebP/GIF dışı biçim?)"
      else
        W=${DIM%x*}; Hh=${DIM#*x}
        if [ "$W" -lt 200 ] || [ "$Hh" -lt 200 ]; then warn "og:image çok küçük (${DIM}); çoğu platform küçük kart gösterir ya da görseli atlar"
        elif [ "$W" -eq 1200 ] && [ "$Hh" -eq 630 ]; then pass "og:image 1200×630, $OSZ bayt"
        else info "og:image ${DIM}, $OSZ bayt — yaygın öneri 1200×630 (1.91:1); kırpılma olabilir"; fi
      fi
    else info "og:image 200 ($OSZ bayt); boyut ölçülemedi: python3 bulunamadı"; fi
    [ "${OSZ%.*}" -gt 5000000 ] 2>/dev/null && warn "og:image 5 MB'tan büyük ($OSZ bayt); bazı platformlar yüklemez"
  fi
fi

# ---------------------------------------------------------------- URL biçimi
section "Sondaki eğik çizgi tutarlılığı"
TS_DONE=0
head -20 "$IL" 2>/dev/null > "$TMP/ts_cand.txt"
while IFS= read -r u; do
  p=${u#*://*/}; [ "$p" = "$u" ] && continue
  case "$p" in ''|*\?*|*.*) continue ;; esac
  case "$u" in */) v=${u%/} ;; *) v="$u/" ;; esac
  R=$(probe "$u"); OC=${R%%|*}
  [ "$OC" = "200" ] || continue
  R=$(curl -sS -A "$UA" --max-time "$TO" -o "$TMP/ts.html" -w '%{http_code}|%{redirect_url}' "$v" 2>/dev/null)
  VC=${R%%|*}; VT=${R#*|}
  case "$VC" in
    301|308) [ "$VT" = "$u" ] && pass "Eğik çizgi varyantı kalıcı yönleniyor: $v → $u" || info "Eğik çizgi varyantı $VC → $VT" ;;
    302|303|307) warn "Eğik çizgi varyantı geçici yönleniyor ($VC): $v → $VT; 301/308 olmalı" ;;
    404|410) pass "Eğik çizgi varyantı $VC dönüyor (tek URL biçimi): $v" ;;
    200)
      VCAN=$(grep -oiE '<link[[:space:]][^>]*>' "$TMP/ts.html" | grep -iE "rel=[\"']?canonical[\"' ]" | head -1)
      VCAN=$(attr "$VCAN" href)
      if [ "$VCAN" = "$u" ]; then info "Hem $u hem $v 200 dönüyor; canonical doğru sürümü gösteriyor (301 daha temiz)"
      else warn "Hem $u hem $v 200 dönüyor ve canonical birleştirmiyor (yinelenen URL)"; fi ;;
    *) info "Eğik çizgi varyantı $VC dönüyor: $v" ;;
  esac
  TS_DONE=1; break
done < "$TMP/ts_cand.txt"
[ $TS_DONE -eq 0 ] && info "Sondaki eğik çizgi denetlenemedi (uygun iç bağlantı bulunamadı)"

# ---------------------------------------------------------------- GEO: JS bağımlılığı
section "GEO: ham HTML'de içerik (JS bağımlılığı)"
NWORD=$(word_count "$FLAT")
SPA=0
grep -qiE "<div[^>]*id=[\"'](root|app|__next|__nuxt|___gatsby|svelte)[\"'][^>]*>[[:space:]]*(<!--[^>]*-->)?[[:space:]]*</div>" "$FLAT" && SPA=1
if [ $SPA -eq 1 ] && [ "$NWORD" -lt 100 ]; then
  warn "Ham HTML'de yalnız $NWORD kelime ve boş bir uygulama kökü var: içerik JS ile çiziliyor. AI tarayıcılarının çoğu JS çalıştırmaz, içeriği göremez — SSR/SSG/ön-render kullanın"
elif [ "$NWORD" -lt 50 ]; then
  warn "Ham HTML'de yalnız $NWORD görünür kelime var; içerik JS ile geliyorsa AI tarayıcıları göremez — tarayıcıda ve 'kaynağı görüntüle'de karşılaştır"
else pass "Ham HTML'de $NWORD görünür kelime var (içerik JS'siz okunabiliyor)"; fi

# ---------------------------------------------------------------- GEO: bot erişimi
section "GEO: arama ve AI botlarının erişimi"
# UA dizgeleri satıcı belgelerinden (bkz. referans/kapsam.md "Bot UA kaynakları").
BOT_UAS='Tarayıcı|Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36
Googlebot|Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)
bingbot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/131.0.0.0 Safari/537.36
GPTBot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.4; +https://openai.com/gptbot
OAI-SearchBot|Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36; compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot
ClaudeBot|Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)
PerplexityBot|Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)'
CHAL='cf-chl|challenge-platform|Just a moment|Attention Required|cf_chl_opt|_Incapsula_|px-captcha|datadome|captcha-delivery|Access denied|Request unsuccessful|sgcaptcha|ddos-guard'
BASE_C=""; BASE_S=0; BAD_BOTS=""; ROWS=""
printf '%s\n' "$BOT_UAS" | while IFS='|' read -r name ua; do
  : > "$TMP/bot.html"
  R=$(curl -sS -L --max-redirs 5 --compressed -A "$ua" --max-time "$TO" -o "$TMP/bot.html" -w '%{http_code}|%{size_download}' "$FINAL" 2>/dev/null)
  ch=0; grep -qiE "$CHAL" "$TMP/bot.html" 2>/dev/null && ch=1
  printf '%s|%s|%s\n' "$name" "${R:-000|0}" "$ch"
  sleep 0.3
done > "$TMP/bots.txt"
IFS='|' read -r _ BASE_C BASE_S BASE_CH < "$TMP/bots.txt"
while IFS='|' read -r name c s ch; do
  ROWS="$ROWS $name=$c/${s%.*}B"
  [ "$name" = "Tarayıcı" ] && continue
  why=""
  if [ "$c" != "$BASE_C" ]; then why="durum $c (tarayıcı $BASE_C)"
  elif [ "$ch" = "1" ] && [ "$BASE_CH" != "1" ]; then why="doğrulama/challenge sayfası"
  elif [ "${BASE_S%.*}" -gt 2000 ] && [ $(( ${s%.*} * 2 )) -lt "${BASE_S%.*}" ]; then why="gövde çok küçük (${s%.*} / ${BASE_S%.*} bayt)"; fi
  [ -n "$why" ] && BAD_BOTS="$BAD_BOTS
       $name: $why"
done < "$TMP/bots.txt"
info "UA'ya göre yanıt (kod/boyut):$ROWS"
if [ "$BASE_C" != "200" ]; then info "Normal tarayıcı UA'sı da $BASE_C aldı; bot karşılaştırması anlamlı değil"
elif [ -n "$BAD_BOTS" ]; then
  warn "Bazı botlar farklı yanıt alıyor (WAF/bot koruması?):$BAD_BOTS
       Not: istekler gerçek bot IP'lerinden gelmediği için WAF sahte Googlebot/bingbot'u haklı olarak engelliyor olabilir; Search Console URL denetimi ve WAF kayıtlarıyla doğrula. AI botları engelleniyorsa bu bilinçli bir karar mı?"
else pass "Googlebot, bingbot ve AI botları normal tarayıcıyla aynı yanıtı alıyor"; fi

# ---------------------------------------------------------------- GEO: alıntılanabilirlik
section "GEO: alıntılanabilirlik sinyalleri"
HQ=$(grep -oiE '<h[2-4][^>]*>[^<]{3,160}</h[2-4]>' "$FLAT" | sed -E 's/<[^>]*>//g' | grep -ciE '\?$|\?[[:space:]]*$|(^| )(nedir|nasıl|neden|niçin|hangi|kimler|ne zaman|what|how|why|which|when)( |$)')
FAQ=0; grep -qiE '"FAQPage"|Sıkça Sorulan|SIKÇA SORULAN|>SSS<|>FAQ' "$FLAT" && FAQ=1
info "Soru biçimli ara başlık: ${HQ:-0}; SSS bölümü/şeması: $([ $FAQ -eq 1 ] && echo var || echo yok)"
AUTH=0; grep -qiE "\"author\"[[:space:]]*:|name=[\"']author[\"']|rel=[\"']author[\"']|itemprop=[\"']author" "$FLAT" && AUTH=1
DMOD=$(grep -oE '"dateModified"[[:space:]]*:[[:space:]]*"[^"]+"' "$FLAT" | head -1 | sed -E 's/.*"([^"]+)"$/\1/')
[ -n "$DMOD" ] || DMOD=$(attr "$(meta_by 'article:modified_time')" content)
DPUB=$(grep -oE '"datePublished"[[:space:]]*:[[:space:]]*"[^"]+"' "$FLAT" | head -1 | sed -E 's/.*"([^"]+)"$/\1/')
info "Yazar bilgisi: $([ $AUTH -eq 1 ] && echo var || echo yok); dateModified: ${DMOD:-yok}; datePublished: ${DPUB:-yok}"
SAMEAS=$(grep -oE '"sameAs"[[:space:]]*:[[:space:]]*(\[[^]]*\]|"[^"]*")' "$FLAT" | grep -oE 'https?://[^"]+' | sed -E 's#^https?://([^/]+).*#\1#' | sort -u | head -6 | tr '\n' ' ')
ORGP=0; grep -qE '"@type"[[:space:]]*:[[:space:]]*\[?[^]]*"(Organization|Person|LocalBusiness|Corporation|NewsMediaOrganization|EducationalOrganization)"' "$FLAT" && ORGP=1
if [ -n "$SAMEAS" ]; then info "sameAs bağlantıları: $SAMEAS"
elif [ $ORGP -eq 1 ]; then info "Organization/Person şeması var ama sameAs yok (resmî profilleri ekleyin: varlık eşleştirmesi)"
else info "Organization/Person şeması ve sameAs yok (kim olduğunuzu makinece okunur kılın)"; fi
ABOUT=$(grep -iE 'hakk[ıi]m[ıi]zda|hakk[ıi]nda|kurumsal|about' "$ANCH" | head -1)
CONTACT=$(grep -iE 'iletişim|iletisim|İletişim|contact' "$ANCH" | head -1)
info "Hakkında bağlantısı: $([ -n "$ABOUT" ] && echo var || echo yok); İletişim bağlantısı: $([ -n "$CONTACT" ] && echo var || echo yok)"

# ---------------------------------------------------------------- Yerel işletme
section "Yerel işletme (LocalBusiness, NAP)"
LB_RX='LocalBusiness|Restaurant|Store|Dentist|Physician|MedicalClinic|MedicalBusiness|Hospital|Pharmacy|AutoRepair|AutoDealer|Hotel|LodgingBusiness|BeautySalon|HairSalon|DaySpa|HealthClub|ExerciseGym|LegalService|Attorney|Notary|AccountingService|FinancialService|RealEstateAgent|TravelAgency|Bakery|CafeOrCoffeeShop|BarOrPub|FoodEstablishment|ProfessionalService|HomeAndConstructionBusiness|Plumber|Electrician|ChildCare|EmploymentAgency|AutomotiveBusiness|SportsActivityLocation|EntertainmentBusiness'
LB=$(grep -oE "\"@type\"[[:space:]]*:[[:space:]]*\"($LB_RX)\"" "$FLAT" | head -1 | sed -E 's/.*"([^"]+)"$/\1/')
TELS=$(grep -oiE 'href=["'"'"']?tel:[^"'"'"' >]+' "$FLAT" | sed -E 's/^[hH][rR][eE][fF]=["'"'"']?[tT][eE][lL]://' | sort -u | head -3)
VIS="$TMP/visible.txt"; visible_text < "$FLAT" > "$VIS"
TELTXT=$(grep -oE '(\+90|0)[[:space:](]*[2-5][0-9]{2}[[:space:])]*[0-9]{3}[[:space:]-]?[0-9]{2}[[:space:]-]?[0-9]{2}' "$VIS" | head -1)
ADDR=0; grep -qE 'PostalAddress|streetAddress' "$FLAT" && ADDR=1
grep -qiE 'Mah\.|Mahallesi|Cad\.|Caddesi|Sok\.|Sokak|Sk\.|Bulvar|Blv\.' "$VIS" && ADDR=$((ADDR+2))
if [ -n "$LB" ]; then
  pass "LocalBusiness şeması: $LB"
  if command -v python3 >/dev/null 2>&1; then
    NAP=$(python3 -I - "$FLAT" "$(printf '%s ' $TELS) $TELTXT" <<'PY' 2>/dev/null
import sys, re, json
s = open(sys.argv[1], encoding="utf-8", errors="replace").read()
page_tels = {re.sub(r"\D", "", t)[-10:] for t in re.split(r"\s+", sys.argv[2]) if len(re.sub(r"\D", "", t)) >= 10}
def walk(o):
    if isinstance(o, dict):
        yield o
        for v in o.values():
            yield from walk(v)
    elif isinstance(o, list):
        for v in o:
            yield from walk(v)
out = []
for b in re.findall(r'<script[^>]*application/ld\+json[^>]*>(.*?)</script>', s, re.S | re.I):
    try:
        d = json.loads(b)
    except Exception:
        continue
    for o in walk(d):
        t = o.get("@type")
        t = t if isinstance(t, list) else [t]
        if not any(isinstance(x, str) and ("Business" in x or x in ("Restaurant", "Store", "Dentist", "Hotel")) for x in t):
            continue
        miss = [k for k in ("name", "address", "telephone") if not o.get(k)]
        tel = re.sub(r"\D", "", str(o.get("telephone", "")))[-10:]
        if miss:
            out.append("eksik alan: " + ", ".join(miss))
        if tel and page_tels and tel not in page_tels:
            out.append("şemadaki telefon (%s) sayfadaki telefonlarla eşleşmiyor" % o.get("telephone"))
        elif tel and page_tels:
            out.append("OK telefon şema ile sayfada aynı")
        break
print("\n".join(out))
PY
)
    printf '%s\n' "$NAP" | while IFS= read -r l; do
      case "$l" in '') ;; OK*) printf '%s[PASS]%s %s\n' "$C_P" "$C_0" "${l#OK }" ;; *) printf '%s[WARN]%s LocalBusiness: %s\n' "$C_W" "$C_0" "$l" ;; esac
    done
    N_PASS=$((N_PASS + $(printf '%s\n' "$NAP" | grep -c '^OK'))); N_WARN=$((N_WARN + $(printf '%s\n' "$NAP" | grep -v '^OK' | grep -c .)))
  else info "NAP tutarlılığı ölçülemedi: python3 bulunamadı"; fi
elif [ -n "$TELS$TELTXT" ] && [ "$ADDR" -gt 0 ]; then
  info "Sayfada telefon ve adres var ama LocalBusiness şeması yok — fiziksel/yerel işletmeyse ekleyin (Google İşletme Profili ile aynı NAP)"
else info "LocalBusiness şeması ve sayfada NAP (adres+telefon) yok — yerel işletme değilse sorun değil"; fi
