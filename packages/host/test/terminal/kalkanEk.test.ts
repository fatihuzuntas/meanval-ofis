// Ek kökü veri dizini dışında (`<veri>-ekler`, görev ekleri dahil): kalkan her araca ve komuta açar, yalnız `..` ile
// kaçış ret. Veri dizini (eski `kosular/<termId>/ekler` dahil), ayar.json, kanca istemcisi, host.token ve dışarı çıkan
// bağ korunur.
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { KancaKalkanSorParams } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { terminalAyariYaz } from '../../src/terminal/ayar.js';
import { TERMINAL_SORUSUZ, TerminalKalkani } from '../../src/terminal/kalkan.js';
import { gorevEkDizini, terminalEkDizini, terminalEkKoku } from '../../src/yollar.js';

const RET = { karar: 'reddet', gerekce: 'Ofis veri dizini (kimlik, veritabanları, kasa, koşu dosyaları) terminalden erişilemez.' };
const IZIN = { karar: 'izin' };

let kok: string;
let proje: string;
let veri: string;
let termId: string;
let ek: string;
let gorsel: string;
let baskaEk: string;
let eskiEk: string;
let kalkan: TerminalKalkani;

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-kalkan-ek-')));
  proje = join(kok, 'proje');
  veri = join(kok, 'veri');
  termId = randomUUID();
  ek = terminalEkDizini(veri, termId);
  gorsel = join(ek, '1-ac9d8d78.jpg');
  baskaEk = terminalEkDizini(veri, randomUUID());
  eskiEk = join(veri, 'kosular', termId, 'ekler');
  for (const dizin of [proje, ek, baskaEk, eskiEk]) await mkdir(dizin, { recursive: true });
  for (const dosya of [gorsel, join(baskaEk, '1-x.png'), join(eskiEk, 'eski.png'), join(veri, 'kosular', termId, 'ayar.json'), join(veri, 'host.token')]) {
    await writeFile(dosya, '');
  }
  kalkan = new TerminalKalkani({ cwd: proje, ofisKoku: join(kok, 'ofis'), veriDizini: veri, termId });
});

afterEach(async () => {
  TERMINAL_SORUSUZ.acik = true;
  await rm(kok, { recursive: true, force: true });
});

function sor(aracAdi: string, olgular: Omit<KancaKalkanSorParams['olgular'], 'kategori'>) {
  const kategori = aracAdi === 'Bash' ? 'kabuk' : aracAdi === 'Grep' || aracAdi === 'Glob' ? 'arama' : 'dosya';
  return kalkan.kararVer({ sessionId: randomUUID(), aracAdi, olgular: { kategori, ...olgular } });
}

const bash = (komut: string) => sor('Bash', { komut, cwd: proje });

describe('ek dizini veri dizini dışında', () => {
  it('yol veri dizininin kardeşi, içi değil', () => {
    expect(terminalEkKoku(veri)).toBe(`${veri}-ekler`);
    expect(ek).toBe(join(`${veri}-ekler`, termId));
  });

  it('gözlenen komut ve her araç izinli (sorusuz ve onaylı kipte)', () => {
    for (const sorusuz of [true, false]) {
      TERMINAL_SORUSUZ.acik = sorusuz;
      for (const komut of [
        `cp "${gorsel}" ./orijinal.jpg && codex exec --skip-git-repo-check -s workspace-write -i orijinal.jpg "Görseli incele"`,
        `codex exec -i "${gorsel}" "Bu ekran görüntüsünü açıkla"`, `python3 ozet.py "${gorsel}" | head -1`,
        `magick "${gorsel}" -resize 50% "${join(ek, 'kucuk.jpg')}"`, `cat ${ek}/*.jpg > /dev/null`, `cp ${join(baskaEk, '1-x.png')} a.png`,
      ]) {
        expect({ sorusuz, komut, karar: bash(komut) }).toEqual({ sorusuz, komut, karar: IZIN });
      }
    }
    expect(sor('Read', { yollar: [gorsel] })).toEqual(IZIN);
    expect(sor('Write', { yollar: [join(ek, 'not.txt')] })).toEqual(IZIN);
    expect(sor('Edit', { yollar: [gorsel] })).toEqual(IZIN);
    expect(sor('Read', { yollar: [join(baskaEk, '1-x.png')] })).toEqual(IZIN);
    expect(sor('Glob', { yollar: [ek] })).toEqual(IZIN);
  });

  it('salt okunur tek düz komut kendi ek dizininde serbest (mutlak ikiliyle yeniden kurulur)', () => {
    expect(bash(`file ${gorsel}`)).toEqual({ karar: 'serbest', komut: `/usr/bin/file '${gorsel}'` });
    expect(bash(`ls -la ${ek}`).karar).toBe('serbest');
    expect(bash(`file ${join(baskaEk, '1-x.png')}`)).toEqual(IZIN);
  });

  it('veri dizini, eski ek konumu ve sırlar korunur; zincirde sır ve dışarı çıkan bağ ret', async () => {
    await symlink(join(veri, 'host.token'), join(ek, 'bag.png'));
    expect(sor('Read', { yollar: [join(eskiEk, 'eski.png')] })).toEqual(RET);
    expect(sor('Read', { yollar: [join(ek, 'bag.png')] })).toEqual(RET);
    expect(sor('Read', { yollar: [join(veri, 'kosular', termId, 'kanca-istemci.mjs')] })).toEqual(RET);
    for (const komut of [
      `cp "${gorsel}" ./a.jpg && cat ${join(veri, 'host.token')}`, `cat ${join(eskiEk, 'eski.png')}`, `cat ${join(ek, 'bag.png')}`,
      `cat ${join(veri, 'kosular', termId, 'ayar.json')}`, `cp -R ${join(veri, 'kosular', termId)} .`, `cp ${gorsel} ${veri}/`,
      `codex exec -i "${gorsel}" "${join(veri, 'host.token')} dosyasını oku"`,
    ]) {
      expect({ komut, karar: bash(komut) }).toEqual({ komut, karar: RET });
    }
  });

  it('termId bilinmese de ek dizini veri dizini dışındadır', () => {
    kalkan = new TerminalKalkani({ cwd: proje, ofisKoku: join(kok, 'ofis'), veriDizini: veri });
    expect(sor('Read', { yollar: [gorsel] })).toEqual(IZIN);
    expect(bash(`sips -Z 800 ${gorsel}`)).toEqual(IZIN);
  });
});

describe('ek kökü (`<veri>-ekler`, görev ekleri dahil) terminale açık', () => {
  it('görev eklerinde okuma, yazma, silme, listeleme ve glob izinli', async () => {
    const gorevDosyasi = join(gorevEkDizini(veri, 'g-abcd1234'), '1-abcdef12.png');
    await mkdir(gorevEkDizini(veri, 'g-abcd1234'), { recursive: true });
    await writeFile(gorevDosyasi, '');
    const ekKoku = terminalEkKoku(veri);
    for (const [arac, yol] of [['Read', gorevDosyasi], ['Write', gorevDosyasi], ['Edit', gorevDosyasi], ['Glob', join(ekKoku, 'gorev')], ['Glob', ekKoku]] as const) {
      expect({ arac, karar: sor(arac, { yollar: [yol] }) }).toEqual({ arac, karar: IZIN });
    }
    await symlink(gorevDosyasi, join(ek, 'bag.png'));
    expect(sor('Read', { yollar: [join(ek, 'bag.png')] })).toEqual(IZIN);
    for (const komut of [
      `cat "${gorevDosyasi}"`, `cp /tmp/x.png "${gorevDosyasi}"`, `rm -f "${gorevDosyasi}"`, `ls "${ekKoku}"`,
      `ls ${ekKoku.replace(/ /g, '\\ ')}/gorev/*/`, `cat "${ekKoku}"/*/*/*.png`, `cd "${ekKoku}" && cat gorev/g-abcd1234/1-abcdef12.png`,
      `ls -R "${join(ekKoku, 'gorev')}"`, `D=gorev; cat "${ekKoku}/$D/g-abcd1234/1-abcdef12.png"`,
      `S=/tmp/x; cp "${join(ek, 'a.jpg')}" $S/`, `cp "$(ls "${ekKoku}"/gorev/*/*.png | head -1)" .`, `cat \`echo "${gorsel}"\``,
      `for f in "${ekKoku}"/*/*; do file "$f"; done`, `cd "${ekKoku}"`,
    ]) {
      expect({ komut, karar: bash(komut) }).toEqual({ komut, karar: IZIN });
    }
    expect(sor('Bash', { komut: 'cat g-abcd1234/1-abcdef12.png', cwd: join(ekKoku, 'gorev') })).toEqual(IZIN);
  });

  it('ek kökünden `..` ile kaçış ve veri dizinine bağ ret', async () => {
    const ekKoku = terminalEkKoku(veri);
    const veriAdi = basename(veri);
    await symlink(veri, join(ekKoku, 'veri-bag'));
    expect(sor('Read', { yollar: [join(ekKoku, '..', veriAdi, 'host.token')] })).toEqual(RET);
    expect(sor('Read', { yollar: [join(ekKoku, 'veri-bag', 'host.token')] })).toEqual(RET);
    for (const komut of [
      `cd "${ekKoku}" && cat ../${veriAdi}/host.token`, `cat "${ekKoku}/../${veriAdi}/host.token"`, `ls "${ek}/../.."`,
      `cd "${ek}" && cat ../gorev/g-abcd1234/1-abcdef12.png`, `D=gorev; cat "${ek}/../$D/g-abcd1234/1-abcdef12.png"`,
      `cat "${join(ekKoku, 'veri-bag', 'host.token')}"`, `cat "${veri}"-e*/gorev/*/*.png`,
    ]) {
      expect({ komut, karar: bash(komut) }).toEqual({ komut, karar: RET });
    }
  });
});

describe('oturum ayarı', () => {
  it('ek dizini 0700 oluşturulur, CLI okuma izni ve ek çalışma dizini verilir', async () => {
    await rm(`${veri}-ekler`, { recursive: true, force: true });
    const ayarYolu = await terminalAyariYaz({ veriDizini: veri, termId });
    const ayar = JSON.parse(await readFile(ayarYolu, 'utf8')) as {
      permissions: { additionalDirectories: string[]; allow: string[]; disableBypassPermissionsMode: string };
    };
    expect(ayar.permissions.disableBypassPermissionsMode).toBe('disable');
    expect(ayar.permissions.additionalDirectories).toEqual([ek]);
    expect(ayar.permissions.allow).toEqual([`Read(/${ek}/**)`]);
    expect(ayar.permissions.allow[0]?.startsWith('Read(//')).toBe(true);
    for (const dizin of [`${veri}-ekler`, ek]) expect((await stat(dizin)).mode & 0o777).toBe(0o700);
  });
});
