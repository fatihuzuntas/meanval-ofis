import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  KancaTokenDeposu, TOKEN_DOSYASI, tokenEsit, tokenOku, tokenOlustur, tokenSil, tokenUret, tokenYaz,
} from '../src/ipc/token.js';

let dizin: string;
beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'oh-'));
});
afterEach(async () => {
  await rm(dizin, { recursive: true, force: true });
});

describe('host.token', () => {
  it('32 bayt hex üretir, 0600 yazar, geçici dosya bırakmaz', async () => {
    const token = await tokenUret(dizin);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const bilgi = await stat(join(dizin, TOKEN_DOSYASI));
    expect(bilgi.mode & 0o777).toBe(0o600);
    expect(await tokenOku(dizin)).toBe(token);
    expect(await readdir(dizin)).toEqual([TOKEN_DOSYASI]);
  });

  it('her açılışta yeni token üretir ve atomik olarak değiştirir', async () => {
    const a = await tokenUret(dizin);
    const b = await tokenUret(dizin);
    expect(a).not.toBe(b);
    expect(await tokenOku(dizin)).toBe(b);
    expect((await stat(join(dizin, TOKEN_DOSYASI))).mode & 0o777).toBe(0o600);
  });

  it('sabit zamanlı karşılaştırma: doğru, yanlış, farklı uzunluk, tür dışı', () => {
    const t = 'a'.repeat(64);
    expect(tokenEsit(t, t)).toBe(true);
    expect(tokenEsit(t, 'b'.repeat(64))).toBe(false);
    expect(tokenEsit(t, 'a')).toBe(false);
    expect(tokenEsit(t, undefined)).toBe(false);
    expect(tokenEsit(t, 42)).toBe(false);
    expect(tokenEsit('', '')).toBe(false);
  });

  it('tokenSil yalnız kendi token’ını siler', async () => {
    const a = await tokenUret(dizin);
    await tokenSil(dizin, 'baska');
    expect(await tokenOku(dizin)).toBe(a);
    await tokenSil(dizin, a);
    expect(await readdir(dizin)).toEqual([]);
  });
});

describe('token üretim sırası ve kanca token’ları', () => {
  it('tokenOlustur diske yazmaz; tokenYaz 0600 yazar', async () => {
    const t = tokenOlustur();
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    expect(await readdir(dizin)).toEqual([]);
    await tokenYaz(dizin, t);
    expect(await tokenOku(dizin)).toBe(t);
    expect((await stat(join(dizin, TOKEN_DOSYASI))).mode & 0o777).toBe(0o600);
  });

  it('kanca token’ı koşuya bağlıdır, süresi dolar, iptal edilir', () => {
    let saat = 0;
    const depo = new KancaTokenDeposu(() => saat);
    const a = depo.uret('kosu-a', 100);
    const b = depo.uret('kosu-b', 1000);
    expect(depo.dogrula(a)).toBe('kosu-a');
    expect(depo.dogrula(a)).toBe('kosu-a'); // aynı koşuda birden çok push
    expect(depo.dogrula(b)).toBe('kosu-b');
    expect(depo.dogrula('0'.repeat(64))).toBeNull();
    expect(depo.dogrula(undefined)).toBeNull();
    saat = 100;
    expect(depo.dogrula(a)).toBeNull();
    depo.iptal('kosu-b');
    expect(depo.dogrula(b)).toBeNull();
    expect(depo.sayi).toBe(0);
    expect(() => depo.uret('', 10)).toThrow();
    expect(() => depo.uret('k', 0)).toThrow();
  });
});
