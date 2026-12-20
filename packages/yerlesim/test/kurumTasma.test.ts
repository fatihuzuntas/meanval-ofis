// Kurum odası kapasitesi (23 Kas 2026): örtük yerleşim odayı KURUM_ODASI_KAPASITE'de keser, "Ekip N" taşma odası açar.
import { describe, expect, it } from 'vitest';
import { KURUM_ODASI_KAPASITE, layout, onerilenOfis, sentetikEkipOdaId, sentetikOdaId } from '../src/index.js';
import type { KurumGirdisi, OdaGirdisi, ProjeGirdisi, Yerlesim } from '../src/index.js';

const GM = { id: 'genel-mudur', oda: 'yonetim', tur: 'yonetim' } as const;
const projeler = (n: number, kurum: string, onek = 'p'): ProjeGirdisi[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${onek}-${i}`, kurum, durum: 'aktif' }));
const projeSayisi = (y: Yerlesim, id: string): number =>
  y.yerler.filter((r) => r.bolge === id && r.projeId !== null && r.tur === 'koltuk').length;

function kur(kurumlar: KurumGirdisi[], odalar: OdaGirdisi[], p: ProjeGirdisi[]): Yerlesim {
  return layout(kurumlar, [{ id: 'yonetim', ad: 'GM' }, ...odalar], [GM], p);
}

describe('kurum odası kapasitesi', () => {
  it('1 prestijli kurum + 29 odasız aktif proje: hiçbir oda > 6, ≥ 5 oda, temsil kanat:<kurum>', () => {
    const y = kur([{ id: 'meanval', ad: 'Meanval', prestijli: true }], [], projeler(29, 'meanval'));
    const odalar = y.odalar.filter((o) => o.kurumId === 'meanval');
    expect(odalar.length).toBeGreaterThanOrEqual(5);
    for (const o of odalar) expect(o.oturanlar.length, o.id).toBeLessThanOrEqual(KURUM_ODASI_KAPASITE);
    expect(odalar.map((o) => o.oturanlar.length).reduce((a, b) => a + b, 0)).toBe(29);
    expect(y.odalar.find((o) => o.id === sentetikOdaId('meanval'))).toMatchObject({ prestijli: true, sentetik: true });
    expect(y.odalar.filter((o) => o.prestijli).map((o) => o.id)).toEqual([sentetikOdaId('meanval')]);
    const ekip = y.odalar.find((o) => o.id === sentetikEkipOdaId('meanval', 1));
    expect(ekip).toMatchObject({ ad: 'Meanval · Ekip 1', kurumId: 'meanval', sentetik: true, prestijli: false });
    expect(y.yerler.find((r) => r.sahip === 'p-6')).toMatchObject({ bolge: sentetikEkipOdaId('meanval', 1), kurumId: 'meanval' });
  });

  it('YAML odaları sırayla dolar, sonra Ekip odaları; çalışanlar kapasiteye sayılmaz', () => {
    const odalar: OdaGirdisi[] = [{ id: 'a', ad: 'A', kurum: 'k' }, { id: 'b', ad: 'B', kurum: 'k' }];
    const y = layout([{ id: 'k', ad: 'Kurum' }], [{ id: 'yonetim', ad: 'GM' }, ...odalar],
      [GM, { id: 'rol', oda: 'a' }], projeler(14, 'k'));
    expect(projeSayisi(y, 'a')).toBe(6);
    expect(projeSayisi(y, 'b')).toBe(6);
    expect(projeSayisi(y, sentetikEkipOdaId('k', 1))).toBe(2);
    expect(y.odalar.find((o) => o.id === 'a')?.oturanlar).toContain('rol');
    expect(y.odalar.some((o) => o.id === sentetikOdaId('k'))).toBe(false);
  });

  it('açık p.oda sınırsız kalır ve örtük yerleşimi doluluğa sayılır', () => {
    const acik = Array.from({ length: 8 }, (_, i): ProjeGirdisi => ({ id: `acik-${i}`, kurum: 'k', durum: 'aktif', oda: 'a' }));
    const y = kur([{ id: 'k', ad: 'Kurum' }], [{ id: 'a', ad: 'A', kurum: 'k' }], [...acik, ...projeler(3, 'k')]);
    expect(projeSayisi(y, 'a')).toBe(8);
    expect(projeSayisi(y, sentetikEkipOdaId('k', 1))).toBe(3);
  });

  it('Kişisel kurumu kapasitesiz (host suitOdaDolulugu ile aynı kural)', () => {
    const y = kur([{ id: 'kisisel', ad: 'Kişisel' }], [{ id: 'plan', ad: 'Plan', kurum: 'kisisel' }], projeler(9, 'kisisel'));
    expect(projeSayisi(y, 'plan')).toBe(9);
    expect(y.odalar.some((o) => o.id.includes(':ekip:'))).toBe(false);
  });

  it('tohum ofiste taşma odası açılmaz', () => {
    const g = onerilenOfis();
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
    expect(y.odalar.some((o) => o.id.includes(':ekip:'))).toBe(false);
  });
});
