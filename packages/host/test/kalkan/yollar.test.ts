import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ofisKartiYazimi } from '../../src/kalkan/yollar.js';

let kok: string;
let ofis: string;
let proje: string;

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-yollar-')));
  ofis = join(kok, 'ofis');
  proje = join(kok, 'proje');
  await mkdir(join(ofis, 'calisanlar', 'c1'), { recursive: true });
  await mkdir(join(proje, 'teslim'), { recursive: true });
  await writeFile(join(ofis, 'calisanlar', 'c1', 'CLAUDE.md'), 'rol');
  await writeFile(join(proje, 'CLAUDE.md'), 'proje');
  await writeFile(join(proje, 'teslim', 'CLAUDE.md'), 'yeni');
});

afterEach(async () => {
  await rm(kok, { recursive: true, force: true });
});

const bash = (command: string) => ofisKartiYazimi({ ad: 'Bash', girdi: { command } }, proje, ofis);

describe('ofisKartiYazimi', () => {
  it('cd sonrası bağıl kart yazımını yeni dizine göre çözer', () => {
    expect(bash('echo x > CLAUDE.md')).toBe(false);
    expect(bash(`cd ${ofis}/calisanlar/c1 && echo x > CLAUDE.md`)).toBe(true);
    expect(bash('cd ../ofis/calisanlar && cd c1; touch claude.md')).toBe(true);
    expect(bash(`bash -c "cd ${ofis}/calisanlar/c1 && tee CLAUDE.md"`)).toBe(true);
    expect(bash(`cd ${ofis}/calisanlar/c1 && echo x > notlar.md`)).toBe(false);
  });

  it('dizine kopyalamada klasördeki asıl dosyayı denetler', () => {
    expect(bash(`cp CLAUDE.md ${ofis}/calisanlar/c1`)).toBe(true);
    expect(bash(`mv teslim/CLAUDE.md ${ofis}/calisanlar/c1/`)).toBe(true);
    expect(bash(`cp -R teslim/ ${ofis}/calisanlar/c1`)).toBe(true);
    expect(bash(`cp notlar.md ${ofis}/calisanlar/c1`)).toBe(false);
  });
});
