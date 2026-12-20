// Tur 4 bulgu 1: host.pid'e SIGTERM ve çıkış beklemesi; bozuk/bayat pid'e sinyal gitmez.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostuDurdur, pidCoz } from '../src/main/hostDurdurucu.js';

let dizin: string;
let pidYolu: string;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ofis-durdur-'));
  pidYolu = join(dizin, 'host.pid');
});

afterEach(async () => {
  await rm(dizin, { recursive: true, force: true });
});

describe('pidCoz', () => {
  it('yalnız host.pid biçimini kabul eder; 1 ve kendi pid reddedilir', () => {
    expect(pidCoz('1234\n')).toBe(1234);
    expect(pidCoz('1234')).toBe(1234);
    expect(pidCoz('1\n')).toBeNull();
    expect(pidCoz(`${process.pid}\n`)).toBeNull();
    expect(pidCoz('12a\n')).toBeNull();
    expect(pidCoz('-5\n')).toBeNull();
    expect(pidCoz('')).toBeNull();
  });
});

describe('hostuDurdur', () => {
  it('canlı sürece SIGTERM gönderir ve çıkışını bekler', async () => {
    const cocuk = spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>process.exit(0));setInterval(()=>{},1000)'], {
      stdio: 'ignore',
    });
    await new Promise((coz) => cocuk.once('spawn', coz));
    const cikis = new Promise((coz) => cocuk.once('exit', (_kod, sinyal) => coz(sinyal ?? 'kod')));
    await writeFile(pidYolu, `${cocuk.pid}\n`);
    expect(await hostuDurdur({ pidYolu, aralikMs: 20, beklemeMs: 5000 })).toBe(true);
    await cikis;
  });

  it('pid dosyası yoksa ya da bozuksa sinyal göndermez', async () => {
    const sinyal = vi.fn();
    expect(await hostuDurdur({ pidYolu, sinyal })).toBe(false);
    await writeFile(pidYolu, 'bozuk\n');
    expect(await hostuDurdur({ pidYolu, sinyal })).toBe(false);
    expect(sinyal).not.toHaveBeenCalled();
  });

  it('süreç zaten yoksa true; süre içinde çıkmazsa false', async () => {
    await writeFile(pidYolu, '424242\n');
    const yok = Object.assign(new Error('yok'), { code: 'ESRCH' });
    expect(await hostuDurdur({ pidYolu, sinyal: () => { throw yok; } })).toBe(true);
    const sinyal = vi.fn();
    expect(await hostuDurdur({ pidYolu, sinyal, beklemeMs: 30, aralikMs: 10 })).toBe(false);
    expect(sinyal).toHaveBeenCalledWith(424242, 'SIGTERM');
  });
});
