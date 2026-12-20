import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { agyArgumanlari } from '../../src/adapters/agy/argumanlar.js';
import { oturumAyarlariOlustur } from '../../src/adapters/agy/ayarlar.js';
import { ClaudeAdaptor } from '../../src/adapters/claude/claudeAdaptor.js';
import { headlessArgumanlari, resumeArgumanlari } from '../../src/adapters/codex/argumanlar.js';
import { CodexAdaptor } from '../../src/adapters/codex/codexAdaptor.js';
import { claudeAskKurallari } from '../../src/kalkan/desenler.js';
import { ofisKurallari } from '../../src/kalkan/kurallar.js';
import { kosu, sahteQuery } from '../adapters/claude/yardimci.js';

describe('Kalkanlı sağlayıcı profilleri', () => {
  it.each(['tam', 'salt-okunur', 'aracsiz'] as const)('%s profili yasak izin bayrağı taşımaz', async erisim => {
    const { query } = sahteQuery();
    const denemeler: unknown[] = [];
    for (const kalkan of [true, false]) {
      const t = kosu({ kalkan, erisim, resumeSessionId: 'oturum' });
      await new ClaudeAdaptor({ query, kalkan: { degerlendir: () => undefined, askKurallari: () => claudeAskKurallari({}) } })
        .baslat(t, () => undefined).bitti;
      const ilk = headlessArgumanlari(t);
      const devam = resumeArgumanlari(t);
      denemeler.push(query.mock.lastCall?.[0].options, ilk, devam);
      if (kalkan || erisim === 'aracsiz') {
        expect(ilk).toContain('--ignore-user-config');
        expect(devam).toContain('--ignore-user-config');
      }
      if (erisim !== 'aracsiz') {
        const ayar = oturumAyarlariOlustur({ kalkan });
        const agy = agyArgumanlari(t, ayar ? { ayarDosyasi: '/sahte/agy.json' } : {});
        expect(agy.includes('--settings')).toBe(kalkan);
        denemeler.push(agy, ayar);
      }
      const kurallar = ofisKurallari(t);
      expect(kurallar).toContain('Kişisel kasa dizinine');
      expect(kurallar).toContain('ofis.* Keychain');
      expect(kurallar.includes('ofis-oneri')).toBe(kalkan && erisim !== 'aracsiz');
    }
    const uretim = JSON.stringify(denemeler);
    const yasak = [
      ['dangerously', 'skip', 'permissions'].join('-'),
      ['bypass', 'Permissions'].join(''),
      ['dangerously', 'bypass', 'approvals', 'and', 'sandbox'].join('-'),
      ['danger', 'full', 'access'].join('-'),
    ];
    for (const bayrak of yasak) expect(uretim).not.toContain(bayrak);
  });

  it('D4: eksik, kimliği farklı ve çalışamayan Git kancasında Codex süreci açılmaz', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'ofis-d4-'));
    try {
      const bin = join(dizin, 'sahte-codex');
      const iz = join(dizin, 'calisti');
      await writeFile(bin, '#!/bin/sh\nprintf calisti > calisti\n', { mode: 0o700 });
      await writeFile(join(dizin, 'pre-push'), '#!/bin/sh\nexit 1\n', { mode: 0o600 });
      const t = kosu({ cwd: dizin, ekDizinler: [] });
      const temel = { OFIS_RUN_ID: t.runId, OFIS_SOCK: join(dizin, 'host.sock'), OFIS_KANCA_TOKEN: 'sahte' };
      for (const kanca of [
        undefined,
        temel,
        { ...temel, OFIS_RUN_ID: 'baska-kosu', gitKancaDizini: dizin },
        { ...temel, gitKancaDizini: dizin },
      ]) {
        const yay = vi.fn();
        const adaptor = new CodexAdaptor({ bin, kosuOrtami: () => kanca ? { kanca } : {} });
        const sonuc = await adaptor.baslat(t, yay).bitti;
        expect(sonuc).toMatchObject({ durum: 'hata', hata: expect.stringContaining('Git kancası') });
        expect(yay).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'started' }));
        await expect(readFile(iz)).rejects.toMatchObject({ code: 'ENOENT' });
      }
    } finally {
      await rm(dizin, { recursive: true, force: true });
    }
  });
});
