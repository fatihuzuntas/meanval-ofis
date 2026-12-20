// host.log döndürme (10 MiB eşiği): sınırı aşan log host.log.1'e taşınır, eskisi silinir; hata sessiz.
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HOST_LOG_AZAMI_BAYT, hostLogDondur } from '../src/main/hostBaslatici.js';

let dizin: string;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'hlog-'));
});

afterEach(async () => {
  await rm(dizin, { recursive: true, force: true });
});

describe('hostLogDondur', () => {
  it('varsayılan sınır 10 MiB ve sınır altındaki dosyaya dokunmaz', async () => {
    expect(HOST_LOG_AZAMI_BAYT).toBe(10 * 1024 * 1024);
    const yol = join(dizin, 'host.log');
    await writeFile(yol, 'x'.repeat(100));
    await hostLogDondur(yol, 100);
    expect(await readFile(yol, 'utf8')).toHaveLength(100);
    await expect(stat(`${yol}.1`)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('sınırı aşan dosyayı host.log.1 olarak taşır ve eski host.log.1 dosyasını değiştirir', async () => {
    const yol = join(dizin, 'host.log');
    await writeFile(`${yol}.1`, 'eski-yedek');
    await writeFile(yol, 'y'.repeat(101));
    await hostLogDondur(yol, 100);
    await expect(stat(yol)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(`${yol}.1`, 'utf8')).toBe('y'.repeat(101));
  });

  it('eşzamanlı iki başlatma tek döndürme yapar (tek uçuş): eski log .1 üstüne yeni logla ezilmez', async () => {
    const yol = join(dizin, 'host.log');
    await writeFile(yol, 'b'.repeat(101));
    const birinci = hostLogDondur(yol, 100);
    const ikinci = hostLogDondur(yol, 100);
    expect(ikinci).toBe(birinci);
    // Birinci sürerken yeni host küçük bir log açmış olsun; ikinci çağrı onu taşımamalı.
    await Promise.all([birinci, ikinci]);
    await writeFile(yol, 'yeni');
    expect(await readFile(`${yol}.1`, 'utf8')).toBe('b'.repeat(101));
    expect(await readFile(yol, 'utf8')).toBe('yeni');
  });

  it('dosya yoksa ya da yol dizinse sessizce döner', async () => {
    await expect(hostLogDondur(join(dizin, 'yok.log'), 100)).resolves.toBeUndefined();
    await expect(hostLogDondur(dizin, 0)).resolves.toBeUndefined();
  });
});
