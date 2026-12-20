import { mkdir, mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gitEtkinligi } from '../../src/yasam/git.js';

let kok: string;
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'yasam-git-')); });
afterEach(async () => { await rm(kok, { recursive: true, force: true }); });

it('yalnız S4 salt-okuma ref sorgusunu çalıştırıp epoch değerini ayrıştırır', async () => {
  const calistir = vi.fn(async () => ({ kod: 0, cikti: '1700000000\n' }));
  expect(await gitEtkinligi(kok, calistir)).toEqual({ gitYok: false, sonCommit: 1700000000000, degisim: null });
  expect(calistir).toHaveBeenCalledTimes(1);
  expect(calistir).toHaveBeenCalledWith('/usr/bin/git', expect.arrayContaining([
    '--no-pager', 'core.hooksPath=/dev/null', 'core.fsmonitor=false', 'protocol.allow=never',
    'for-each-ref', '--sort=-committerdate', '--count=1', '--format=%(committerdate:unix)', 'refs/heads',
  ]), expect.stringContaining('yasam-git-'));
});

it('Git yoksa kök/src mtime kullanır; Git hatası mevcut depoda öneri girdisine dönüşmez', async () => {
  const src = join(kok, 'src');
  await mkdir(src);
  await utimes(kok, 100, 100);
  await utimes(src, 200, 200);
  const calistir = vi.fn(async () => ({ kod: 128, cikti: '' }));
  expect(await gitEtkinligi(kok, calistir)).toEqual({ gitYok: true, sonCommit: null, degisim: 200000 });
  await mkdir(join(kok, '.git'));
  expect(await gitEtkinligi(kok, calistir)).toBeNull();
});
