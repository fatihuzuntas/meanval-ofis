// P2-3: rutin kartı kapalı olma nedenini ve haftalık/aylık günü taşır (sözleşmeyle doğrulanır).
import type { OfisYaml } from '@ofis/contracts';
import { RutinListeSonucuSemasi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { RutinServisi } from '../../src/rutinler/servis.js';

type Rutin = NonNullable<OfisYaml['rutinler']>[number];
const GUN0 = Date.parse('2026-11-22T06:00:00Z');
let db: Db | null = null;

function kartlar(veri: Partial<OfisYaml>) {
  db = dbAc(':memory:');
  migrationUygula(db);
  const s = new RutinServisi({
    db, etkin: () => veri as OfisYaml, olayYaz: () => undefined, baslat: async () => ({ gorevId: 'g' }), saat: () => GUN0,
  });
  return RutinListeSonucuSemasi.parse(s.liste()).rutinler;
}
const rutin = (ek: Partial<Rutin>): Rutin => ({ id: 'r', her: 'gun', saat: '09:00', calisan: 'yazar', ...ek });

afterEach(() => {
  db?.kapat();
  db = null;
});

describe('rutin kartı kapalı nedeni ve günü', () => {
  it('ayarda açılmamış rutin "ayarda_kapali", etkin rutin nedensiz', () => {
    const [kapali, acik] = kartlar({ rutinler: [rutin({ id: 'a' }), rutin({ id: 'b', etkin: true })] });
    expect(kapali).toMatchObject({ etkin: false, kapaliNedeni: 'ayarda_kapali' });
    expect(acik?.etkin).toBe(true);
    expect(acik?.kapaliNedeni).toBeUndefined();
  });

  it('projeli rol çalışanına bağlı etkin rutin "proje_secimi" nedeniyle kapalı', () => {
    const [k] = kartlar({
      calisanlar: [{ id: 'yazar', projeler: 'tum-aktif' }] as unknown as OfisYaml['calisanlar'],
      rutinler: [rutin({ etkin: true })],
    });
    expect(k).toMatchObject({ etkin: false, kapaliNedeni: 'proje_secimi', sonraki: null });
  });

  it('proje verilmiş projeli rol rutini etkin, nedensiz ve kartta projeId taşır', () => {
    const [k] = kartlar({
      projeler: { p1: { kurum: 'meanval', durum: 'aktif' } } as unknown as OfisYaml['projeler'],
      calisanlar: [{ id: 'yazar', projeler: ['p1'] }] as unknown as OfisYaml['calisanlar'],
      rutinler: [rutin({ etkin: true, proje: 'p1', istem: 'Gizli istem', aralikGun: 3 })],
    });
    expect(k).toMatchObject({ etkin: true, projeId: 'p1', aralikGun: 3 });
    expect(k?.kapaliNedeni).toBeUndefined();
    expect(k?.sonraki).not.toBeNull();
    expect(JSON.stringify(k)).not.toContain('Gizli istem');
  });

  it('haftalık ve aylık rutin günü varsayılanıyla taşınır; günlükte gün yok', () => {
    const [h, hv, a, g] = kartlar({ rutinler: [
      rutin({ id: 'h', her: 'hafta', gunu: 5 }), rutin({ id: 'hv', her: 'hafta' }),
      rutin({ id: 'a', her: 'ay', gunu: 15 }), rutin({ id: 'g' }),
    ] });
    expect([h?.gunu, hv?.gunu, a?.gunu, g?.gunu]).toEqual([5, 1, 15, undefined]);
  });
});
