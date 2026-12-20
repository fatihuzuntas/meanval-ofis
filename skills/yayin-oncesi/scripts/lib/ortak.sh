# Ortak yardımcılar: kontrol.sh, tarama.sh ve psi.sh tarafından `.` ile yüklenir.
# Tek başına çalıştırılmaz. bash 3.2 uyumlu; BSD ve GNU araçlarıyla çalışır.
# Çağıran betik şu değişkenleri tanımlar: UA, TO (sn). absolutize için SCHEME ve ORIGIN.

export LC_ALL=C

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_P=$(printf '\033[32m'); C_W=$(printf '\033[33m'); C_F=$(printf '\033[31m')
  C_I=$(printf '\033[36m'); C_H=$(printf '\033[1m'); C_0=$(printf '\033[0m')
else
  C_P=""; C_W=""; C_F=""; C_I=""; C_H=""; C_0=""
fi

N_PASS=0; N_WARN=0; N_FAIL=0; N_INFO=0
pass() { N_PASS=$((N_PASS+1)); printf '%s[PASS]%s %s\n' "$C_P" "$C_0" "$*"; }
warn() { N_WARN=$((N_WARN+1)); printf '%s[WARN]%s %s\n' "$C_W" "$C_0" "$*"; }
fail() { N_FAIL=$((N_FAIL+1)); printf '%s[FAIL]%s %s\n' "$C_F" "$C_0" "$*"; }
info() { N_INFO=$((N_INFO+1)); printf '%s[INFO]%s %s\n' "$C_I" "$C_0" "$*"; }
section() { printf '\n%s== %s ==%s\n' "$C_H" "$*" "$C_0"; }

summary() {
  printf '\n%sÖzet:%s %d PASS · %d WARN · %d FAIL · %d INFO\n' "$C_H" "$C_0" \
    "$N_PASS" "$N_WARN" "$N_FAIL" "$N_INFO"
  if [ "$N_FAIL" -gt 0 ]; then exit 1; fi
  exit 0
}

curl_err() {
  case "$1" in
    6) echo "alan adı çözümlenemedi (DNS)" ;;
    7) echo "sunucuya bağlanılamadı" ;;
    28) echo "zaman aşımı (${TO} sn)" ;;
    35) echo "TLS el sıkışması başarısız" ;;
    47) echo "çok fazla yönlendirme (döngü olabilir)" ;;
    51|60) echo "TLS sertifikası geçersiz veya doğrulanamadı" ;;
    *) echo "curl hata kodu $1" ;;
  esac
}

# fetch URL BODY HEADERS -> stdout: kod|son_url|yonlendirme_sayisi|content_type
fetch() {
  curl -sS -L --max-redirs 10 --compressed -A "$UA" --max-time "$TO" \
    -o "$2" -D "$3" \
    -w '%{http_code}|%{url_effective}|%{num_redirects}|%{content_type}' "$1" 2>/dev/null
}

# probe URL -> stdout: kod|yonlendirme_hedefi (takip etmez)
probe() {
  curl -sS -A "$UA" --max-time "$TO" -o /dev/null \
    -w '%{http_code}|%{redirect_url}' "$1" 2>/dev/null
}

# Son yanıtın başlık bloğu (yönlendirme zincirinde yalnız sonuncusu)
last_headers() {
  tr -d '\r' < "$1" | awk '/^HTTP\//{buf=""} {buf=buf $0 "\n"} END{printf "%s", buf}'
}

hdr() { printf '%s\n' "$1" | grep -i "^$2:" | head -1 | sed -E 's/^[^:]*:[[:space:]]*//'; }

# attr ETIKET ADI -> özniteliğin değeri (çift tırnak, tek tırnak veya tırnaksız)
attr() {
  a=$(printf '%s\n' "$1" | sed 's/\\"/"/g')
  v=$(printf '%s\n' "$a" | sed -n -E "s/.*[[:space:]]$2=\"([^\"]*)\".*/\1/p")
  [ -n "$v" ] || v=$(printf '%s\n' "$a" | sed -n -E "s/.*[[:space:]]$2='([^']*)'.*/\1/p")
  [ -n "$v" ] || v=$(printf '%s\n' "$a" | sed -n -E "s/.*[[:space:]]$2=([^[:space:]>\"']+).*/\1/p")
  printf '%s' "$v"
}

# UTF-8 karakter sayısı (devam baytları sayılmaz)
charlen() { printf '%s' "$1" | tr -d '\200-\277' | wc -c | tr -d ' '; }

is_html() { case "$1" in *html*) return 0 ;; esac; head -c 512 "$2" 2>/dev/null | grep -qi '<!doctype html\|<html'; }

# URL'nin host kısmı, küçük harf
host_of() { printf '%s' "$1" | sed -E 's#^[a-zA-Z]+://([^/:?#]+).*#\1#' | tr 'A-Z' 'a-z'; }

# Göreli bağlantıyı mutlak yap (ORIGIN ve SCHEME çağırandan)
absolutize() {
  case "$1" in
    http://*|https://*) printf '%s' "$1" ;;
    //*) printf '%s:%s' "$SCHEME" "$1" ;;
    /*) printf '%s%s' "$ORIGIN" "$1" ;;
    *) printf '%s/%s' "$ORIGIN" "$1" ;;
  esac
}

# Tek satıra indirilmiş HTML'den görünür metin: script/style/noscript/template/svg blokları
# ve etiketler atılır (<title> metni de sayılır). stdin -> stdout
visible_text() {
  awk '
    function strip(s, tag,   l, out, p, a, b, rest) {
      l = tolower(s); out = ""; p = 1
      while (1) {
        rest = substr(l, p); a = index(rest, "<" tag)
        if (a == 0) { out = out substr(s, p); break }
        out = out substr(s, p, a - 1)
        rest = substr(l, p + a); b = index(rest, "</" tag)
        if (b == 0) break
        p = p + a + b + length(tag) + 1
        rest = substr(l, p); a = index(rest, ">"); p = (a ? p + a : length(l) + 1)
      }
      return out
    }
    { s = $0
      s = strip(s, "script"); s = strip(s, "style"); s = strip(s, "noscript")
      s = strip(s, "template"); s = strip(s, "svg")
      gsub(/<[^>]*>/, " ", s); gsub(/&[a-zA-Z#0-9]+;/, " ", s); print s }'
}

# Görünür metindeki kelime sayısı (harf/rakam içeren dizgeler; UTF-8 baytları harf sayılır)
word_count() { visible_text < "$1" | tr -c 'A-Za-z0-9\200-\377' ' ' | wc -w | tr -d ' '; }

# json_tool -> jq | python3 | (boş)
json_tool() {
  if command -v jq >/dev/null 2>&1; then echo jq
  elif command -v python3 >/dev/null 2>&1; then echo python3
  fi
}

# with_timeout SN KOMUT... — `timeout` komutu olmayan sistemler (macOS) için
with_timeout() {
  _t=$1; shift
  "$@" &
  _pid=$!
  ( sleep "$_t"; kill "$_pid" 2>/dev/null ) >/dev/null 2>&1 &
  _w=$!
  wait "$_pid" 2>/dev/null; _rc=$?
  kill "$_w" 2>/dev/null; wait "$_w" 2>/dev/null
  return $_rc
}
