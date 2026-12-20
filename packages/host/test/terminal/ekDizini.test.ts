// Terminal ek kökü (`<veri>-ekler`) ajanın yazabildiği yerde: bağ, dosya ve kapalı izinle bozulursa host onarır;
// ekleme ve silme bağa dönmüş kökü izleyip veri dizinine sapmaz; kök kurulamazsa terminal eksiz açılır.
import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalAyariYaz } from '../../src/terminal/ayar.js';
import { silinecekDizinler, terminalEkBagla } from '../../src/terminal/ekDizini.js';
import { terminalEkDizini, terminalEkKoku } from '../../src/yollar.js';

let kok: string;
let veri: string;
let ekKoku: string;
let termId: string;
let ek: string;

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-ek-dizini-')));
  veri = join(kok, 'veri');
  await mkdir(veri, { recursive: true });
  await writeFile(join(veri, 'host.token'), 'gizli');
  ekKoku = terminalEkKoku(veri);
  termId = randomUUID();
  ek = terminalEkDizini(veri, termId);
});

afterEach(async () => {
  await chmod(kok, 0o700).catch(() => undefined);
  await rm(kok, { recursive: true, force: true });
});

async function ekIzni(): Promise<string[]> {
  const ayar = JSON.parse(await readFile(await terminalAyariYaz({ veriDizini: veri, termId }), 'utf8')) as {
    permissions: { additionalDirectories: string[] };
  };
  return ayar.permissions.additionalDirectories;
}

async function saglamKok(): Promise<void> {
  const bilgi = await lstat(ekKoku);
  expect(bilgi.isDirectory()).toBe(true);
  expect(bilgi.mode & 0o777).toBe(0o700);
}

describe('ek kökü kendini onarır', () => {
  it('kök dosyayla değiştirilmişse kaldırılır, 0700 dizin kurulur', async () => {
    await writeFile(ekKoku, 'x');
    expect(await ekIzni()).toEqual([ek]);
    await saglamKok();
  });

  it('kök veri dizinine bağ yapılmışsa bağ izlenmeden kaldırılır; veri dizinine dokunulmaz', async () => {
    await symlink(veri, ekKoku);
    expect(await ekIzni()).toEqual([ek]);
    await saglamKok();
    expect((await readdir(veri)).sort()).toEqual(['host.token', 'kosular']);
    expect(await readFile(join(veri, 'host.token'), 'utf8')).toBe('gizli');
  });

  it('erişimi kapatılmış kök (chmod 000) ve bağa dönmüş terminal dizini onarılır', async () => {
    await mkdir(ekKoku, { mode: 0o700 });
    await chmod(ekKoku, 0o000);
    expect(await ekIzni()).toEqual([ek]);
    await saglamKok();
    await rm(ek, { recursive: true });
    await symlink(veri, ek);
    expect(await ekIzni()).toEqual([ek]);
    expect((await lstat(ek)).isDirectory()).toBe(true);
  });

  it('kök kurulamazsa terminal ayarı eksiz yazılır ve tek satır log düşer', async () => {
    await chmod(kok, 0o500);
    const log = vi.fn();
    const ayar = JSON.parse(await readFile(await terminalAyariYaz({ veriDizini: veri, termId, log }), 'utf8')) as {
      permissions: { additionalDirectories: string[]; allow: string[] };
    };
    expect(ayar.permissions.additionalDirectories).toEqual([]);
    expect(ayar.permissions.allow).toEqual([]);
    expect(log).toHaveBeenCalledWith('terminal: ek dizini hazırlanamadı, ekler kapalı');
  });
});

describe('açık terminalde ekleme ve silme bağı izlemez', () => {
  it('ekleme öncesi bağa dönmüş kök onarılır; bağlama veri dizinine gitmez', async () => {
    await terminalAyariYaz({ veriDizini: veri, termId });
    await rm(ekKoku, { recursive: true });
    await symlink(veri, ekKoku);
    const bagla = vi.fn(async (_id: string, dizin: string) => {
      const yol = join(dizin, '1-a.png');
      await writeFile(yol, 'png');
      return yol;
    });
    expect(await terminalEkBagla(bagla, 'e1', ek)).toBe(join(ek, '1-a.png'));
    await saglamKok();
    expect(await realpath(join(ek, '1-a.png'))).toBe(join(ekKoku, termId, '1-a.png'));
    expect((await readdir(veri)).includes(termId)).toBe(false);
  });

  it('kök hazırlanamazsa ekleme ek_gecersiz ile düşer', async () => {
    await chmod(kok, 0o500);
    const bagla = vi.fn(async () => 'x');
    await expect(terminalEkBagla(bagla, 'e1', ek)).rejects.toMatchObject({ kod: 'ek_gecersiz' });
    expect(bagla).not.toHaveBeenCalled();
  });

  it('kök bağsa ek dizini silinecekler listesine girmez; gerçek dizin ya da yoksa girer', async () => {
    const ayar = join(veri, 'kosular', termId);
    expect(silinecekDizinler(ayar, ek)).toEqual([ayar, ek]);
    await mkdir(ekKoku);
    expect(silinecekDizinler(ayar, ek)).toEqual([ayar, ek]);
    await rm(ekKoku, { recursive: true });
    await symlink(veri, ekKoku);
    expect(silinecekDizinler(ayar, ek)).toEqual([ayar]);
    expect((await stat(veri)).isDirectory()).toBe(true);
  });
});
