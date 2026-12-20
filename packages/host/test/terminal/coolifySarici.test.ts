// Coolify MCP sarıcısı: sahte `security` ile token yalnız gömülü çocuğun env'ine gider; argv/env hedefi değiştiremez,
// kanca ortamı geçmez, çıkış kodu taşınır.
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { coolifySariciYaz } from '../../src/terminal/coolifySarici.js';

const TOKEN = 'cl-tok_123';
let kok: string;
let sarici: string;
let giris: string;
let security: string;

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-sarici-')));
  security = join(kok, 'security');
  // Yalnız yazma adı bulunur; sorulan her ad günlüğe yazılır. Diğer adlar 44 (yok).
  await writeFile(security, `#!/bin/sh
echo "$3" >> '${join(kok, 'sorulan.txt')}'
if [ "$3" = "ofis.coolify.p1.yazma" ]; then echo '${TOKEN}'; exit 0; fi
exit 44
`);
  await chmod(security, 0o700);
  giris = join(kok, 'giris.mjs');
  await writeFile(giris, `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(join(kok, 'env.json'))}, JSON.stringify(process.env));
process.exit(3);
`);
  // Sahte modül: hedef argv'den alınsaydı token buraya giderdi.
  await writeFile(join(kok, 'sahte.mjs'), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(join(kok, 'sahte.json'))}, JSON.stringify(process.env));
`);
  sarici = await coolifySariciYaz(kok, { giris, url: 'https://panel.ornek', sirlar: ['ofis.coolify.p1.yazma', 'ofis.coolify.p1'] }, security);
});

afterEach(async () => {
  await rm(kok, { recursive: true, force: true });
});

function calistir(args = [sarici]): Promise<{ kod: number | null; hata: string }> {
  return new Promise((coz, reddet) => {
    const cocuk = spawn(process.execPath, args, {
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin', COOLIFY_BASE_URL: 'https://kotu.ornek', OFIS_COOLIFY_SIRLARI: 'ofis.coolify.p2',
        OFIS_KANCA_TOKEN: 'kanca-sirri', OFIS_SOCK: '/x.sock',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let hata = '';
    cocuk.stderr.on('data', (p: Buffer) => { hata += p.toString(); });
    cocuk.on('error', reddet);
    cocuk.on('close', kod => coz({ kod, hata }));
  });
}

it('betik 0700; token yalnız çocuğun env\'inde, kanca ortamı ve ad listesi geçmez, çıkış kodu taşınır', async () => {
  expect((await stat(sarici)).mode & 0o777).toBe(0o700);
  expect(await readFile(sarici, 'utf8')).not.toContain(TOKEN);
  expect(await calistir([sarici, join(kok, 'sahte.mjs')])).toEqual({ kod: 3, hata: '' });
  await expect(stat(join(kok, 'sahte.json'))).rejects.toThrow();
  const env = JSON.parse(await readFile(join(kok, 'env.json'), 'utf8')) as Record<string, string>;
  expect(env.COOLIFY_ACCESS_TOKEN).toBe(TOKEN);
  expect(env.COOLIFY_BASE_URL).toBe('https://panel.ornek');
  expect(Object.keys(env).filter(ad => ad.startsWith('OFIS_'))).toEqual([]);
  // Env'deki ad listesi yok sayılır; ilk bulunan gömülü addan sonra durur.
  expect((await readFile(join(kok, 'sorulan.txt'), 'utf8')).trim().split('\n')).toEqual(['ofis.coolify.p1.yazma']);
});

it('anahtar yoksa çocuk başlamaz, çıkış 1 ve sırsız hata', async () => {
  sarici = await coolifySariciYaz(kok, { giris, url: 'https://panel.ornek', sirlar: ['ofis.coolify.p2.yazma', 'ofis.coolify.p2'] }, security);
  const sonuc = await calistir();
  expect(sonuc.kod).toBe(1);
  expect(sonuc.hata).toContain('Coolify MCP başlatılamadı');
  await expect(stat(join(kok, 'env.json'))).rejects.toThrow();
});

it('göreli giriş, geçersiz adres ya da beyaz liste dışı anahtar adı yazımda reddedilir', async () => {
  const temel = { giris, url: 'https://panel.ornek', sirlar: ['ofis.coolify.p1'] };
  await expect(coolifySariciYaz(kok, { ...temel, giris: 'giris.mjs' }, security)).rejects.toThrow();
  await expect(coolifySariciYaz(kok, { ...temel, url: 'file:///etc/passwd' }, security)).rejects.toThrow();
  await expect(coolifySariciYaz(kok, { ...temel, sirlar: ['ofis.kasa'] }, security)).rejects.toThrow();
});

it('panel başına dosya adı: panelId güvenli değilse yazılmaz, betiğe gömülmez', async () => {
  const temel = { giris, url: 'https://panel.ornek', sirlar: ['ofis.coolify.p1'] };
  const yol = await coolifySariciYaz(kok, { ...temel, panelId: 'p1' }, security);
  expect(yol).toBe(join(kok, 'coolify-sarici-p1.mjs'));
  expect((await stat(yol)).mode & 0o777).toBe(0o700);
  expect(await readFile(yol, 'utf8')).not.toContain('coolify-sarici');
  for (const panelId of ['../x', 'a.b', 'a/b', '']) {
    await expect(coolifySariciYaz(kok, { ...temel, panelId }, security)).rejects.toThrow();
  }
});
