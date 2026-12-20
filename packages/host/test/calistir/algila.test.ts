import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CalistirProfiliSemasi, type CalistirProfili } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { profilleriAlgila, profilleriBirlestir } from '../../src/calistir/algila.js';
import { composeDosyasiSec, composePortlari } from '../../src/calistir/compose.js';

const DEPOLAR = fileURLToPath(new URL('./fixtures/depolar/', import.meta.url));
const gecici: string[] = [];
afterEach(async () => {
  for (const d of gecici.splice(0)) await rm(d, { recursive: true, force: true });
});
async function geciciDizin(dosyalar: Record<string, string>): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'calistir-algila-'));
  gecici.push(d);
  for (const [ad, icerik] of Object.entries(dosyalar)) await writeFile(join(d, ad), icerik);
  return d;
}
const bul = (p: readonly CalistirProfili[], id: string): CalistirProfili | undefined => p.find(x => x.id === id);

describe('profil algılama (plan §5.1)', () => {
  it('next: pnpm kilidinden pnpm, dev → 3000, -p bayrağı', async () => {
    const a = await profilleriAlgila(join(DEPOLAR, 'next'));
    expect(a.paketYoneticisi).toBe('pnpm');
    expect(a.profiller.map(p => p.id)).toEqual(['dev']);
    expect(bul(a.profiller, 'dev')).toMatchObject({ komut: 'pnpm run dev', port: { tercih: 3000, arg: '-p' }, kaynak: 'otomatik' });
    for (const p of a.profiller) expect(CalistirProfiliSemasi.safeParse(p).success).toBe(true);
  });

  it('vite: npm, dev 5173 --port ve üretim önizleme 4173', async () => {
    const a = await profilleriAlgila(join(DEPOLAR, 'vite'));
    expect(a.paketYoneticisi).toBe('npm');
    expect(bul(a.profiller, 'dev')).toMatchObject({ komut: 'npm run dev', port: { tercih: 5173, arg: '--port' }, hazir: { http: '/' } });
    expect(bul(a.profiller, 'onizleme')).toMatchObject({ komut: 'npm run build && npm run preview', port: { tercih: 4173 } });
  });

  it('express: yarn, yalnız start → 3000 PORT ile', async () => {
    const a = await profilleriAlgila(join(DEPOLAR, 'express'));
    expect(a.paketYoneticisi).toBe('yarn');
    expect(a.profiller).toHaveLength(1);
    expect(a.profiller[0]).toMatchObject({ id: 'start', komut: 'yarn run start', port: { tercih: 3000, env: 'PORT' } });
    expect(a.profiller[0]?.port?.arg).toBeUndefined();
  });

  it('docker: geliştirme compose dosyası öncelikli, portlar sabit', async () => {
    const a = await profilleriAlgila(join(DEPOLAR, 'docker'));
    expect(a.paketYoneticisi).toBeNull();
    expect(a.profiller).toHaveLength(1);
    expect(a.profiller[0]).toMatchObject({
      id: 'docker', tur: 'docker-compose', komut: 'docker compose -f compose.dev.yml up', port: { tercih: 8081, sabit: true },
    });
    expect(await composePortlari(join(DEPOLAR, 'docker', 'compose.dev.yml'))).toEqual([8081, 8443]);
    expect(composeDosyasiSec(['docker-compose.yml', 'compose.dev.yml'])).toBe('compose.dev.yml');
    expect(composeDosyasiSec(['README.md'])).toBeNull();
  });

  it('monorepo: kökte "Tümü", bir seviye çalışma alanları önekli kimliklerle', async () => {
    const a = await profilleriAlgila(join(DEPOLAR, 'monorepo'));
    expect(a.paketYoneticisi).toBe('pnpm');
    const idler = a.profiller.map(p => p.id);
    expect(idler).toEqual(expect.arrayContaining(['tumu', 'apps-web-dev', 'apps-api-nest', 'packages-ui-storybook', 'packages-ui-onizleme']));
    expect(idler).not.toContain('apps-api-start');
    expect(bul(a.profiller, 'tumu')).toMatchObject({ komut: 'pnpm run dev' });
    expect(bul(a.profiller, 'tumu')?.port).toBeUndefined();
    expect(bul(a.profiller, 'apps-web-dev')).toMatchObject({ cwd: 'apps/web', komut: 'pnpm run dev', port: { tercih: 3000 } });
    expect(bul(a.profiller, 'apps-api-nest')).toMatchObject({ komut: 'pnpm run start:dev', port: { tercih: 3000 } });
    expect(new Set(idler).size).toBe(idler.length);
  });

  it('bun kilidi: npm e düşer ve uyarı verir; yalnız Dockerfile → Docker imajı', async () => {
    const bun = await geciciDizin({ 'bun.lockb': '', 'package.json': JSON.stringify({ scripts: { dev: 'astro dev' }, dependencies: { astro: '5' } }) });
    const a = await profilleriAlgila(bun);
    expect(a.paketYoneticisi).toBe('npm');
    expect(a.uyarilar.join(' ')).toContain('bun kurulu değil');
    expect(bul(a.profiller, 'dev')).toMatchObject({ ad: 'Astro', port: { tercih: 4321 } });

    const dk = await geciciDizin({ Dockerfile: 'FROM nginx\n' });
    const b = await profilleriAlgila(dk);
    expect(b.profiller).toHaveLength(1);
    expect(b.profiller[0]).toMatchObject({ id: 'docker-imaj', tur: 'docker-imaj' });
    expect(b.profiller[0]?.komut).toContain('{PORT}:80');
    expect(b.profiller[0]?.komut).toContain('ofis-yerel-docker-imaj');
  });

  it('electron / expo / storybook ve bozuk package.json', async () => {
    const el = await geciciDizin({ 'package.json': JSON.stringify({ scripts: { dev: 'electron-vite dev', storybook: 'sb' }, devDependencies: { 'electron-vite': '1' } }) });
    const a = await profilleriAlgila(el);
    expect(bul(a.profiller, 'electron')?.port).toBeUndefined();
    expect(bul(a.profiller, 'storybook')).toMatchObject({ port: { tercih: 6006 } });
    const ex = await geciciDizin({ 'package.json': JSON.stringify({ scripts: { start: 'expo start' }, dependencies: { expo: '50' } }) });
    expect((await profilleriAlgila(ex)).profiller.map(p => [p.id, p.port?.tercih])).toEqual([['expo', 8081]]);
    const bozuk = await geciciDizin({ 'package.json': '{bozuk' });
    expect((await profilleriAlgila(bozuk)).profiller).toEqual([]);
  });

  it('elle profil aynı kimliği ezer, yeni profil ekler', () => {
    const oto: CalistirProfili[] = [{ id: 'dev', ad: 'Vite', komut: 'npm run dev', kaynak: 'otomatik', tur: 'betik' }];
    const elle: CalistirProfili[] = [
      { id: 'dev', ad: 'Özel', komut: 'npm run dev:ozel', kaynak: 'elle', tur: 'elle', port: { tercih: 4999 } },
      { id: 'isci', ad: 'İşçi', komut: 'node isci.js', kaynak: 'elle', tur: 'elle' },
    ];
    const b = profilleriBirlestir(oto, elle);
    expect(b.map(p => [p.id, p.komut])).toEqual([['dev', 'npm run dev:ozel'], ['isci', 'node isci.js']]);
  });
});
