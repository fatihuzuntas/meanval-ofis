import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import {
  SHOWCASE_DEFTER_ANAHTARI, SHOWCASE_OKUMA_ANAHTARI, SHOWCASE_YAZMA_ANAHTARI, ShowcaseKeychain, ShowcaseKeychainHatasi,
} from '../../src/showcase/anahtar.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn((_bin: string, args: string[]) =>
  args[2]?.startsWith('ofis.dev.') ? { status: 44, stdout: '' } : { status: 0, stdout: 'kurulu-sir\n' }) }));

it('geliştirme Keychain’de ayrı adları okur; sırrı yoksa kurulu uygulamaya düşmez', () => {
  const dev = new ShowcaseKeychain(true);
  expect(dev.oku(SHOWCASE_OKUMA_ANAHTARI)).toBeNull();
  expect(dev.oku(SHOWCASE_YAZMA_ANAHTARI)).toBeNull();
  const kurulu = new ShowcaseKeychain(false);
  expect(kurulu.oku(SHOWCASE_YAZMA_ANAHTARI)).toBe('kurulu-sir');
  expect(vi.mocked(spawnSync).mock.calls.map(c => c[1]?.[2])).toEqual([
    'ofis.dev.showcase.okuma', 'ofis.dev.showcase.yazma', 'ofis.showcase.yazma',
  ]);
});

it('yalnız "kayıt yok" (44) null; kilitli Keychain ya da zaman aşımı okunamadı hatasıdır, çıktı taşımaz', () => {
  const durumlar: (number | null)[] = [44, 51, null, 36];
  let sira = 0;
  const k = new ShowcaseKeychain(false, () => {
    const status = durumlar[sira++];
    return { status: status === undefined ? 0 : status, stdout: 'gizli-cikti' };
  });
  expect(k.oku(SHOWCASE_DEFTER_ANAHTARI)).toBeNull();
  for (let i = 0; i < 3; i += 1) {
    const hata = (() => { try { k.oku(SHOWCASE_DEFTER_ANAHTARI); return null; } catch (e) { return e; } })();
    expect(hata).toBeInstanceOf(ShowcaseKeychainHatasi);
    expect(String(hata)).not.toContain('gizli-cikti');
  }
});
