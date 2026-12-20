import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as bekle } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { psAyristir, psOku, surecBaslangici, yetimleriSonlandir, yetimTara } from '../../../src/adapters/ortak/yetim.js';
import { sahipNobetiKodu } from '../../yardimci/sahipNobeti.js';

const PS = [
  '  100     1   100 Sat Nov 22 10:11:12 2026 /bin/zsh -c source ~/.claude/shell-snapshots/snapshot-zsh-1.sh && eval sleep 30',
  '  101   100   101 Sat Nov 22 10:11:13 2026 sleep 30',
  '  102     1   102 Sun Nov  1 09:00:00 2026 /usr/bin/codex exec --json',
  '  103     1   103 Sun Nov  1 09:00:01 2026 /sbin/launchd-diger',
  'çöp satır',
].join('\n');

async function psKullanilabilirMi(): Promise<boolean> {
  try {
    await psOku();
    return true;
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'EPERM') return false;
    throw e;
  }
}

describe('yetim tarama', () => {
  it('ps çıktısını ayrıştırır (lstart dahil)', () => {
    const s = psAyristir(PS);
    expect(s).toHaveLength(4);
    expect(s[0]).toMatchObject({ pid: 100, ppid: 1, pgid: 100, komut: expect.stringContaining('snapshot-zsh') as unknown });
    expect(typeof s[0]?.baslangicMs).toBe('number');
    expect(s[2]?.komut).toBe('/usr/bin/codex exec --json');
  });
  it('yalnız ppid=1 ve desene uyanları döndürür; g bayrağı sızdırmaz', async () => {
    const r = await yetimTara(/shell-snapshots\/snapshot-zsh|codex exec/g, { psCikti: () => Promise.resolve(PS), haricPid: 9999 });
    expect(r.map(x => x.pid)).toEqual([100, 102]);
  });
  it('kendi süreci aday olmaz', async () => {
    const r = await yetimTara(/codex/, { psCikti: () => Promise.resolve(PS), haricPid: 102 });
    expect(r).toEqual([]);
  });
  it('sahte süreç listesiyle komutu yeniden doğrular ve bilinen çocuğu durdurur', async () => {
    const cocuk = spawn(process.execPath, ['-e', `${sahipNobetiKodu()}setInterval(() => {}, 1000)`], { stdio: 'ignore' });
    const kapandi = once(cocuk, 'close');
    try {
      await once(cocuk, 'spawn');
      const komut = '/sahte/codex exec';
      const psCikti = async () => `${cocuk.pid} 1 ${cocuk.pid} Sat Nov 22 10:11:12 2026 ${komut}`;
      const hedefler = await yetimTara(/\/sahte\/codex/, { psCikti });
      expect(hedefler.map(h => h.pid)).toEqual([cocuk.pid]);
      expect(await yetimleriSonlandir(hedefler.map(h => ({ ...h, komut: 'farkli' })), { psCikti })).toEqual([]);
      expect(cocuk.exitCode).toBeNull();
      expect(await yetimleriSonlandir(hedefler, { psCikti, beklemeMs: 2000 })).toEqual([cocuk.pid]);
      expect(await kapandi).toEqual([null, 'SIGTERM']);
    } finally {
      if (cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill();
      await kapandi;
    }
  });
  it('pid başlangıcı okunur; olmayan pid null', async ({ skip }) => {
    if (!await psKullanilabilirMi()) return skip(true, 'Sandbox /bin/ps çalıştırılmasını engelliyor');
    const ms = await surecBaslangici(process.pid);
    expect(ms).not.toBeNull();
    expect(Math.abs((ms ?? 0) - Date.now())).toBeLessThan(3 * 24 * 3600 * 1000);
    expect(await surecBaslangici(2 ** 22 + 12345)).toBeNull();
  });
  it('gerçek yetimi bulur ve öldürür; yeniden doğrulamada uyuşmayana dokunmaz', async ({ skip }) => {
    if (!await psKullanilabilirMi()) return skip(true, 'Sandbox /bin/ps çalıştırılmasını engelliyor');
    const isaret = `OFIS_YETIM_${randomUUID()}`;
    // Kasıtlı yetim: nöbet bu test işçisini izler; koşu kesilse de yetim kalmaz.
    const kod = `${sahipNobetiKodu()}setInterval(()=>{},1000)`;
    const ara = spawn('/bin/sh', ['-c', `"${process.execPath}" -e "${kod}" ${isaret} >/dev/null 2>&1 &`], { stdio: 'ignore' });
    await new Promise(coz => ara.once('close', coz));
    const desen = new RegExp(isaret);
    try {
      let bulunan = await yetimTara(desen);
      for (let i = 0; i < 40 && bulunan.length === 0; i++) { await bekle(50); bulunan = await yetimTara(desen); }
      expect(bulunan).toHaveLength(1);
      const hedef = bulunan[0]!;
      // Komutu farklı sahte kayıt: ps'te eşleşmez, öldürülmez.
      expect(await yetimleriSonlandir([{ ...hedef, komut: 'baska' }], { beklemeMs: 200 })).toEqual([]);
      expect(() => process.kill(hedef.pid, 0)).not.toThrow();
      expect(await yetimleriSonlandir(bulunan, { beklemeMs: 2000 })).toEqual([hedef.pid]);
      for (let i = 0; i < 40; i++) { try { process.kill(hedef.pid, 0); } catch { break; } await bekle(50); }
      expect(() => process.kill(hedef.pid, 0)).toThrow();
      expect(await yetimTara(desen)).toEqual([]);
    } finally {
      // Ara adımda düşen beklenti yetimi bırakmasın: işarete uyan her şeyi kapat.
      for (const k of await yetimTara(desen).catch(() => [])) {
        try { process.kill(k.pid, 'SIGKILL'); } catch { /* zaten yok */ }
      }
    }
  });
});
