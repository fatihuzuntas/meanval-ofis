import { expect, it } from 'vitest';
import { gunlukOzetParcasi, type OzetKurumu, type OzetProjesi } from '../../src/ozet/gorunum.js';

const pencere = { ilkGun: '2026-11-21', sonGun: '2026-11-22' };

function kurum(id: string, projeler: OzetProjesi[] = []): OzetKurumu {
  return { id, ad: `Kurum ${id}`, biten: 0, bekleyen: 0, calisan: 0, vade: 0, projeler };
}

it('4096 sınırında kurumları bütün tutar; tek büyük bloğu kurum içinde özetler', () => {
  const projeler = (oneki: string): OzetProjesi[] => Array.from({ length: 100 }, (_, i) => ({
    id: `${oneki}-${i}`, ad: `${oneki} ${i} ${'U'.repeat(76)}`, hassas: false, durum: 'aktif', rol: 'Sorumlu',
  }));
  const bloklar = [kurum('b', projeler('Beta')), { ...kurum('kisisel'), vade: 3 }, kurum('bos'), kurum('a', projeler('Alfa'))];
  const ilk = gunlukOzetParcasi(pencere, bloklar, null, null);
  expect(ilk?.text).toContain('Telafi özeti · 2026-11-21 – 2026-11-22');
  expect(ilk?.text).toMatch(/\+ \d+ proje/);
  expect(ilk?.text).toContain('Kurum a');
  expect(ilk?.text).not.toMatch(/Kurum b|Kurum bos|Kişisel/);
  expect(ilk?.sonrakiImlec).toBe('a');
  const ikinci = gunlukOzetParcasi(pencere, bloklar, null, ilk!.sonrakiImlec!);
  expect(ikinci?.text).toContain('Kurum b');
  expect(ikinci?.text).not.toMatch(/Kurum a|Kurum bos/);
  const son = ikinci?.sonrakiImlec === undefined ? ikinci : gunlukOzetParcasi(pencere, bloklar, null, ikinci.sonrakiImlec);
  expect(son?.text).toMatch(/Kişisel\nVade: 3$/);
  expect(son?.sonrakiImlec).toBeUndefined();
  for (const p of [ilk, ikinci, son]) expect(p!.text.length).toBeLessThanOrEqual(4096);
});

it('hassas projede kimlik, durum ve rol; kayıt modunda takma ad ve nötr rol kullanır', () => {
  const bloklar = [kurum('a', [
    { id: 'hassas-proje', ad: 'Gerçek Proje', durum: 'aktif', rol: 'Proje Sorumlusu', hassas: true },
    { id: 'log-proje', ad: 'Rapor\nhttps://yerel.test', durum: 'gecici', rol: '/tmp/host.log', hassas: false },
  ]), { ...kurum('kisisel'), vade: 3 }];
  const acik = gunlukOzetParcasi(pencere, bloklar, null, null)?.text;
  expect(acik).toContain('hassas-proje · Aktif · Proje Sorumlusu');
  expect(acik).not.toMatch(/Gerçek Proje|Rapor|https:|host\.log/);
  const kayit = gunlukOzetParcasi(pencere, bloklar, { 'Kurum a': 'Kurum B', 'hassas-proje': 'Proje A' }, null)?.text;
  expect(kayit).toContain('Kurum B');
  expect(kayit).toContain('Proje A · Aktif · Sorumlu');
  expect(kayit).not.toMatch(/Kurum a|hassas-proje|Kişisel/);
});
