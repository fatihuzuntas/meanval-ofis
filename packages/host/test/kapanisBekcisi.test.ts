// Kapanış bekçisi: sinyalle kapanışa üst süre (aktif koşu yokken) ve havuz takılınca SIGKILL'e düşen çıkış.
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takilmadanCik } from '../src/kapanisBekcisi.js';
import { cliCalistir, type CalisanHost } from '../src/main.js';

const KANCA = fileURLToPath(new URL('./yardimci/ts-kanca.mjs', import.meta.url));
const BEKCI = fileURLToPath(new URL('../src/kapanisBekcisi.ts', import.meta.url));

let kok: string;
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'kb-'));
});
afterEach(async () => {
  await rm(kok, { recursive: true, force: true });
});

function sahteHost(aktifSayisi: number) {
  let coz: () => void = () => undefined;
  const kapat = vi.fn(() => new Promise<void>((c) => { coz = c; }));
  const host = {
    kapat, kapanisAsamasi: () => 'servisler: envanter', servisler: { orkestra: { aktifSayisi } }, yollar: { hostSock: '/yok' },
  } as unknown as CalisanHost;
  return { host, bitir: () => coz() };
}

async function cliKur(host: CalisanHost) {
  const sinyaller = new EventEmitter();
  const cikislar: number[] = [];
  const hatalar: string[] = [];
  await cliCalistir({
    argv: [], nodeSurumu: '24.1.0', kapanisUstSureMs: 50,
    sinyal: (ad, fn) => void sinyaller.once(ad, fn), cik: (k) => void cikislar.push(k),
    hata: (m) => void hatalar.push(m), baslat: () => Promise.resolve(host),
  });
  return { sinyaller, cikislar, hatalar };
}

describe('sinyalle kapanış üst süresi', () => {
  it('kapanış takılırsa bekleyen aşama loglanır ve 1 ile çıkılır (tek çıkış)', async () => {
    const h = sahteHost(0);
    const c = await cliKur(h.host);
    c.sinyaller.emit('SIGTERM');
    await vi.waitFor(() => expect(c.cikislar).toEqual([1]));
    expect(c.hatalar.at(-1)).toBe('Kapanış 50 ms içinde bitmedi; bekleyen: servisler: envanter');
    h.bitir();
    await new Promise((r) => setTimeout(r, 20));
    expect(c.cikislar).toEqual([1]);
  });

  it('aktif koşu varsa üst süre kurulmaz: kesinti kaydı beklenir, sonra 0', async () => {
    const h = sahteHost(1);
    const c = await cliKur(h.host);
    c.sinyaller.emit('SIGTERM');
    await new Promise((r) => setTimeout(r, 150));
    expect(c.cikislar).toEqual([]);
    h.bitir();
    await vi.waitFor(() => expect(c.cikislar).toEqual([0]));
  });
});

describe('takilmadanCik', () => {
  it('havuz boşsa normal çıkış; boşalmazsa SIGKILL yoluna düşer', async () => {
    const cik = vi.fn();
    const oldur = vi.fn();
    const hata = vi.fn();
    await takilmadanCik(0, { kaynaklar: () => ['Timeout'], cik, oldur, hata });
    expect(cik).toHaveBeenCalledWith(0);
    await takilmadanCik(0, { kaynaklar: () => ['FSReqPromise', 'Timeout'], cik, oldur, hata, beklemeMs: 100 });
    expect(oldur).toHaveBeenCalledTimes(1);
    expect(cik).toHaveBeenCalledTimes(1);
    expect(String(hata.mock.calls[0]?.[0])).toContain('FSReqPromise');
  });

  // process.exit havuz iş parçacıklarını join eder: open()'da takılı FIFO okuması çıkışı sonsuza dek asar.
  it('gerçek süreç: takılı dosya isteğiyle process.exit asılı kalır, bekçi süreci sonlandırır', async () => {
    const fifo = join(kok, 'fifo');
    execFileSync('/usr/bin/mkfifo', [fifo]);
    const giris = join(kok, 'cocuk.mts');
    await writeFile(giris, `import { readFile } from 'node:fs/promises';
import { takilmadanCik } from ${JSON.stringify(BEKCI)};
void readFile(${JSON.stringify(fifo)});
setTimeout(() => { if (process.argv[2] === 'exit') process.exit(0); else void takilmadanCik(0, { beklemeMs: 200 }); }, 100);
`);
    const kos = (mod: string) => {
      const c = spawn(process.execPath, ['--experimental-transform-types', '--conditions=@ofis/kaynak', '--import', KANCA, giris, mod], { stdio: 'ignore' });
      return { c, bitti: new Promise<NodeJS.Signals | number | null>((r) => c.once('exit', (kod, sinyal) => r(sinyal ?? kod))) };
    };
    const duz = kos('exit');
    const sonuc = await Promise.race([duz.bitti, new Promise((r) => setTimeout(() => r('asili'), 2500))]);
    duz.c.kill('SIGKILL');
    expect(sonuc).toBe('asili');
    const bekci = kos('bekci');
    expect(await Promise.race([bekci.bitti, new Promise((r) => setTimeout(() => r('asili'), 5000))])).toBe('SIGKILL');
  });
});
