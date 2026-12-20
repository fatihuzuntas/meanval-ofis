// Gerçek renderer derlemesi: iki tembel kökün (ana / ayrık terminal penceresi) CSS'i ön yükleme listesinde olmalı.
// Hata (4 Ara): main.tsx'teki `k ? import(A) : import(B)` küçültülünce tek `__vitePreload`a katlanıyor, yalnız
// Uygulama'nın bağımlılıkları kalıyordu; ayrık pencerede terminalPenceresi.css hiç yüklenmiyor, terminal görünmüyordu.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const yapilandirma = fileURLToPath(new URL('../../vite.config.ts', import.meta.url));
let cikti: string;
let onYuklenenler: string[];

beforeAll(async () => {
  cikti = mkdtempSync(join(tmpdir(), 'ofis-kok-css-'));
  await build({ configFile: yapilandirma, logLevel: 'silent', build: { outDir: cikti, emptyOutDir: true } });
  const varliklar = join(cikti, 'assets');
  const giris = readdirSync(varliklar).find((d) => /^index-.*\.js$/.test(d));
  if (giris === undefined) throw new Error('giriş parçası yok');
  const metin = readFileSync(join(varliklar, giris), 'utf8');
  // Vite'ın ön yükleme tablosu: m.f=["./A.js","./A.css",...]
  const tablo = /m\.f=(\[[^\]]*\])/.exec(metin);
  if (tablo?.[1] === undefined) throw new Error('ön yükleme tablosu yok');
  onYuklenenler = JSON.parse(tablo[1]) as string[];
}, 120_000);

afterAll(() => rmSync(cikti, { force: true, recursive: true }));

it('ayrık terminal penceresinin CSS parçası ön yükleniyor', () => {
  expect(onYuklenenler.some((d) => /^\.\/TerminalPenceresi-.*\.css$/.test(d))).toBe(true);
});

it('ana pencerenin CSS parçası ön yükleniyor', () => {
  expect(onYuklenenler.some((d) => /^\.\/Uygulama-.*\.css$/.test(d))).toBe(true);
});
