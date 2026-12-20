// M12: limitte kahve köşesine yürüme (model tarafı) ve yürüyüş süresinin yerleşimden hesaplanması.
import type { Olay } from '@ofis/contracts';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneModeli, yerlesimdenYurumeSuresi } from '../src/index.js';
import type { KarakterIstegi, ModelCiktisi } from '../src/index.js';

const kosu = { provider: 'demo', accountId: 'demo', runId: 'r1', seq: 0, ts: 0 } as const;

function karakter(c: ModelCiktisi[]): KarakterIstegi {
  const k = c.find((x): x is KarakterIstegi => x.tur === 'karakter');
  if (!k) throw new Error('karakter isteği yok');
  return k;
}

function modelKur(): SahneModeli {
  return new SahneModeli({ gmId: 'gm', calisanlar: ['seo'], projeler: [{ id: 'site', durum: 'aktif' }, { id: 'salon-p', durum: 'beklemede' }] });
}

const limit = { ...kosu, type: 'rate_limit', status: 'rejected', resetsAt: 1_900_000_000 } as Olay;

describe('limitte kahve köşesi', () => {
  it('masadaki karakter limitte kahveye yürür, ayakta durur; sonraki etkinlikte koltuğuna döner', () => {
    const m = modelKur();
    m.uygula({ type: 'adim.basladi', ts: 0, gorevId: 'g', runId: 'r1', calisanId: 'site' } as Olay);
    const k = karakter(m.uygula(limit));
    expect(k.yuruyus).toEqual({ tur: 'kahve' });
    expect(k.gosterim.konum).toBe('kahve');
    expect(k.gosterim.poz).toBe('ayakta-kahve');
    expect(k.gosterim.balon).toMatch(/Limit/);
    // İkinci limit yeniden yürütmez.
    expect(karakter(m.uygula(limit)).yuruyus).toBeUndefined();
    const donus = karakter(m.uygula({ ...kosu, type: 'reasoning', seq: 2 } as Olay));
    expect(donus.yuruyus).toEqual({ tur: 'koltuk' });
    expect(donus.gosterim.konum).toBe('masa');
  });

  it('salondaki karakter limitte yerinde kalır (yürüyüş yok)', () => {
    const m = modelKur();
    m.uygula({ type: 'adim.basladi', ts: 0, gorevId: 'g', runId: 'r1', calisanId: 'salon-p' } as Olay);
    const k = karakter(m.uygula(limit));
    expect(k.yuruyus).toBeUndefined();
    expect(k.gosterim.konum).toBe('kanepe');
  });

  it('kahve yürüyüşü yerleşimden: navGraph yolu + salon içi düz parça, 1,8 m/s', () => {
    const g = onerilenOfis();
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
    const sure = yerlesimdenYurumeSuresi(y);
    const gidis = sure('ark-sso', { tur: 'kahve' });
    const donus = sure('ark-sso', { tur: 'koltuk' });
    expect(gidis).toBeGreaterThan(5000);
    expect(Math.abs(gidis - donus) / gidis).toBeLessThan(0.25);
  });
});
