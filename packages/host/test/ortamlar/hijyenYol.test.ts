// Canlı tur bulgusu 19: hijyen uyarılarında ev dizini altındaki her yol tutarlı biçimde "~" ile gösterilir.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { HijyenRaporuSemasi } from '@ofis/contracts';
import { expect, it, vi } from 'vitest';
import { hijyenRaporuOlustur } from '../../src/ortamlar/hijyen/rapor.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { AN, m5Ayar } from '../simdi/kurulum.js';

it('yedek, proje ve .mcp.json yolları ev dizini yerine "~" ile başlar (sembolik bağlı ev dahil)', async () => {
  const gecici = await mkdtemp(join(tmpdir(), 'ofis-hijyen-tilde-'));
  // macOS'ta tmpdir /var → /private/var bağıdır: ev hem bağlı hem gerçek yolla eşlenmeli.
  const home = gecici;
  const gercek = await realpath(gecici);
  async function yaz(yol: string, metin: string) {
    const hedef = join(home, yol);
    await mkdir(dirname(hedef), { recursive: true });
    await writeFile(hedef, metin, { mode: 0o600 });
  }
  try {
    await yaz('.claude.json', JSON.stringify({ mcpServers: {} }));
    await yaz('.claude.json.bak', '{}');
    await yaz('p/.mcp.json', '{ bozuk');
    const ayar = m5Ayar({ projeler: { p: { kurum: 'meanval', yol: '~/p' }, r: { kurum: 'meanval', yol: join(gercek, 'r') } } });
    const calistir = vi.fn<KomutCalistirici>(async () => ({ kod: 128, cikti: '' }));
    const r = HijyenRaporuSemasi.parse(await hijyenRaporuOlustur(ayar, { home, calistir, saat: () => AN }));
    expect(r.uyarilar).toEqual(expect.arrayContaining([
      expect.objectContaining({ tur: 'yedek', yol: '~/.claude.json.bak' }),
      expect.objectContaining({ tur: 'ayristirma', projeId: 'p', yol: '~/p/.mcp.json' }),
      expect.objectContaining({ projeId: 'r', yol: '~/r' }),
    ]));
    const yollar = r.uyarilar.map((u) => u.yol).filter((y): y is string => y !== null);
    expect(yollar.length).toBeGreaterThan(0);
    for (const y of yollar) {
      expect(y.startsWith(home)).toBe(false);
      expect(y.startsWith(gercek)).toBe(false);
    }
  } finally {
    await rm(gecici, { recursive: true, force: true });
  }
});
