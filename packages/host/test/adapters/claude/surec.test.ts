import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import type { ClaudeQuery } from '../../../src/adapters/claude/sdk.js';
import { ClaudeSureci, claudeYetimleriniTara } from '../../../src/adapters/claude/surec.js';
import { sahipNobetiKodu } from '../../yardimci/sahipNobeti.js';
import { BASLANGIC, kosu } from './yardimci.js';

it.each([true, false])('lider çıkınca kapanan gruba SIGTERM göndermez (artçı grup: %s)', async grupKaldi => {
  const surec = new ClaudeSureci();
  const cocuk = surec.baslat({ command: process.execPath, args: ['-e', ''], env: {}, signal: new AbortController().signal });
  const pid = cocuk.pid;
  expect(pid).toBeDefined();
  let canli = grupKaldi;
  const kill = process.kill.bind(process);
  const gonder = vi.spyOn(process, 'kill').mockImplementation((hedef, sinyal) => {
    if (hedef !== -(pid ?? 0)) return kill(hedef, sinyal);
    if (sinyal === 0 && canli) {
      canli = false;
      return true;
    }
    throw Object.assign(new Error('Grup kapandı'), { code: 'ESRCH' });
  });
  try {
    await once(cocuk, 'close');
    await surec.kapat();
    expect(gonder).toHaveBeenCalledWith(-pid!, 0);
    expect(gonder.mock.calls.filter(([hedef, sinyal]) => hedef === -pid! && sinyal !== 0)).toEqual([]);
  } finally {
    gonder.mockRestore();
  }
});

it('SDK taşıyıcısını ayrı grupta başlatır ve iptalde grubu sonlandırır', async () => {
  const basladi = Promise.withResolvers<number>();
  const kayit = vi.fn();
  const kapandi = vi.fn();
  const query = vi.fn<ClaudeQuery>(({ options }) => {
    // Nöbet: koşu kesilirse (işçi ölür) ayrık gruptaki taşıyıcı yetim kalmaz.
    const cocuk = options.spawnClaudeCodeProcess({
      command: process.execPath, args: ['-e', `${sahipNobetiKodu()}setInterval(() => {}, 1000)`], env: options.env,
      signal: options.abortController.signal,
    });
    const cikis = once(cocuk, 'exit');
    return {
      async *[Symbol.asyncIterator]() { yield BASLANGIC; await cikis; },
      close: kapandi,
    };
  });
  const adaptor = new ClaudeAdaptor({ query, pidKaydet: kayit });
  const kosan = adaptor.baslat(kosu(), olay => {
    if (olay.type === 'started' && olay.pid !== undefined) basladi.resolve(olay.pid);
  });
  const pid = await basladi.promise;
  expect(() => process.kill(-pid, 0)).not.toThrow();
  await kosan.iptal();
  expect(await kosan.bitti).toMatchObject({ durum: 'iptal' });
  expect(query.mock.calls[0]?.[0].options.abortController.signal.aborted).toBe(true);
  expect(() => process.kill(-pid, 0)).toThrow();
  expect(kapandi).toHaveBeenCalledOnce();
  expect(kayit).toHaveBeenCalledWith('kosu-1', { pid, pgid: pid, baslangicMs: expect.any(Number) });
});

it('S1 kabuk imzasını yalnız ppid=1 olan süreçlerde bulur', async () => {
  const kabuk = '/bin/zsh -c source /home/claude/shell-snapshots/snapshot-zsh-42.sh && pwd -P >| /tmp/claude-42-cwd';
  const tarih = 'Sun Nov 22 10:00:00 2026';
  const yetimler = await claudeYetimleriniTara({
    haricPid: 42,
    psCikti: async () => [
      `40 12 40 ${tarih} ${kabuk}`,
      `41 1 41 ${tarih} ${kabuk}`,
      `42 1 42 ${tarih} ${kabuk}`,
      `43 1 43 ${tarih} /bin/sleep 10`,
    ].join('\n'),
  });
  expect(yetimler.map(x => x.pid)).toEqual([41]);
});
