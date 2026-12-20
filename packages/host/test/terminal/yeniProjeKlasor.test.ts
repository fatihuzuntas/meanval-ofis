// Yeni proje klasör kuralları: harf duyarsız çakışma, korunan kökler (veri, <veri>-ekler, kişisel kök; atası dahil)
// ve onay sonrası son bileşenin özyinelemesiz açılışı (araya konan bağın hedefine dokunulmaz).
import { lstatSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TERMINAL_HATA_KODLARI as K, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { yeniProjeKlasoruAc, yeniProjeKlasoruIncele } from '../../src/terminal/yeniProjeKlasor.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

let kok: string;
let projeKoku: string;

function veri(ek: { projeler?: Record<string, unknown>; kisiselKoku?: string } = {}): Promise<OfisYaml> {
  return ofisYaml(kok, {
    ofis: { ad: 'Test', projeKoku, ...(ek.kisiselKoku === undefined ? {} : { kisiselKoku: ek.kisiselKoku }) },
    ...(ek.projeler === undefined ? {} : { projeler: ek.projeler }),
  });
}

function hata(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  return 'hata yok';
}

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ypk-')));
  projeKoku = join(kok, 'projelerim');
  await mkdir(projeKoku, { recursive: true });
});

afterEach(async () => {
  await rm(kok, { recursive: true, force: true });
});

describe('yeniProjeKlasoruIncele korunan kökler ve çakışma (B7)', () => {
  const sec = () => ({ ev: join(kok, 'ev'), veriDizini: join(kok, 'veri'), ofisYamlYolu: join(kok, 'ofis.yaml') });

  it('başka projenin klasörü yalnız harf büyüklüğü farklı olsa da reddedilir', async () => {
    await mkdir(join(projeKoku, 'AcmeSite'));
    const v = await veri({ projeler: { acme: { kurum: 'meanval', yol: join(projeKoku, 'AcmeSite') } } });
    expect(hata(() => yeniProjeKlasoruIncele('acmesite', v, sec()))).toBe(K.hedefGecersiz);
    expect(hata(() => yeniProjeKlasoruIncele('baska', v, sec()))).toBe('hata yok');
  });

  it('veri dizini, onun atası, <veri>-ekler ve kişisel kök proje klasörü olamaz', async () => {
    const v = await veri({ kisiselKoku: join(projeKoku, 'ozel') });
    const ic = { ...sec(), veriDizini: join(projeKoku, 'ata', 'veri') };
    expect(hata(() => yeniProjeKlasoruIncele('ata', v, ic))).toBe(K.hedefGecersiz);
    const kardes = { ...sec(), veriDizini: join(projeKoku, 'v') };
    expect(hata(() => yeniProjeKlasoruIncele('v', v, kardes))).toBe(K.hedefGecersiz);
    expect(hata(() => yeniProjeKlasoruIncele('v-ekler', v, kardes))).toBe(K.hedefGecersiz);
    expect(hata(() => yeniProjeKlasoruIncele('ozel', v, sec()))).toBe(K.hedefGecersiz);
    expect(hata(() => yeniProjeKlasoruIncele('Ozel', v, sec()))).toBe(K.hedefGecersiz);
    expect(hata(() => yeniProjeKlasoruIncele('serbest', v, sec()))).toBe('hata yok');
  });
});

describe('yeniProjeKlasoruAc (B6 TOCTOU)', () => {
  it('ataları açar, son bileşeni 0700 açar', async () => {
    const hedef = join(projeKoku, 'alt', 'yeni');
    await yeniProjeKlasoruAc(hedef);
    expect((await stat(hedef)).isDirectory()).toBe(true);
  });

  it('araya sembolik bağ konduysa EEXIST verir; bağ ve hedefi değişmez', async () => {
    const dis = join(kok, 'dis');
    await mkdir(dis, { mode: 0o755 });
    const hedef = join(projeKoku, 'bagli');
    await symlink(dis, hedef);
    await expect(yeniProjeKlasoruAc(hedef)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(lstatSync(hedef).isSymbolicLink()).toBe(true);
    expect((await stat(dis)).mode & 0o777).toBe(0o755);
  });
});
