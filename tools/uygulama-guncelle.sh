#!/bin/zsh
# Meanval Ofis'i main'in son commit'inden paketleyip /Applications'a kurar.
# Çağıran: .git/hooks/post-commit ve post-merge (arka planda). Elle: `pnpm uygulama-guncelle`.
# Derleme ayrı bir worktree'de yapılır: çalışma ağacındaki commit'lenmemiş değişiklikler pakete girmez.
# Hata yönetimi açık `|| return 1` ile: `derle && kur` bağlamında errexit işlemez.
# ZORLA=1 aynı commit kuruluysa da yeniden kurar. Kayıt: ~/Library/Logs/MeanvalOfis/guncelle.log
set -euo pipefail

REPO="${0:A:h:h}"
ONBELLEK="$HOME/Library/Caches/MeanvalOfis"
AGAC="$ONBELLEK/derleme"
KILIT="$ONBELLEK/guncelle.kilit"
BEKLEYEN="$ONBELLEK/guncelle.bekliyor"
KURULU="$ONBELLEK/kurulu.sha"
KAYIT_DIZIN="$HOME/Library/Logs/MeanvalOfis"
HEDEF="/Applications/MeanvalOfis.app"
UYGULAMA_ID="com.meanval.ofis"
IMZA_KIMLIGI="Meanval Ofis Yerel Imza"
VERI="${OFIS_HOST_VERI:-$HOME/Library/Application Support/MeanvalOfis}"

# Kanca ortamı GIT_INDEX_FILE/GIT_DIR gibi değişkenleri geçirir; worktree komutlarını bozmasın diye hepsi silinir.
for v in ${(k)parameters[(I)GIT_*]}; do unset "$v"; done

mkdir -p "$ONBELLEK" "$KAYIT_DIZIN"
exec >>"$KAYIT_DIZIN/guncelle.log" 2>&1

# Kanca ortamında PATH dar olabilir: pnpm yoksa nvm'deki en yeni Node'u ekle.
if ! command -v pnpm >/dev/null 2>&1; then
  for d in $(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V -r); do PATH="$d:$PATH"; break; done
fi
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

zaman() { date '+%Y-%m-%d %H:%M:%S'; }
bildir() { osascript -e "display notification \"$1\" with title \"Meanval Ofis\"" >/dev/null 2>&1 || true; }

# Tek koşu: başka koşu sürüyorsa "bekliyor" işareti bırak; süren koşu bitince yeniden bakar.
if ! mkdir "$KILIT" 2>/dev/null; then
  if [[ -f "$KILIT/pid" ]] && ! kill -0 "$(cat "$KILIT/pid")" 2>/dev/null; then
    rm -rf "$KILIT" && mkdir "$KILIT"
  else
    touch "$BEKLEYEN"
    exit 0
  fi
fi
echo $$ >"$KILIT/pid"
trap 'rm -rf "$KILIT"' EXIT

calisiyor_mu() { pgrep -f "$HEDEF/Contents/MacOS/" >/dev/null 2>&1; }

# Eski detached host yeni arayüzle sessizce çalışmasın (tur 4 bulgu 1): etkin koşu yoksa host.pid'e SIGTERM,
# host kendi düzenli kapanışını yapar; sonraki açılış yeni host'u başlatır. Koşu varsa ya da sayılamazsa dokunulmaz.
# Yalnız uygulama yeniden açılacaksa çağrılır: uygulama kapalıyken host rutin/Cep/takvim için bilerek ayakta
# olabilir ve onu yeniden başlatan yoktur; eski host'u sonraki açılışta uygulamanın sürüm denetçisi yeniler.
# GM planlaması (router) satır yazmaz, sayılmaz; `planlaniyor` eski host'lar için kalır.
host_kapat_bostaysa() {
  local pidf="$VERI/host.pid" db="$VERI/ofis.db" pid n
  [[ -f "$pidf" ]] || { echo "$(zaman) host çalışmıyor"; return 0; }
  pid="$(head -n1 "$pidf" 2>/dev/null)"
  if [[ ! "$pid" =~ '^[1-9][0-9]*$' ]] || ! kill -0 "$pid" 2>/dev/null; then
    echo "$(zaman) host.pid bayat; dokunulmadı"
    return 0
  fi
  if ! ps -p "$pid" -o command= 2>/dev/null | grep -q -- '--veri-dizini'; then
    echo "$(zaman) host.pid ($pid) host süreci değil; dokunulmadı"
    return 0
  fi
  n="$(sqlite3 -readonly -cmd '.timeout 3000' "$db" \
    "SELECT (SELECT COUNT(*) FROM run WHERE status IN ('kuyrukta','basliyor','calisiyor','onay_bekliyor','limit_bekliyor')) + (SELECT COUNT(*) FROM task WHERE status = 'planlaniyor');" 2>/dev/null || true)"
  if [[ ! "$n" =~ '^[0-9]+$' ]]; then
    echo "$(zaman) etkin koşu sayılamadı; host yeniden başlatılmadı (Ofis şeridinden yeniden başlat)"
    return 0
  fi
  if (( n > 0 )); then
    echo "$(zaman) host'ta $n etkin koşu var; host yeniden başlatılmadı (koşular bitince Ofis şeridinden yeniden başlat)"
    bildir "Güncellendi; host'ta $n etkin koşu var. Koşular bitince Ofis'ten host'u yeniden başlat."
    return 0
  fi
  kill -TERM "$pid" 2>/dev/null || return 0
  for _ in {1..30}; do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
  if kill -0 "$pid" 2>/dev/null; then
    echo "$(zaman) host ($pid) 30 sn'de kapanmadı; uygulama açılışta yeniden denetler"
  else
    echo "$(zaman) eski host ($pid) kapatıldı"
  fi
}

derle() {
  local sha="$1"
  if [[ ! -e "$AGAC/.git" ]]; then
    git -C "$REPO" worktree prune
    git -C "$REPO" worktree add --detach "$AGAC" "$sha" || return 1
  else
    git -C "$AGAC" checkout --detach --force "$sha" || return 1
    git -C "$AGAC" clean -fdx -e node_modules -q || return 1
  fi
  local kilit_ozet
  kilit_ozet="$(shasum -a 256 "$AGAC/pnpm-lock.yaml" | cut -d' ' -f1)"
  if [[ ! -d "$AGAC/node_modules" || "$(cat "$ONBELLEK/kilit.sha" 2>/dev/null)" != "$kilit_ozet" ]]; then
    (cd "$AGAC" && pnpm install --frozen-lockfile --prefer-offline) || return 1
    echo "$kilit_ozet" >"$ONBELLEK/kilit.sha"
  fi
  # pnpm Electron'un postinstall'ını her kopyada koşmayabiliyor; ikili yoksa önbellekten indir/çıkar.
  local electron="$AGAC/apps/desktop/node_modules/electron"
  if [[ ! -d "$electron/dist/Electron.app" ]]; then
    (cd "$electron" && node install.js) || return 1
  fi
  (cd "$AGAC" && pnpm paket) || return 1
}

kur() {
  local cikti="$AGAC/apps/desktop/release/mac-arm64/MeanvalOfis.app"
  [[ -d "$cikti" ]] || { echo "$(zaman) HATA: paket çıktısı yok: $cikti"; return 1; }
  # Sabit yerel imza kimliği güvenilir durumdaysa paket onunla yeniden imzalanır: TCC izinleri
  # (Belgeler, Takvim, bildirim) kurulumlar arasında korunur. Kimlik yoksa ad-hoc imza kalır.
  if security find-identity -v -p codesigning 2>/dev/null | grep -q "\"$IMZA_KIMLIGI\""; then
    codesign --force --deep --timestamp=none -s "$IMZA_KIMLIGI" "$cikti" || return 1
    echo "$(zaman) yerel imza kimliğiyle imzalandı"
  fi
  codesign -v "$cikti" || return 1

  local acikti=0
  if calisiyor_mu; then
    acikti=1
    osascript -e "tell application id \"$UYGULAMA_ID\" to quit" >/dev/null 2>&1 || true
    for _ in {1..30}; do calisiyor_mu || break; sleep 1; done
    if calisiyor_mu; then
      echo "$(zaman) Uygulama kapanmadı; kurulum ertelendi"
      bildir "Güncelleme hazır ama uygulama kapanmadı. Kapatıp 'pnpm uygulama-guncelle' çalıştır."
      return 1
    fi
  fi

  # Yeni paketi yanına kopyala, sonra yer değiştir: yarım kopya hiçbir zaman HEDEF'te durmaz.
  local yeni="/Applications/.MeanvalOfis.yeni.app" eski="/Applications/.MeanvalOfis.eski.app"
  rm -rf "$yeni" "$eski"
  ditto "$cikti" "$yeni" || return 1
  if [[ -d "$HEDEF" ]]; then mv "$HEDEF" "$eski" || return 1; fi
  mv "$yeni" "$HEDEF" || { mv "$eski" "$HEDEF"; return 1; }
  rm -rf "$eski"

  if (( acikti )); then
    host_kapat_bostaysa
    open "$HEDEF"
  else
    echo "$(zaman) uygulama kapalıydı; host'a dokunulmadı"
  fi
  return 0
}

while :; do
  rm -f "$BEKLEYEN"
  SHA="$(git -C "$REPO" rev-parse main)"
  KISA="${SHA:0:7}"
  if [[ -z "${ZORLA:-}" && "$(cat "$KURULU" 2>/dev/null)" == "$SHA" ]]; then
    echo "$(zaman) $KISA zaten kurulu"
  else
    echo "$(zaman) $KISA derleniyor"
    if derle "$SHA" && kur; then
      echo "$SHA" >"$KURULU"
      echo "$(zaman) $KISA kuruldu"
      bildir "Güncellendi ($KISA)"
    else
      echo "$(zaman) $KISA BAŞARISIZ"
      bildir "Güncelleme başarısız ($KISA). Kayıt: ~/Library/Logs/MeanvalOfis/guncelle.log"
    fi
  fi
  unset ZORLA
  [[ -f "$BEKLEYEN" ]] || break
done
