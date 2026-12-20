// M2 kabul 9: host kill -9 sonrası uygulama yaşar, yeni host pid + başlangıç zamanıyla sahiplenir,
// log kesintisizdir (uygulama doğrudan dosyaya yazar).
import { fork, type ChildProcess } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { grupBosMu } from '../../src/calistir/yonetici.js';
import { bekleDurum, dbKur, geciciVeri, hazirMi, kuklaKopyala, proje, servisKur } from './yardimci.js';

const KOK = fileURLToPath(new URL('../..', import.meta.url));
const KANCA = join(KOK, 'test', 'yardimci', 'ts-kanca.mjs');
const SAHTE_HOST = join(KOK, 'test', 'calistir', 'yardimci', 'sahteHost.ts');
const TABAN = 51_000 + (process.pid % 150) * 20;
const temizlik: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of temizlik.splice(0).reverse()) await f();
});

function hostBaslat(arg: string[]): Promise<{ cocuk: ChildProcess; procId: string }> {
  const cocuk = fork(SAHTE_HOST, arg, {
    execArgv: ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--conditions=@ofis/kaynak', '--import', KANCA],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  // Temizlik hemen kaydedilir: host hiç hazır olmazsa (zaman aşımı) da süreç kalmaz.
  temizlik.push(() => { if (cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill('SIGKILL'); });
  return new Promise((coz, reddet) => {
    let cikti = '';
    let hata = '';
    cocuk.stderr?.on('data', (v: Buffer) => { hata += v.toString(); });
    cocuk.stdout?.on('data', (v: Buffer) => {
      cikti += v.toString();
      const satir = cikti.split('\n')[0];
      if (cikti.includes('\n') && satir) coz({ cocuk, procId: (JSON.parse(satir) as { procId: string }).procId });
    });
    cocuk.once('exit', kod => reddet(new Error(`sahte host çıktı (${kod}): ${hata}`)));
  });
}

function tikler(metin: string): number[] {
  return [...metin.matchAll(/^tik (\d+)$/gm)].map(e => Number(e[1]));
}

async function bekle(kosul: () => Promise<boolean>, ms: number): Promise<void> {
  const son = Date.now() + ms;
  while (Date.now() < son) {
    if (await kosul()) return;
    await new Promise(c => setTimeout(c, 100));
  }
  throw new Error('koşul zaman aşımı');
}

describe('sahte host sahibini kaybedince (test işçisi öldü)', () => {
  it('IPC kopunca sahte host ve başlattığı uygulama grubu kapanır; yetim kalmaz', async () => {
    const veri = await geciciVeri();
    temizlik.push(() => rm(veri, { recursive: true, force: true }));
    const kok = await kuklaKopyala('vite', veri);
    const dbYolu = join(veri, 'ofis.db');
    const { cocuk, procId } = await hostBaslat([veri, dbYolu, kok, String(TABAN + 10)]);
    const db = dbKur(dbYolu);
    temizlik.push(() => db.kapat());
    const pgid = db.get<{ pgid: number }>('SELECT pgid FROM proc WHERE id = ?', procId)?.pgid ?? 0;
    expect(pgid).toBeGreaterThan(1);
    temizlik.push(() => { try { process.kill(-pgid, 'SIGKILL'); } catch { /* yok */ } });
    expect(grupBosMu(pgid)).toBe(false);
    const cikti = new Promise(r => cocuk.once('exit', r));
    cocuk.disconnect();
    await cikti;
    await bekle(async () => grupBosMu(pgid), 5000);
  }, 30_000);
});

describe('host kill -9 → yeniden sahiplenme (kabul 9)', () => {
  it('uygulama yaşar, yeni host sahiplenir, log kesintisiz, durdurunca grup boş', async () => {
    const veri = await geciciVeri();
    temizlik.push(() => rm(veri, { recursive: true, force: true }));
    const kok = await kuklaKopyala('vite', veri);
    const dbYolu = join(veri, 'ofis.db');
    const { cocuk, procId } = await hostBaslat([veri, dbYolu, kok, String(TABAN)]);

    const db = dbKur(dbYolu);
    temizlik.push(() => db.kapat());
    const satir = db.get<{ pgid: number; log_path: string }>('SELECT pgid, log_path FROM proc WHERE id = ?', procId);
    expect(satir).toBeDefined();
    const { pgid, log_path: logYolu } = satir ?? { pgid: 0, log_path: '' };
    temizlik.push(() => { try { process.kill(-pgid, 'SIGKILL'); } catch { /* yok */ } });
    await bekle(async () => tikler(await readFile(logYolu, 'utf8')).length >= 5, 60_000);

    // Host'u öldür: uygulama kendi grubunda yaşamaya devam eder.
    await new Promise<void>((c) => { cocuk.once('exit', () => c()); cocuk.kill('SIGKILL'); });
    const oldugunde = Math.max(...tikler(await readFile(logYolu, 'utf8')));
    await new Promise(c => setTimeout(c, 700));
    expect(grupBosMu(pgid)).toBe(false);

    const { servis } = servisKur(db, veri, { kukla: proje(kok, TABAN) });
    temizlik.push(() => servis.kapat());
    expect(await servis.sahiplen()).toBe(1);
    const h = await bekleDurum(servis, procId, hazirMi, 30_000);
    expect(h.port).toBe(TABAN);

    const sayilar = tikler(await readFile(logYolu, 'utf8'));
    expect(Math.max(...sayilar)).toBeGreaterThan(oldugunde + 3);
    expect(sayilar).toEqual(sayilar.map((_, i) => i)); // 0..N boşluksuz
    expect((await servis.log(procId, 5)).satirlar.at(-1)).toMatch(/^tik \d+$/);

    expect((await servis.durdur(procId)).durum).toBe('durdu');
    expect(grupBosMu(pgid)).toBe(true);
  }, 120_000);
});
