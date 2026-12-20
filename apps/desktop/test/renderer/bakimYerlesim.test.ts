// 12 aylık bakım görünümü saf yerleşimi: ay listesi, dört satır, ay dışı kayıtlar.
import { describe, expect, it } from 'vitest';
import type { BakimSeritSonucu } from '@ofis/contracts';
import { ayListesi, seritYerlesimi } from '../../src/renderer/sekmeler/musteriler/bakimYerlesim.js';

const H = '11111111-1111-4111-8111-111111111111';
const O = '22222222-2222-4222-8222-222222222222';

function serit(ek: Partial<BakimSeritSonucu> = {}): BakimSeritSonucu {
  return { gizli: false, baslangicAy: '2026-11', aylar: 12, bakim: null, alacaklar: [], bitisler: [], odemeler: [], adimlar: [], ...ek };
}

describe('seritYerlesimi', () => {
  it('yıl sınırını aşan 12 ay üretir', () => {
    const a = ayListesi('2026-11');
    expect(a).toHaveLength(12);
    expect(a[0]).toBe('2026-11');
    expect(a[2]).toBe('2027-01');
    expect(a[11]).toBe('2027-10');
  });
  it('dönem başı/sonu, alacak, bitiş ve ödemeyi doğru aya koyar; pencere dışını yok sayar', () => {
    const y = seritYerlesimi(serit({
      bakim: { hizmetId: H, kokGun: '2025-01-05', donemler: [{ k: 3, baslangic: '2027-01-05', bitis: '2028-01-05', durum: 'gelecek' }, { k: 2, baslangic: '2026-01-05', bitis: '2027-01-05', durum: 'acik' }] },
      alacaklar: [{ odemeId: O, hizmetId: H, tutarKurus: 150000, paraBirimi: 'TRY', vade: '2026-12-10', durum: 'bekliyor', donemBitis: null, bolunenId: O }, { odemeId: O, hizmetId: H, tutarKurus: 1, paraBirimi: 'TRY', vade: '2030-01-01', durum: 'bekliyor', donemBitis: null, bolunenId: null }],
      bitisler: [{ hizmetId: H, bitis: '2027-03-01' }],
      odemeler: [{ odemeId: O, tutarKurus: 50000, paraBirimi: 'TRY', tarih: '2026-11-03' }],
    }));
    const [donem, alacak, bitis, odeme] = y.satirlar;
    expect(y.aylar).toHaveLength(12);
    expect(donem?.hucreler[2]?.map((o) => o.metin)).toEqual(['3. dönem başlar', '2. dönem biter · açık alacak']);
    expect(alacak?.hucreler[1]?.[0]?.metin).toContain('bekliyor');
    expect(alacak?.hucreler[1]?.[0]?.metin).toContain('bölünmüş');
    expect(alacak?.hucreler.flat()).toHaveLength(1);
    expect(bitis?.hucreler[4]).toHaveLength(1);
    expect(odeme?.hucreler[0]?.[0]?.ton).toBe('iyi');
  });
  it('gizli ya da boş görünümde ay üretmez', () => {
    expect(seritYerlesimi(serit({ baslangicAy: null })).aylar).toEqual([]);
  });
});
