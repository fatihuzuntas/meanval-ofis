// Terminal kalkanı veri dizini: ata dizinden özyinelemeli arama, fiziksel yol (`k/..`), bağlı seçenek değeri,
// OFIS_VERI_DIZINI'den bağımsız varsayılan kökler ve kanca ortam değişkenleri (guvenlik-2, -3, -6; bosluk-26, -28).
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KancaKalkanSorParams } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TERMINAL_SORUSUZ, TerminalKalkani } from '../../src/terminal/kalkan.js';
import { fizikselYol } from '../../src/terminal/kalkanVeri.js';
import { yollariBelirle } from '../../src/yollar.js';

const RET = { karar: 'reddet', gerekce: 'Ofis veri dizini (kimlik, veritabanları, kasa, koşu dosyaları) terminalden erişilemez.' };
const ATA = { karar: 'sor', gerekce: 'Özyinelemeli işlem Ofis veri dizinini kapsayan bir klasörde; onay gerekiyor.' };
const DOKUM = { karar: 'sor', gerekce: 'Komut tüm ortam değişkenlerini döküyor; onay gerekiyor.' };
const ATA_RET = { karar: 'reddet', gerekce: 'Ofis veri dizinini kapsayan klasörde (ör. ev dizininin tamamı) özyinelemeli işlem yapılamaz; daha dar bir klasör seç.' };
// Onaylı davranış sınanır; sorusuz kip en alttaki testte.
beforeEach(() => { TERMINAL_SORUSUZ.acik = false; }); afterEach(() => { TERMINAL_SORUSUZ.acik = true; });
const IZIN = { karar: 'izin' };

let kok: string;
let proje: string;
let veri: string;
let kalkan: TerminalKalkani;

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-kalkan-veri-')));
  proje = join(kok, 'proje');
  veri = join(kok, 'veri');
  await mkdir(join(proje, 'a'), { recursive: true });
  await mkdir(join(veri, 'kosular'), { recursive: true });
  await mkdir(join(kok, 'dis'));
  await writeFile(join(veri, 'host.token'), '');
  await writeFile(join(veri, 'ofis.db'), '');
  kalkan = new TerminalKalkani({ cwd: proje, ofisKoku: join(kok, 'ofis'), veriDizini: veri, termId: randomUUID() });
});

afterEach(async () => {
  await rm(kok, { recursive: true, force: true });
});

function sor(aracAdi: string, olgular: Omit<KancaKalkanSorParams['olgular'], 'kategori'>, k = kalkan) {
  const kategori = aracAdi === 'Bash' ? 'kabuk' : aracAdi === 'Grep' || aracAdi === 'Glob' ? 'arama' : 'dosya';
  return k.kararVer({ sessionId: randomUUID(), aracAdi, olgular: { kategori, ...olgular } });
}

const bash = (komut: string, cwd = proje) => sor('Bash', { komut, cwd });

describe('ata dizinden özyinelemeli arama (guvenlik-2)', () => {
  it('Grep/Glob yolu veri dizininin atasıysa onay, içiyse ret, ilgisizse izin', () => {
    expect(sor('Grep', { yollar: [kok] })).toEqual(ATA);
    expect(sor('Glob', { yollar: ['~'] })).toEqual(ATA);
    expect(sor('Grep', { yollar: [join(veri, 'kosular')] })).toEqual(RET);
    expect(sor('Grep', { yollar: [veri] })).toEqual(RET);
    expect(sor('Grep', { yollar: [join(kok, 'dis')] })).toEqual(IZIN);
    expect(sor('Grep', {})).toEqual(IZIN);
  });

  it('yol yoksa arama tabanı (çalışma kökü) ata ise onay ister', () => {
    const ustte = new TerminalKalkani({ cwd: kok, ofisKoku: join(kok, 'ofis'), veriDizini: veri });
    expect(sor('Grep', {}, ustte)).toEqual(ATA);
  });

  it('kabukta grep -r, rg, find, du, cp -r, tar ata dizinde onay ister', () => {
    expect(bash(`grep -r token ${kok}`)).toEqual(ATA);
    expect(bash(`grep --recursive token ${kok}`)).toEqual(ATA);
    expect(bash(`grep -d recurse token ${kok}`)).toEqual(ATA);
    expect(bash('rg token ~')).toEqual(ATA);
    expect(bash(`find ${kok} -name host.token`)).toEqual(ATA);
    expect(bash('du -sh ~')).toEqual(ATA);
    expect(bash(`cp -r ${kok} a/kopya`)).toEqual(ATA);
    expect(bash(`tar czf a/x.tgz ${kok}`)).toEqual(ATA);
    expect(bash(`ls -R ${kok}`)).toEqual(ATA);
    expect(bash('grep -rn token', kok)).toMatchObject({ karar: 'sor' });
  });

  it('$HOME ve ${HOME} öneki ~ gibi açılır: ev altındaki ata dizin onay ister', () => {
    const ustYol = yollariBelirle({ ortam: {} }).veri.split('/').slice(0, -1).join('/');
    const evGoreli = ustYol.slice(homedir().length);
    expect(evGoreli.startsWith('/')).toBe(true);
    expect(bash(`grep -r token "$HOME${evGoreli}"`)).toEqual(ATA);
    expect(bash(`grep -r token "\${HOME}${evGoreli}"`)).toEqual(ATA);
    expect(bash(`grep -r token "~${evGoreli}"`)).toEqual(ATA);
    expect(bash('grep -r token "$HOMEX/a"')).toEqual(IZIN);
  });

  it('-e/-f/--regexp ve değer alan seçeneğin değeri yol sayılmaz; çağrı dizini ata ise onay', () => {
    const ustte = new TerminalKalkani({ cwd: kok, ofisKoku: join(kok, 'ofis'), veriDizini: veri });
    const kabuk = (komut: string) => sor('Bash', { komut, cwd: kok }, ustte);
    for (const komut of ['grep -r TODO', 'grep -r -e TODO', 'grep -rne TODO', 'grep -r --regexp TODO', 'rg -e TODO',
      'rg --regexp TODO', "rg -g '*.ts' TODO", 'rg -t ts -m 3 TODO', 'grep -r -A 2 TODO']) {
      expect({ komut, karar: kabuk(komut) }).toEqual({ komut, karar: ATA });
    }
    expect(kabuk('rg -e TODO dis')).toEqual(IZIN);
    expect(kabuk('grep -r -e TODO -- dis')).toEqual(IZIN);
  });

  it('veri dizininin içi ret; ilgisiz dizin ve özyinelemesiz komut izin', () => {
    expect(bash(`grep -r token ${veri}`)).toEqual(RET);
    expect(bash(`grep -r token ${join(kok, 'dis')}`)).toEqual(IZIN);
    expect(bash('grep -r token a')).toEqual(IZIN);
    expect(bash('find . -name x')).toEqual(IZIN);
    expect(bash(`ls ${kok}`)).toEqual(IZIN);
    expect(bash(`grep token ${join(kok, 'dis', 'x')}`)).toEqual(IZIN);
  });
});

describe('fiziksel yol ve bağlı seçenek değeri (guvenlik-3, bosluk-28)', () => {
  it('bağ + `..` çekirdeğin çözdüğü gibi çözülür: k/../host.token veri dizinidir', async () => {
    await symlink(join(veri, 'kosular'), join(proje, 'k'));
    expect(fizikselYol('k/../host.token', proje)).toBe(join(veri, 'host.token'));
    expect(fizikselYol('yok/../x', proje)).toBe(join(proje, 'x'));
    expect(bash('cat k/../host.token')).toEqual(RET);
    expect(sor('Read', { yollar: [`${proje}/k/../host.token`] })).toEqual(RET);
    expect(bash('cat a/../a/kod.ts')).toEqual(IZIN);
  });

  it('`--init=v/ofis.db` gibi `=` sonrası göreli bağ yolu reddedilir', async () => {
    await symlink(veri, join(proje, 'a', 'v'));
    expect(bash('sqlite3 --init=v/ofis.db', join(proje, 'a'))).toEqual(RET);
    expect(bash('ls -la --color=auto', join(proje, 'a'))).toEqual(IZIN);
  });
});

describe('varsayılan kökler (guvenlik-6)', () => {
  it('OFIS_VERI_DIZINI tanımlıyken de varsayılan üretim ve geliştirme dizinlerini korur', () => {
    const onceki = process.env.OFIS_VERI_DIZINI;
    process.env.OFIS_VERI_DIZINI = join(kok, 'ozel-veri');
    try {
      const k = new TerminalKalkani({ cwd: proje, ofisKoku: join(kok, 'ofis') });
      const uretim = yollariBelirle({ ortam: {} }).veri;
      const gelistirme = yollariBelirle({ ortam: {}, gelistirme: true }).veri;
      expect(sor('Read', { yollar: [join(uretim, 'host.token')] }, k)).toEqual(RET);
      expect(sor('Read', { yollar: [join(gelistirme, 'ofis.db')] }, k)).toEqual(RET);
    } finally {
      if (onceki === undefined) delete process.env.OFIS_VERI_DIZINI;
      else process.env.OFIS_VERI_DIZINI = onceki;
    }
  });
});

describe('kanca ortamı (bosluk-26)', () => {
  it('kanca değişkeni dolarlı anılınca ya da değer okuyabilecek komutta adıyla anılınca reddedilir', () => {
    for (const komut of [
      'printenv OFIS_KANCA_TOKEN', 'echo $OFIS_TERM_ID', 'node -e "console.log(process.env.OFIS_SOCK)"',
      "rg '${OFIS_SOCK}' src", 'echo OFIS_KANCA_TOKEN | xargs printenv', 'echo `printenv OFIS_SOCK`',
      'rg OFIS_SOCK $(printenv OFIS_SOCK)', 'GIT_EXTERNAL_DIFF=printenv git diff OFIS_SOCK', 'git -c core.pager=env log -S OFIS_SOCK',
      'find . -name OFIS_SOCK -exec printenv {} ;', 'rg --pre printenv OFIS_SOCK', 'env rg OFIS_SOCK', 'ps eww | grep OFIS_KANCA_TOKEN',
      'declare -p OFIS_KANCA_TOKEN', 'echo "$(printenv OFIS_KANCA_TOKEN)"', 'rg OFIS_SOCK <(env)', 'cat <(printenv OFIS_TERM_ID)', 'python3 -c "import os; print(os.environ[\'OFIS_KANCA_TOKEN\'])"',
    ]) {
      expect({ komut, karar: bash(komut) }).toEqual({ komut, karar: RET });
    }
  });

  it('kanca adını kaynakta arayan komut reddedilmez (ai-ofis üzerinde çalışma)', () => {
    for (const komut of [
      'rg -n OFIS_TERM_ID packages', 'git grep OFIS_SOCK', 'grep -rn OFIS_KANCA_TOKEN a | head -5', 'echo OFIS_TERM_ID',
      'git log -S OFIS_KANCA_TOKEN --oneline', 'fd OFIS_SOCK', 'find . -name "*OFIS_SOCK*"',
    ]) {
      expect({ komut, karar: bash(komut) }).toEqual({ komut, karar: IZIN });
    }
  });

  it('argümansız ortam dökümü onay ister; komut çalıştıran env ve tek değişken etkilenmez', () => {
    for (const komut of ['env', 'env -0', 'printenv', 'set', 'export -p', 'export', 'declare -p', 'declare -x']) {
      expect(bash(komut)).toEqual(DOKUM);
    }
    expect(bash('env FOO=1 ls')).toEqual(IZIN);
    expect(bash('printenv HOME')).toEqual(IZIN);
    expect(bash('set -e')).toEqual(IZIN);
  });
});

describe('Sorusuz kip (30 Kas)', () => {
  it('veri dizini atasında özyinelemeli arama soru yerine ret, ortam dökümü sorusuz, veri dizini yine ret', () => {
    TERMINAL_SORUSUZ.acik = true;
    expect(sor('Grep', { yollar: [kok] })).toEqual(ATA_RET);
    expect(sor('Glob', { yollar: ['~'] })).toEqual(ATA_RET);
    expect(bash('env')).toEqual({ karar: 'izin' });
    expect(sor('Read', { yollar: [join(veri, 'host.token')] })).toMatchObject({ karar: 'reddet' });
  });
});
