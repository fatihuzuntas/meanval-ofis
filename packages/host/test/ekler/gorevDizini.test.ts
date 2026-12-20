// Görev ekleri veri dizini dışında (`<veri>-ekler/gorev/<gorevId>`): 0700/0600 sabit bağ, bağa dönmüş zincirin
// onarımı, eski düzenden göç, bağlı köke sapmayan süpürme ve bitmiş görevin saklama süresi.
import { statSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eskiGorevEkleriniTasi, gorevEkDizininiHazirla, gorevEkleriniSupur } from '../../src/ekler/gorevDizini.js';
import { EkServisi } from '../../src/ekler/servis.js';
import { gorevEkDizini, gorevEkKoku, terminalEkKoku } from '../../src/yollar.js';
import { geciciDizin, testDb } from '../orkestrasyon/yardimci.js';
import { png } from './yardimci.js';

const GUN = 24 * 60 * 60 * 1000;

let dizin: string;
let veri: string;
let db: ReturnType<typeof testDb>;
let simdi: number;
let ekler: EkServisi;
let loglar: string[];

beforeEach(async () => {
  dizin = await geciciDizin();
  veri = join(dizin, 'veri');
  db = testDb();
  simdi = Date.now();
  loglar = [];
  ekler = new EkServisi(db, veri, () => simdi, satir => loglar.push(satir));
});

afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

function gorevEkle(id: string, durum = 'suruyor'): void {
  db.run("INSERT INTO task (id, created_at, source, prompt, target, status) VALUES (?, 1, 'kullanici', '', 'c', ?)", id, durum);
}

async function bagla(gorevId: string, ...ids: string[]): Promise<void> {
  for (const ekId of ids) await ekler.yukle({ ekId, sira: 0, toplam: 1, b64: png().toString('base64') });
  await ekler.goreveBagla(gorevId, ids, bag => db.tx(() => { gorevEkle(gorevId); bag?.bagla(); }));
}

const mod = async (yol: string): Promise<number> => (await stat(yol)).mode & 0o777;

describe('görev ek dizini', () => {
  it('veri dışında 0700 zincir, 0600 sabit bağ; gelen veri içinde kalır', async () => {
    await ekler.yukle({ ekId: 'a', sira: 0, toplam: 1, b64: png().toString('base64') });
    const gelen = join(veri, 'ekler', 'gelen', 'a');
    let ayniDugum = false;
    await ekler.goreveBagla('g1', ['a'], bag => {
      db.tx(() => { gorevEkle('g1'); bag?.bagla(); });
      ayniDugum = statSync(gelen).ino === statSync(bag?.yollar[0] ?? '').ino;
    });
    expect(ayniDugum).toBe(true);
    const [yol] = ekler.gorevYollari('g1');
    expect(yol?.startsWith(`${gorevEkDizini(veri, 'g1')}/`)).toBe(true);
    expect(yol?.startsWith(`${veri}/`)).toBe(false);
    for (const d of [terminalEkKoku(veri), gorevEkKoku(veri), gorevEkDizini(veri, 'g1'), join(veri, 'ekler', 'gelen')]) {
      expect(await mod(d)).toBe(0o700);
    }
    expect(await mod(yol ?? '')).toBe(0o600);
    expect(await readFile(yol ?? '')).toEqual(png());
  });

  it('kök ya da gorev bağa dönmüşse onarılır; veri dizinine yazılmaz', async () => {
    await mkdir(veri, { recursive: true });
    await symlink(veri, terminalEkKoku(veri));
    await bagla('g1', 'a');
    expect((await lstat(terminalEkKoku(veri))).isDirectory()).toBe(true);
    expect(await readdir(veri)).toEqual(['ekler']);

    await rm(gorevEkKoku(veri), { recursive: true });
    await symlink(veri, gorevEkKoku(veri));
    await bagla('g2', 'b');
    expect((await lstat(gorevEkKoku(veri))).isDirectory()).toBe(true);
    expect(await readdir(veri)).toEqual(['ekler']);
    expect(ekler.gorevYollari('g2')).toHaveLength(1);
  });

  it('görev dizini bağsa bağ izlenmez, gerçek dizin kurulur', async () => {
    const tuzak = join(dizin, 'tuzak');
    await mkdir(tuzak);
    await mkdir(gorevEkKoku(veri), { recursive: true });
    await symlink(tuzak, gorevEkDizini(veri, 'g1'));
    await bagla('g1', 'a');
    expect(await readdir(tuzak)).toEqual([]);
    expect((await lstat(gorevEkDizini(veri, 'g1'))).isDirectory()).toBe(true);
  });
});

describe('eski düzenden göç', () => {
  it('<veri>/ekler/<g> taşınır, bağ ve gelen atlanır, ikinci açılış bir şey yapmaz', async () => {
    const eski = join(veri, 'ekler');
    await mkdir(join(eski, 'g9'), { recursive: true, mode: 0o700 });
    await writeFile(join(eski, 'g9', '1-aaaaaaaa.png'), png(), { mode: 0o600 });
    await mkdir(join(dizin, 'dis'));
    await symlink(join(dizin, 'dis'), join(eski, 'bagli'));
    await ekler.baslat(() => false);
    expect(await readFile(join(gorevEkDizini(veri, 'g9'), '1-aaaaaaaa.png'))).toEqual(png());
    expect((await readdir(eski)).sort()).toEqual(['bagli', 'gelen']);
    expect(await lstat(gorevEkDizini(veri, 'bagli')).catch(() => undefined)).toBeUndefined();
    expect(await eskiGorevEkleriniTasi(veri, () => undefined)).toBe(0);
  });

  it('hedef doluysa dosya dosya taşınır; çakışan eski yerde kalır ve loglanır', async () => {
    const eski = join(veri, 'ekler', 'g9');
    await mkdir(eski, { recursive: true });
    await writeFile(join(eski, '1-aaaaaaaa.png'), 'eski');
    await writeFile(join(eski, '2-bbbbbbbb.png'), 'iki');
    await mkdir(gorevEkDizini(veri, 'g9'), { recursive: true });
    await writeFile(join(gorevEkDizini(veri, 'g9'), '1-aaaaaaaa.png'), 'yeni');
    expect(await eskiGorevEkleriniTasi(veri, s => loglar.push(s))).toBe(1);
    expect(await readFile(join(gorevEkDizini(veri, 'g9'), '1-aaaaaaaa.png'), 'utf8')).toBe('yeni');
    expect(await readFile(join(gorevEkDizini(veri, 'g9'), '2-bbbbbbbb.png'), 'utf8')).toBe('iki');
    expect(await readdir(eski)).toEqual(['1-aaaaaaaa.png']);
    expect(loglar.join()).toContain('tam taşınamadı');
  });
});

describe('süpürme ve saklama', () => {
  it('bağlanmayı bekleyen yeni boş dizin silinmez; eski boş dizin silinir', async () => {
    const kaynak = { dosyalar: () => [], saklamaDoldu: () => false };
    const yeni = await gorevEkDizininiHazirla(veri, 'g-yeni');
    const eski = gorevEkDizini(veri, 'g-eski');
    await mkdir(eski);
    await utimes(eski, 1, 1);
    // Var olan eski boş dizin yeniden hazırlanınca tazelenir.
    const tazelenen = gorevEkDizini(veri, 'g-taze');
    await mkdir(tazelenen);
    await utimes(tazelenen, 1, 1);
    await gorevEkDizininiHazirla(veri, 'g-taze');
    gorevEkleriniSupur(veri, kaynak, Date.now() - GUN, 0, satir => loglar.push(satir));
    expect(statSync(yeni).isDirectory()).toBe(true);
    expect(statSync(tazelenen).isDirectory()).toBe(true);
    expect(await lstat(eski).catch(() => undefined)).toBeUndefined();
    expect(loglar).toEqual([]);
  });


  it('kök bağsa hiçbir şey silinmez', async () => {
    const dis = join(dizin, 'dis');
    const dosya = join(dis, 'gorev', 'gx', '1-bbbbbbbb.png');
    await mkdir(join(dis, 'gorev', 'gx'), { recursive: true });
    await writeFile(dosya, 'x');
    await utimes(dosya, 1, 1);
    await mkdir(veri, { recursive: true });
    await symlink(dis, terminalEkKoku(veri));
    await ekler.baslat(() => false);
    expect(await readFile(dosya, 'utf8')).toBe('x');
  });

  it('bitmiş görevin ekleri 30 gün sonra silinir; süren görevinkiler ve alt bağın hedefi kalır', async () => {
    await bagla('bitmis', 'a');
    await bagla('suren', 'b');
    db.run("UPDATE task SET status = 'bitti' WHERE id = 'bitmis'");
    const korunan = join(dizin, 'korunan');
    await writeFile(korunan, 'k');
    await symlink(korunan, join(gorevEkDizini(veri, 'bitmis'), 'bag'));

    simdi += 29 * GUN;
    await ekler.baslat(() => false);
    expect(ekler.gorevYollari('bitmis')).toHaveLength(1);

    simdi += 2 * GUN;
    await ekler.baslat(() => false);
    expect(await lstat(gorevEkDizini(veri, 'bitmis')).catch(() => undefined)).toBeUndefined();
    expect(ekler.gorevYollari('bitmis')).toEqual([]);
    expect(await readFile(korunan, 'utf8')).toBe('k');
    expect(ekler.gorevYollari('suren')).toHaveLength(1);
  });
});
