// Test sahtelerinin sahip nöbeti: sahip (test işçisi ya da ara ebeveyn) ölünce sahte süreçler yetim kalmaz.
import { fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { FIXTURE_DIZINI, SAHTE_APP_SERVER } from '../adapters/codex/yardimci.js';
import { DEPOLAR, kuklaKopyala } from '../calistir/yardimci.js';
import { aradanBaslat, canli, grubuOldur, oluPid, sahipNobetiKodu } from './sahipNobeti.js';

const temizlik: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of temizlik.splice(0).reverse()) await f();
});
async function dizin(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'sahip-nobeti-'));
  temizlik.push(() => rm(d, { recursive: true, force: true }));
  return d;
}
const POLL = { timeout: 3000, interval: 50 };
const KANCA = fileURLToPath(new URL('./ts-kanca.mjs', import.meta.url));

/** ts-kanca ile IPC'li alt süreç (sahte host / gerçek host testleri böyle açılır). */
async function kancaliAlt(d: string, govde: string) {
  const giris = join(d, 'alt.mjs');
  await writeFile(giris, govde);
  const cocuk = fork(giris, [], { execArgv: ['--import', KANCA], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  temizlik.push(() => { if (cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill('SIGKILL'); });
  await once(cocuk, 'spawn');
  return cocuk;
}

describe('sahip nöbeti', () => {
  it('sahte app-server: ebeveyni ölünce kendini kapatır', async () => {
    const d = await dizin();
    const bin = join(d, 'codex');
    await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${SAHTE_APP_SERVER}" "$@"\n`);
    await chmod(bin, 0o755);
    const gunluk = join(d, 'gunluk.json');
    const { ara, pid } = await aradanBaslat(bin, ['app-server'], {
      PATH: process.env['PATH'], SAHTE_KOTA_KAYDI: join(FIXTURE_DIZINI, '09-kota-okuma-app-server.json'), SAHTE_KOTA_GUNLUGU: gunluk,
    });
    temizlik.push(() => { ara.kill('SIGKILL'); grubuOldur(pid); });
    // Sunucu ayağa kalktı (günlüğünü yazdı) ve yaşıyor; sonra sahibi ölür.
    await expect.poll(async () => (JSON.parse(await readFile(gunluk, 'utf8').catch(() => '{}')) as { pid?: number }).pid, POLL).toBe(pid);
    expect(canli(pid)).toBe(true);
    ara.kill('SIGKILL');
    await expect.poll(() => canli(pid), POLL).toBe(false);
  });

  it('nöbet kodu: sahip ölüyse node -e çocuğu çıkar, canlıysa yaşar', async () => {
    const olu = await oluPid();
    const yasayan = spawn(process.execPath, ['-e', `${sahipNobetiKodu()}setInterval(()=>{},1000)`], { stdio: 'ignore', detached: true });
    const giden = spawn(process.execPath, ['-e', `${sahipNobetiKodu(olu)}setInterval(()=>{},1000)`], { stdio: 'ignore', detached: true });
    temizlik.push(() => { grubuOldur(yasayan.pid ?? 0); grubuOldur(giden.pid ?? 0); });
    expect(await once(giden, 'exit')).toEqual([129, null]);
    await new Promise(c => setTimeout(c, 500));
    expect(yasayan.exitCode).toBeNull();
  });

  it('ts-kanca: IPC kopunca (sahip öldü) alt süreç SIGTERM ile kapanır', async () => {
    const cocuk = await kancaliAlt(await dizin(), "process.send('hazir'); setInterval(() => {}, 1000);\n");
    await once(cocuk, 'message');
    const cikis = once(cocuk, 'exit');
    cocuk.disconnect();
    expect(await cikis).toEqual([null, 'SIGTERM']);
  });

  it('ts-kanca: nöbet IPC kanalını canlı tutmaz; işi biten alt süreç kendiliğinden çıkar', async () => {
    const cocuk = await kancaliAlt(await dizin(), 'setTimeout(() => {}, 50);\n');
    const [kod] = await Promise.race([once(cocuk, 'exit'), new Promise<never>((_c, r) => setTimeout(() => r(new Error('çıkmadı')), 3000))]);
    expect(kod).toBe(0);
  });

  it('kukla sunucu: kopyadaki sahip ölünce grubunu (torun dahil) kapatır', async () => {
    const d = await dizin();
    const kok = await kuklaKopyala('vite', d);
    expect(await readFile(join(kok, '.kukla-sahip'), 'utf8')).toBe(String(process.pid));
    await expect(access(join(DEPOLAR, 'vite', '.kukla-sahip'))).rejects.toThrow();
    const sahip = spawn(process.execPath, ['-e', `${sahipNobetiKodu()}setInterval(()=>{},1000)`], { stdio: 'ignore' });
    temizlik.push(() => { sahip.kill('SIGKILL'); });
    await writeFile(join(kok, '.kukla-sahip'), String(sahip.pid));
    const sunucu = spawn(process.execPath, ['sunucu.mjs', '--port', '0'], { cwd: kok, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const pgid = sunucu.pid ?? 0;
    temizlik.push(() => grubuOldur(pgid));
    await once(sunucu.stdout, 'data');
    expect(canli(-pgid)).toBe(true);
    sahip.kill('SIGKILL');
    await expect.poll(() => canli(-pgid), POLL).toBe(false);
  });
});
