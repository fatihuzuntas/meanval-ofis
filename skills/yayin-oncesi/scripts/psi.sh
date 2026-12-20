#!/usr/bin/env bash
# PageSpeed Insights API v5 ile Lighthouse puanları, laboratuvar ölçümleri ve CrUX alan verisi.
# Kullanım: psi.sh [--strateji mobile|desktop|ikisi] <url>
#   --strateji  varsayılan: ikisi (önce mobil, sonra masaüstü)
# Anahtar: PSI_API_KEY ortam değişkeni varsa X-goog-api-key başlığıyla gönderilir (URL'ye yazılmaz).
#   Yoksa claude-seo'nun Google ayarındaki api_key okunur (CLAUDE_SEO_GOOGLE_AYAR,
#   varsayılan ~/.config/claude-seo/google-api.json); anahtar ikinci bir yere kopyalanmaz.
#   Anahtarsız istekler Google'ın paylaşılan kotasını kullanır; kota 0 veya dolu olabilir.
# Not: URL Google'a gönderilir; yalnız herkese açık siteler için kullanın.
# Bağımlılık: bash 3.2+, curl ve jq ya da python3.
# Çıkış kodu: 0 = FAIL yok, 1 = en az bir FAIL, 2 = kullanım hatası, 3 = ölçülemedi (kota, ağ, API hatası).
# Eşikler: referans/kapsam.md (web.dev ve Lighthouse belgeleri).

export LC_ALL=C
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
UA="Mozilla/5.0 (compatible; yayin-oncesi-psi/1.0)"
TO=150
API="https://www.googleapis.com/pagespeedonline/v5/runPagespeed"

# shellcheck source=lib/ortak.sh
. "$SCRIPT_DIR/lib/ortak.sh"

usage() {
  echo "Kullanım: $0 [--strateji mobile|desktop|ikisi] <url>" >&2
  echo "Örnek:    $0 --strateji mobile https://ornek.com.tr" >&2
  exit 2
}
STRAT=ikisi; URL=""
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage ;;
    --strateji) [ $# -ge 2 ] || usage; STRAT=$2; shift ;;
    --strateji=*) STRAT=${1#--strateji=} ;;
    -*) usage ;;
    *) URL=$1 ;;
  esac
  shift
done
[ -n "$URL" ] || usage
case "$STRAT" in mobile|desktop) LIST=$STRAT ;; ikisi) LIST="mobile desktop" ;; *) usage ;; esac
case "$URL" in http://*|https://*) ;; *) URL="https://$URL" ;; esac
command -v curl >/dev/null 2>&1 || { echo "curl bulunamadı." >&2; exit 2; }
JT=$(json_tool)
if [ -z "$JT" ]; then
  echo "PSI yanıtı ayrıştırılamıyor: jq veya python3 gerekli. Elle ölçüm: https://pagespeed.web.dev/" >&2
  exit 3
fi

TMP=$(mktemp -d 2>/dev/null || mktemp -d -t yayinoncesipsi)
trap 'rm -rf "$TMP"' EXIT

printf '%sPageSpeed Insights:%s %s\n' "$C_H" "$C_0" "$URL"
ANAHTAR_KAYNAK='yok (paylaşılan kota)'
if [ -n "${PSI_API_KEY:-}" ]; then
  ANAHTAR_KAYNAK='PSI_API_KEY'
else
  CS_AYAR="${CLAUDE_SEO_GOOGLE_AYAR:-$HOME/.config/claude-seo/google-api.json}"
  if [ -r "$CS_AYAR" ]; then
    if [ "$JT" = jq ]; then
      PSI_API_KEY=$(jq -r '.api_key // empty' "$CS_AYAR" 2>/dev/null)
    else
      PSI_API_KEY=$(python3 -I -c 'import json,sys; v=json.load(open(sys.argv[1])).get("api_key"); print(v if isinstance(v,str) else "")' "$CS_AYAR" 2>/dev/null)
    fi
    [ -n "${PSI_API_KEY:-}" ] && ANAHTAR_KAYNAK='claude-seo Google ayarı'
  fi
fi
info "Not: URL Google'a (PageSpeed Insights API) gönderiliyor. Anahtar: $ANAHTAR_KAYNAK"

# urlenc METİN — RFC 3986 ayrılmamış karakterler dışındakileri %XX yapar
urlenc() {
  printf '%s' "$1" | od -An -tx1 -v | awk '
    function hex(h,   d, i, v) { d="0123456789abcdef"; v=0; for (i=1;i<=length(h);i++) v=v*16+index(d, substr(h,i,1))-1; return v }
    { for (i=1;i<=NF;i++) { v=hex($i)
        if ((v>=48 && v<=57) || (v>=65 && v<=90) || (v>=97 && v<=122) || v==45 || v==46 || v==95 || v==126) printf "%c", v
        else printf "%%%s", toupper($i) } }'
}

# Yanıtı düz satırlara çevir: TÜR \t ANAHTAR \t DEĞER [\t EK]
flatten_jq() {
  jq -r '
    def s: if . == null then "null" else tostring end;
    (.lighthouseResult // {}) as $lh |
    ("META\tlighthouse\t" + ($lh.lighthouseVersion|s)),
    ("META\tfinalUrl\t" + (($lh.finalDisplayedUrl // $lh.finalUrl)|s)),
    ("META\truntimeError\t" + (($lh.runtimeError.code // "")|s) + "\t" + (($lh.runtimeError.message // "")|s)),
    ($lh.categories // {} | to_entries[] | "CAT\t\(.key)\t\(.value.score|s)"),
    ([["largest-contentful-paint","lcp"],["cumulative-layout-shift","cls"],["total-blocking-time","tbt"],["first-contentful-paint","fcp"],["speed-index","si"]][]
      | . as $m | "LAB\t\($m[1])\t\($lh.audits[$m[0]].numericValue|s)"),
    (["loadingExperience","originLoadingExperience"][] as $k | (.[$k] // {}) as $le |
      ("FIELDOVR\t\($k)\t\(($le.overall_category // "")|s)\t\(($le.origin_fallback // false)|s)"),
      ($le.metrics // {} | to_entries[] | select(.key|test("LARGEST_CONTENTFUL_PAINT_MS|INTERACTION_TO_NEXT_PAINT|CUMULATIVE_LAYOUT_SHIFT_SCORE"))
        | "FIELD\t\($k)\t\(.key)\t\(.value.percentile|s)\t\(.value.category|s)")),
    (["seo","accessibility"][] as $c | ($lh.categories[$c].auditRefs // [])[] | .id as $id | $lh.audits[$id] as $a
      | select($a != null and $a.score != null and $a.score < 1 and ($a.scoreDisplayMode // "") != "notApplicable"
               and ($a.scoreDisplayMode // "") != "manual" and ($a.scoreDisplayMode // "") != "informative")
      | "FAILAUDIT\t\($c)\t\($id)\t\($a.title|s)"),
    ($lh.audits // {} | to_entries[] | .value as $a
      | (($a.details.overallSavingsMs // 0) as $o | (($a.metricSavings.LCP // 0) + ($a.metricSavings.FCP // 0)) as $m
         | (if $o > 0 then $o else $m end)) as $sv
      | select($sv > 0 and ($a.score // 1) < 0.9)
      | "OPP\t\(.key)\t\($sv|floor)\t\($a.title|s)")
  ' "$1"
}

flatten_py() {
  python3 -I - "$1" <<'PY'
import sys, json
d = json.load(open(sys.argv[1], encoding="utf-8"))
def s(v): return "null" if v is None else (str(v).lower() if isinstance(v, bool) else str(v))
lh = d.get("lighthouseResult") or {}
au = lh.get("audits") or {}
cats = lh.get("categories") or {}
re_ = lh.get("runtimeError") or {}
print("META\tlighthouse\t" + s(lh.get("lighthouseVersion")))
print("META\tfinalUrl\t" + s(lh.get("finalDisplayedUrl") or lh.get("finalUrl")))
print("META\truntimeError\t%s\t%s" % (re_.get("code", ""), re_.get("message", "")))
for k, v in cats.items():
    print("CAT\t%s\t%s" % (k, s(v.get("score"))))
for aid, k in (("largest-contentful-paint", "lcp"), ("cumulative-layout-shift", "cls"), ("total-blocking-time", "tbt"),
               ("first-contentful-paint", "fcp"), ("speed-index", "si")):
    print("LAB\t%s\t%s" % (k, s((au.get(aid) or {}).get("numericValue"))))
for k in ("loadingExperience", "originLoadingExperience"):
    le = d.get(k) or {}
    print("FIELDOVR\t%s\t%s\t%s" % (k, s(le.get("overall_category", "")), s(le.get("origin_fallback", False))))
    for mk, mv in (le.get("metrics") or {}).items():
        if mk in ("LARGEST_CONTENTFUL_PAINT_MS", "INTERACTION_TO_NEXT_PAINT", "CUMULATIVE_LAYOUT_SHIFT_SCORE"):
            print("FIELD\t%s\t%s\t%s\t%s" % (k, mk, s(mv.get("percentile")), s(mv.get("category"))))
for c in ("seo", "accessibility"):
    for ref in (cats.get(c) or {}).get("auditRefs") or []:
        a = au.get(ref.get("id"))
        if not a or a.get("score") is None or a.get("score") >= 1:
            continue
        if a.get("scoreDisplayMode") in ("notApplicable", "manual", "informative"):
            continue
        print("FAILAUDIT\t%s\t%s\t%s" % (c, ref.get("id"), s(a.get("title"))))
for k, a in au.items():
    o = ((a.get("details") or {}).get("overallSavingsMs") or 0)
    ms = a.get("metricSavings") or {}
    sv = o if o > 0 else (ms.get("LCP") or 0) + (ms.get("FCP") or 0)
    sc = a.get("score")
    if sv > 0 and (1 if sc is None else sc) < 0.9:
        print("OPP\t%s\t%d\t%s" % (k, int(sv), s(a.get("title"))))
PY
}

err_field() { # DOSYA ALAN
  if [ "$JT" = jq ]; then jq -r ".error.$2 // empty" "$1" 2>/dev/null
  else python3 -I -c 'import sys,json;e=(json.load(open(sys.argv[1])).get("error") or {});print(e.get(sys.argv[2],""))' "$1" "$2" 2>/dev/null; fi
}

# Eşik değerlendirmesi: lab_band METRİK DEĞER STRATEJİ -> iyi | orta | kotu
lab_band() {
  awk -v m="$1" -v v="$2" -v st="$3" 'BEGIN {
    if (m=="lcp") { g=2500; p=4000 } else if (m=="cls") { g=0.1; p=0.25 } else if (m=="fcp") { g=1800; p=3000 }
    else if (m=="tbt") { if (st=="desktop") { g=150; p=350 } else { g=200; p=600 } }
    else if (m=="si") { if (st=="desktop") { g=1300; p=2300 } else { g=3400; p=5800 } }
    else if (m=="inp") { g=200; p=500 }
    if (v+0 <= g) print "iyi"; else if (v+0 <= p) print "orta"; else print "kotu" }'
}
fmt_ms() { awk -v v="$1" 'BEGIN { if (v >= 1000) printf "%.1f sn", v/1000; else printf "%d ms", v }'; }

UNMEASURED=0
for ST in $LIST; do
  section "PSI — $([ "$ST" = mobile ] && echo mobil || echo masaüstü)"
  Q="url=$(urlenc "$URL")&strategy=$ST&category=PERFORMANCE&category=ACCESSIBILITY&category=BEST_PRACTICES&category=SEO&locale=tr"
  J="$TMP/psi_$ST.json"
  if [ -n "${PSI_API_KEY:-}" ]; then
    HC=$(printf 'header = "X-goog-api-key: %s"\n' "$PSI_API_KEY" | curl -sS -K - -A "$UA" --max-time "$TO" -o "$J" -w '%{http_code}' "$API?$Q" 2>/dev/null); RC=$?
  else
    HC=$(curl -sS -A "$UA" --max-time "$TO" -o "$J" -w '%{http_code}' "$API?$Q" 2>/dev/null); RC=$?
  fi
  if [ $RC -ne 0 ]; then warn "PSI isteği başarısız: $(curl_err $RC). Elle: https://pagespeed.web.dev/"; UNMEASURED=1; continue; fi
  case "$HC" in
    200) ;;
    429)
      M=$(err_field "$J" message)
      if [ -n "${PSI_API_KEY:-}" ]; then warn "PSI kotası doldu (429). Anahtarın günlük/dakikalık kotasını Google Cloud Console'da kontrol edin; biraz sonra yeniden deneyin."
      else warn "PSI kotası doldu (429): anahtarsız istekler Google'ın paylaşılan kotasını kullanır ve bu kota şu an kapalı/dolu. Google Cloud'da PageSpeed Insights API anahtarı alıp PSI_API_KEY ortam değişkenine koyun ya da https://pagespeed.web.dev/ adresinde elle ölçün."; fi
      [ -n "$M" ] && info "API iletisi: $(printf '%s' "$M" | cut -c1-200)"
      UNMEASURED=1; break ;;
    400|500)
      M=$(err_field "$J" message)
      warn "PSI sayfayı ölçemedi (HTTP $HC): $(printf '%s' "${M:-bilinmeyen hata}" | cut -c1-250)"
      info "Sık nedenler: sayfa Google'dan erişilemiyor (WAF/şifre/staging), zaman aşımı, ilk boyama yok (NO_FCP)"
      UNMEASURED=1; continue ;;
    403) warn "PSI isteği reddedildi (403): anahtar geçersiz ya da API projede etkin değil — $(err_field "$J" message | cut -c1-160)"; UNMEASURED=1; continue ;;
    *) warn "PSI beklenmeyen yanıt: HTTP $HC"; UNMEASURED=1; continue ;;
  esac

  FL="$TMP/flat_$ST.tsv"
  if [ "$JT" = jq ]; then flatten_jq "$J" > "$FL" 2>/dev/null; else flatten_py "$J" > "$FL" 2>/dev/null; fi
  if [ ! -s "$FL" ]; then warn "PSI yanıtı ayrıştırılamadı"; UNMEASURED=1; continue; fi

  RTE=$(awk -F'\t' '$1=="META" && $2=="runtimeError" {print $3}' "$FL")
  if [ -n "$RTE" ] && [ "$RTE" != "NO_ERROR" ] && [ "$RTE" != "null" ]; then
    warn "Lighthouse çalışma hatası: $RTE — $(awk -F'\t' '$1=="META" && $2=="runtimeError" {print $4}' "$FL" | cut -c1-200)"
  fi
  info "Lighthouse $(awk -F'\t' '$1=="META" && $2=="lighthouse" {print $3}' "$FL") · ölçülen adres: $(awk -F'\t' '$1=="META" && $2=="finalUrl" {print $3}' "$FL")"

  # Kategori puanları (Lighthouse: 90–100 iyi, 50–89 iyileştirme gerekli, 0–49 kötü)
  PERF=""
  while IFS='	' read -r _ k v; do
    case "$k" in performance) n="Performans" ;; accessibility) n="Erişilebilirlik" ;; best-practices) n="En iyi uygulamalar" ;; seo) n="SEO" ;; *) n=$k ;; esac
    if [ "$v" = "null" ] || [ -z "$v" ]; then info "$n: puanlanamadı"; continue; fi
    P=$(awk -v v="$v" 'BEGIN{printf "%d", v*100+0.5}')
    [ "$k" = performance ] && PERF=$P
    if [ "$P" -ge 90 ]; then pass "$n: $P/100"
    elif [ "$P" -ge 50 ]; then warn "$n: $P/100 (iyileştirme gerekli: 50–89)"
    else warn "$n: $P/100 (kötü: 0–49)"; fi
  done < <(awk -F'\t' '$1=="CAT"' "$FL")

  # Laboratuvar ölçümleri
  LABS=""
  while IFS='	' read -r _ k v; do
    [ "$v" = "null" ] || [ -z "$v" ] && continue
    b=$(lab_band "$k" "$v" "$ST")
    case "$k" in cls) val=$(awk -v v="$v" 'BEGIN{printf "%.3f", v}') ;; *) val=$(fmt_ms "$v") ;; esac
    nm=$(echo "$k" | tr 'a-z' 'A-Z'); [ "$k" = si ] && nm="Speed Index"
    case "$b" in iyi) pass "Lab $nm: $val (iyi)" ;; orta) info "Lab $nm: $val (iyileştirme gerekli)" ;; kotu) warn "Lab $nm: $val (kötü)" ;; esac
  done < <(awk -F'\t' '$1=="LAB"' "$FL")

  # Alan verisi (CrUX, 75. yüzdelik)
  POORFIELD=0
  PFB=$(awk -F'\t' '$1=="FIELDOVR" && $2=="loadingExperience" {print $4}' "$FL")
  for k in loadingExperience originLoadingExperience; do
    [ "$k" = loadingExperience ] && [ "$PFB" = "true" ] && continue
    N=$(awk -F'\t' -v k="$k" '$1=="FIELD" && $2==k' "$FL" | grep -c .)
    [ "$N" -gt 0 ] || continue
    lbl=$([ "$k" = loadingExperience ] && echo "sayfa" || echo "site (origin)")
    while IFS='	' read -r _ _ m pct cat; do
      case "$m" in
        LARGEST_CONTENTFUL_PAINT_MS) mm=lcp; nm=LCP; val=$(fmt_ms "$pct") ;;
        INTERACTION_TO_NEXT_PAINT) mm=inp; nm=INP; val=$(fmt_ms "$pct") ;;
        CUMULATIVE_LAYOUT_SHIFT_SCORE) mm=cls; nm=CLS; pct=$(awk -v v="$pct" 'BEGIN{printf "%.2f", v/100}'); val=$pct ;;
      esac
      b=$(lab_band "$mm" "$pct" "$ST")
      case "$cat" in FAST) tr_cat=iyi ;; AVERAGE) tr_cat="iyileştirme gerekli" ;; SLOW) tr_cat=kötü ;; *) tr_cat=$cat ;; esac
      case "$b" in
        iyi) pass "Alan ($lbl) $nm p75: $val ($tr_cat)" ;;
        orta) warn "Alan ($lbl) $nm p75: $val ($tr_cat)" ;;
        kotu) warn "Alan ($lbl) $nm p75: $val ($tr_cat)"; POORFIELD=1 ;;
      esac
    done < <(awk -F'\t' -v k="$k" '$1=="FIELD" && $2==k' "$FL")
    break
  done
  if [ "$(awk -F'\t' '$1=="FIELD"' "$FL" | grep -c .)" -eq 0 ]; then
    info "CrUX alan verisi yok (yeni veya az trafikli site); yalnız laboratuvar sonucu var"
  elif [ "$PFB" = "true" ]; then info "Sayfa için alan verisi yetersiz; site (origin) geneli gösterildi"; fi

  if [ "$ST" = mobile ] && [ -n "$PERF" ] && [ "$PERF" -lt 50 ] && [ $POORFIELD -eq 1 ]; then
    fail "Mobil performans $PERF/100 ve gerçek kullanıcı verisi 'kötü' — kullanıcılar şu an yavaş deneyim yaşıyor"
  fi

  # Başarısız SEO ve erişilebilirlik denetimleri
  for c in seo accessibility; do
    L=$(awk -F'\t' -v c="$c" '$1=="FAILAUDIT" && $2==c {print "       " $3 ": " $4}' "$FL" | head -12)
    N=$(awk -F'\t' -v c="$c" '$1=="FAILAUDIT" && $2==c' "$FL" | grep -c .)
    nm=$([ "$c" = seo ] && echo SEO || echo Erişilebilirlik)
    if [ "$N" -gt 0 ]; then warn "Başarısız $nm denetimi ($N):
$L"
    else pass "Başarısız $nm denetimi yok"; fi
  done

  # En büyük fırsatlar
  OP=$(awk -F'\t' '$1=="OPP" {print $3 "\t" $2 "\t" $4}' "$FL" | sort -t'	' -k1,1nr | head -6 \
       | awk -F'\t' '{ v=$1; s=(v>=1000 ? sprintf("%.1f sn", v/1000) : v " ms"); print "       ~" s " — " $3 " (" $2 ")" }')
  if [ -n "$OP" ]; then info "En büyük fırsatlar (tahmini kazanç):
$OP"
  else info "Belirgin performans fırsatı listelenmedi"; fi
done

printf '\nKaynak eşikler: https://web.dev/articles/vitals · https://developer.chrome.com/docs/lighthouse/performance/performance-scoring\n'
if [ $UNMEASURED -eq 1 ] && [ "$N_PASS$N_FAIL" = "00" ]; then
  printf '\n%sÖzet:%s ölçülemedi — %d WARN · %d INFO\n' "$C_H" "$C_0" "$N_WARN" "$N_INFO"
  exit 3
fi
summary
