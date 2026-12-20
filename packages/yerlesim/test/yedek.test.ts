// Canlı sahnenin nötr yedek girdisi (`yedekOfis`): kurgusal kurum/proje yok; demo tohumu (`onerilenOfis`) ayrı kalır.
import { describe, expect, it } from 'vitest';
import { GM_ID, layout, onerilenOfis, yedekOfis } from '../src/index.js';

describe('yedekOfis', () => {
  it('yalnız meanval + kisisel kurumu, genel müdür, proje yok; yalnız paketli meanval amblem taşır', () => {
    const g = yedekOfis();
    expect(g.kurumlar.map((k) => k.id)).toEqual(['meanval', 'kisisel']);
    expect(g.kurumlar.filter((k) => k.amblem !== undefined).map((k) => k.id)).toEqual(['meanval']);
    expect(g.projeler).toEqual([]);
    expect(g.calisanlar).toEqual([{ id: GM_ID, oda: 'yonetim', tur: 'yonetim' }]);
  });

  it('layout() ile kurulur ve her çağrıda yeni kopya verir', () => {
    const g = yedekOfis();
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu: false });
    expect(y.odalar.length).toBeGreaterThan(0);
    g.kurumlar.push({ id: 'x', ad: 'X' });
    expect(yedekOfis().kurumlar).toHaveLength(2);
  });

  it('demo tohumu kalır: onerilenOfis daha zengin; amblem anahtarı yalnız paketli meanval\'de', () => {
    const t = onerilenOfis();
    expect(t.kurumlar.length).toBeGreaterThan(2);
    expect(t.projeler.length).toBeGreaterThan(0);
    expect(t.kurumlar.filter((k) => k.amblem !== undefined).map((k) => k.id)).toEqual(['meanval']);
  });
});
