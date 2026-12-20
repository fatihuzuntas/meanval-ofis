// Bulgu 4: main'in gösterdiği her bildirim başlığı nötr "Ofis" (kayıt modu doğrulanmadan kurum adı çıkmaz).
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BILDIRIM_BASLIGI, DENEME_METNI, yerelGirdi } from '../src/main/bildirimMantik.js';

const MAIN = fileURLToPath(new URL('../src/main/', import.meta.url));

describe('main bildirim başlıkları', () => {
  it('Mac bildirimi ve deneme metni kurum adı taşımaz', () => {
    expect(BILDIRIM_BASLIGI).toBe('Ofis');
    expect(DENEME_METNI).not.toMatch(/Meanval/i);
    const g = yerelGirdi({ outboxId: 'd', tur: 'deneme', eylemler: [] });
    expect(`${g.baslik}\n${g.govde}`).not.toMatch(/Meanval/i);
  });

  it('main kaynağındaki hiçbir Notification başlığı sabit kurum adı yazmaz (sürüm uyarısı dahil)', async () => {
    const dosyalar = (await readdir(MAIN)).filter((d) => d.endsWith('.ts'));
    const bloklar: string[] = [];
    for (const d of dosyalar) {
      const kaynak = await readFile(join(MAIN, d), 'utf8');
      bloklar.push(...(kaynak.match(/new Notification\(\{[\s\S]*?\}\)/g) ?? []));
    }
    expect(bloklar.length).toBeGreaterThanOrEqual(2);
    for (const b of bloklar) {
      expect(b).not.toMatch(/Meanval/i);
      expect(b).toMatch(/title: (BILDIRIM_BASLIGI|g\.baslik)\b/);
    }
  });
});
