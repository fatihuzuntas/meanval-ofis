// Terminal geçmişinin gün grupları: Bugün/Dün/haftanın günü/tarih, süren oturum Bugün'de, sıra.
import { describe, expect, it } from 'vitest';
import { gunEtiketi, gunlereBol } from '../../src/renderer/sekmeler/terminal/gunGruplari.js';

// 13 Aralık 2026 Pazar, yerel 15:00.
const SIMDI = new Date(2026, 11, 13, 15, 0).getTime();
const gun = (g: number, ay = 11, yil = 2026) => new Date(yil, ay, g).getTime();
const saat = (g: number, s: number) => new Date(2026, 11, g, s, 30).getTime();

describe('gunEtiketi', () => {
  it('bugün, dün ve hafta içi günler', () => {
    expect(gunEtiketi(gun(13), SIMDI)).toBe('Bugün');
    expect(gunEtiketi(gun(12), SIMDI)).toBe('Dün · Cumartesi');
    expect(gunEtiketi(gun(11), SIMDI)).toBe('Cuma');
    expect(gunEtiketi(gun(7), SIMDI)).toBe('Pazartesi');
  });
  it('bir haftadan eskisi tarihle; başka yılsa yıl da yazılır', () => {
    expect(gunEtiketi(gun(6), SIMDI)).toBe('6 Aralık Pazar');
    expect(gunEtiketi(gun(30, 11, 2025), SIMDI)).toBe('30 Aralık 2025 Salı');
  });
  it('gelecekteki zaman (saat kayması) Bugün sayılır', () => {
    expect(gunEtiketi(gun(14), SIMDI)).toBe('Bugün');
  });
});

describe('gunlereBol', () => {
  interface O { id: string; son: number; canli?: boolean }
  const zaman = (o: O) => o.son;
  const canli = (o: O) => o.canli === true;

  it('son etkinliğe göre gruplar, yeniden eskiye; grup içi sıra korunur', () => {
    const ogeler: O[] = [
      { id: 'a', son: saat(13, 9) }, { id: 'b', son: saat(11, 20) }, { id: 'c', son: saat(13, 1) }, { id: 'd', son: saat(12, 23) },
    ];
    const g = gunlereBol(ogeler, zaman, SIMDI, canli);
    expect(g.map((x) => x.etiket)).toEqual(['Bugün', 'Dün · Cumartesi', 'Cuma']);
    expect(g[0]?.ogeler.map((o) => o.id)).toEqual(['a', 'c']);
  });

  it('3 gün önce açılıp bugün süren oturum Bugün\'e gelir', () => {
    // Son etkinlik bugün: açılış günü önemsiz.
    const bugunSuren = gunlereBol([{ id: 'eski', son: saat(13, 11) }], zaman, SIMDI);
    expect(bugunSuren[0]?.etiket).toBe('Bugün');
    // Canlı ama son etkinliği eski: yine Bugün.
    const canliEski = gunlereBol([{ id: 'c', son: saat(10, 8), canli: true }, { id: 'b', son: saat(10, 9) }], zaman, SIMDI, canli);
    expect(canliEski.map((x) => [x.etiket, x.ogeler.map((o) => o.id)])).toEqual([['Bugün', ['c']], ['Perşembe', ['b']]]);
  });

  it('boş girdi boş grup listesi', () => {
    expect(gunlereBol([], zaman, SIMDI)).toEqual([]);
  });
});
