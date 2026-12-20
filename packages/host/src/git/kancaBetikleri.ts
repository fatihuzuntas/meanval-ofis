// Koşu kanca dizinine yazılan iki betiğin kaynağı (plan §7.4): POSIX sh dağıtıcı ve ofis adımı
// (Node istemcisi). Değerler betiğe kaçışlı gömülür; atıf kuralları `atif.ts`'den gelir.
import { PROTOKOL_SURUMU } from '@ofis/contracts';
import { kuralKaynaklari } from './atif.js';

/** Dağıtıcının bağlandığı standart kanca adları (sunucu tarafı adlar yalnız zincir için). */
export const KANCA_ADLARI: readonly string[] = Object.freeze([
  'applypatch-msg', 'pre-applypatch', 'post-applypatch',
  'pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit',
  'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-auto-gc', 'post-rewrite',
  'sendemail-validate', 'post-index-change', 'reference-transaction', 'push-to-checkout',
  'pre-receive', 'update', 'proc-receive', 'post-receive', 'post-update',
]);

export const ISTEMCI_DOSYASI = 'ofis-kanca.mjs';

/** POSIX sh tek tırnak kaçışı. */
export function shTirnak(deger: string): string {
  return `'${deger.replace(/'/g, `'\\''`)}'`;
}

export interface DagiticiAyari {
  nodeYolu: string;
  istemciYolu: string;
}

/**
 * Dağıtıcı sırası: global kancalar (`~/.git-hooks`), deponun kendi kancaları (yerel
 * `core.hooksPath`, ör. husky; global yoksa `.git/hooks`), en son ofis adımı (yalnız pre-push).
 * Global kanca `.git/hooks`'u kendisi zincirlediği için o ikinci kez çağrılmaz (S4 vaka 2).
 */
export function dagiticiKaynagi(a: DagiticiAyari): string {
  return `#!/bin/sh
# Meanval Ofis git kapısı dağıtıcısı (plan §7.4). Koşuya özel üretildi; elle değiştirme.
ad=$(basename "$0")
NODE_YOLU=${shTirnak(a.nodeYolu)}
ISTEMCI=${shTirnak(a.istemciYolu)}
kendi=$(cd "$(dirname "$0")" && pwd -P)

# İç git çağrıları dağıtıcı ayarını (GIT_CONFIG_*) görmesin: deponun gerçek ayarı okunur.
temiz_git() { env -u GIT_CONFIG_COUNT -u GIT_CONFIG_KEY_0 -u GIT_CONFIG_VALUE_0 git "$@"; }
genislet() {
  case "$1" in
    "~/"*) printf '%s\\n' "$HOME/\${1#"~/"}" ;;
    *) printf '%s\\n' "$1" ;;
  esac
}
kendisi_mi() {
  d=$(cd "$1" 2>/dev/null && pwd -P) || return 1
  [ "$d" = "$kendi" ]
}

kapsamli=$(temiz_git config --includes --show-scope --get core.hooksPath 2>/dev/null) || kapsamli=''
kapsam=\${kapsamli%%\t*}
deger=\${kapsamli#*\t}
yerel=''
case "$kapsam" in
  local|worktree) yerel=$(genislet "$deger") ;;
esac
global=$(temiz_git config --global --includes --get core.hooksPath 2>/dev/null) || global=''
[ -n "$global" ] || global=$(temiz_git config --system --includes --get core.hooksPath 2>/dev/null) || global=''
[ -n "$global" ] && global=$(genislet "$global")
if [ -z "$global" ] && [ -z "$yerel" ]; then
  ortak=$(temiz_git rev-parse --git-common-dir 2>/dev/null) && yerel="$ortak/hooks"
fi

girdi=''
case "$ad" in
  pre-push|post-rewrite|reference-transaction)
    girdi=$(mktemp "\${TMPDIR:-/tmp}/ofis-kanca.XXXXXX") || exit 1
    trap 'rm -f "$girdi"' EXIT
    cat > "$girdi" ;;
esac

calistir() {
  k="$1/$ad"
  shift
  if [ ! -f "$k" ] || [ ! -x "$k" ]; then return 0; fi
  if [ -n "$girdi" ]; then "$k" "$@" < "$girdi"; else "$k" "$@"; fi
}

if [ -n "$global" ] && ! kendisi_mi "$global"; then
  calistir "$global" "$@" || exit $?
fi
if [ -n "$yerel" ] && [ "$yerel" != "$global" ] && ! kendisi_mi "$yerel"; then
  calistir "$yerel" "$@" || exit $?
fi
if [ "$ad" = "pre-push" ]; then
  "$NODE_YOLU" "$ISTEMCI" "$@" < "$girdi" || exit 1
fi
exit 0
`;
}

export interface IstemciAyari {
  /** El sıkışma üst sınırı; dolunca push reddedilir. */
  beklemeMs: number;
}

/** Ofis adımı: atıf taraması → `kanca.onayIste` → yanıt. Her hata çıkış 1 (kapalı başarısızlık). */
export function istemciKaynagi(a: IstemciAyari): string {
  const kurallar = JSON.stringify(kuralKaynaklari());
  return `// Meanval Ofis git kapısı — ofis adımı (pre-push, plan §7.4). Koşuya özel üretildi.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';

const KURALLAR = ${kurallar}.map((k) => ({ kural: k.kural, desen: new RegExp(k.kaynak, k.bayrak) }));
const PROTOKOL = ${PROTOKOL_SURUMU};
const BEKLEME_MS = ${Math.max(1, Math.floor(a.beklemeMs))};
const SIFIR = /^0+$/;
const RED = 'ofis git kapısı: push onay gerektirir ve onaylanmadı. Push etme; raporunun "Onay bekleyenler" bölümüne ofis-oneri bloğu yaz: {"tur":"git.push","hedef":"<uzak> <dal>","neden":"..."}';
const BICIM = '--format=%H%x1f%B%x1fAuthor: %an <%ae>%nCommitter: %cn <%ce>%x1e';

function cik(mesaj) {
  process.stderr.write(mesaj + '\\n');
  process.exit(1);
}
function atifTara(metin) {
  const bulgular = [];
  metin.replace(/\\r\\n?/g, '\\n').split('\\n').forEach((satir, i) => {
    if (!satir) return;
    for (const { kural, desen } of KURALLAR) {
      const m = desen.exec(satir);
      if (m) bulgular.push({ kural, satirNo: i + 1, eslesme: m[0].slice(0, 200) });
    }
  });
  return bulgular;
}
function log(aralik) {
  return execFileSync('git', ['--no-pager', 'log', '--no-ext-diff', '--no-textconv', BICIM, ...aralik, '--'], {
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const [uzakArg = '', url = ''] = process.argv.slice(2);
const uzak = uzakArg || url;
const runId = process.env.OFIS_RUN_ID;
const sock = process.env.OFIS_SOCK;
const token = process.env.OFIS_KANCA_TOKEN;
if (!runId || !sock || !token || !uzak) cik(RED);

const refler = readFileSync(0, 'utf8').split('\\n').filter((s) => s.trim() !== '').map((s) => {
  const [yerelRef = '', yerelSha = '', uzakRef = '', uzakSha = ''] = s.trim().split(' ');
  return { yerelRef, yerelSha, uzakRef, uzakSha };
});
if (refler.length === 0) process.exit(0);
if (refler.length > 100) cik(RED);

let commitSayisi = 0;
let silme = false;
const atifli = [];
for (const r of refler) {
  if (SIFIR.test(r.yerelSha)) { silme = true; continue; }
  let cikti;
  const genis = [r.yerelSha, '--not', '--remotes=' + uzakArg];
  try {
    cikti = log(SIFIR.test(r.uzakSha) ? genis : [r.uzakSha + '..' + r.yerelSha]);
  } catch {
    try { cikti = log(genis); } catch { cik('ofis git kapısı: gönderilecek commit\\'ler okunamadı. ' + RED); }
  }
  for (const kayit of cikti.split('\\x1e')) {
    const [sha = '', mesaj, yazar = ''] = kayit.split('\\x1f');
    if (!sha.trim() || mesaj === undefined) continue;
    commitSayisi += 1;
    const b = atifTara(mesaj + '\\n' + yazar);
    if (b.length > 0) atifli.push({ sha: sha.trim(), b });
  }
}
if (atifli.length > 0) {
  const satirlar = atifli.map(({ sha, b }) => '  ' + sha.slice(0, 12) + ' ' + b.map((x) => x.kural + ': ' + x.eslesme).join('; '));
  cik('ofis git kapısı: AI atıflı commit push edilemez (Co-Authored-By, noreply@..., "Generated with" vb.):\\n' + satirlar.join('\\n') + '\\nAtfı commit mesajından kaldır (git commit --amend / rebase), sonra yeniden dene.');
}

const params = { runId, kanca: 'pre-push', uzak: uzak.slice(0, 200), url: url.slice(0, 2000), refler, commitSayisi, silme };
const soket = connect(sock);
let tampon = '';
let dogrulandi = false;
let sayac = setTimeout(() => cik('ofis git kapısı: bağlantı süresi doldu. ' + RED), BEKLEME_MS);
soket.setEncoding('utf8');
soket.on('connect', () => soket.write(JSON.stringify({ protocolVersion: PROTOKOL, token, rol: 'kanca' }) + '\\n'));
soket.on('data', (veri) => {
  tampon += veri;
  let i = tampon.indexOf('\\n');
  while (i !== -1) {
    const satir = tampon.slice(0, i);
    tampon = tampon.slice(i + 1);
    let m;
    try { m = JSON.parse(satir); } catch { cik(RED); }
    if (!dogrulandi) {
      if (!m || m.ok !== true) cik(RED);
      dogrulandi = true;
      clearTimeout(sayac);
      sayac = undefined;
      process.stderr.write('ofis git kapısı: push onay bekliyor (kart masaüstünde)\\n');
      soket.write(JSON.stringify({ v: PROTOKOL, id: 'kanca-onay', method: 'kanca.onayIste', params }) + '\\n');
    } else if (m && m.id === 'kanca-onay') {
      if (m.ok === true && m.result && m.result.izin === true) {
        clearTimeout(sayac);
        process.stderr.write('ofis git kapısı: push onaylandı\\n');
        process.exit(0);
      }
      cik(RED);
    }
    i = tampon.indexOf('\\n');
  }
});
soket.on('error', () => cik(RED));
soket.on('close', () => cik(RED));
`;
}
