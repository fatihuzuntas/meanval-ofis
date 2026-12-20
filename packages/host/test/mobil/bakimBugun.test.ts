import { BugunPaketYukuSemasi } from '@ofis/mobil-protokol';
import { expect, it } from 'vitest';
import { BugunKaynagi } from '../../src/mobil/bugun.js';
import { MobilDepo } from '../../src/mobil/depo.js';
import { bekciKur } from '../bakim/ortak.js';
import { H2 } from '../oneri/ortak.js';

it('bakım kalemi ve kartı Bugün paketinin alanlarını değiştirmez', () => {
  const k = bekciKur('2027-01-04');
  try {
    const bugun = new BugunKaynagi({
      depo: new MobilDepo(k.db), kasa: () => null, etkin: () => null, kayitModu: { acik: false, rev: 0 },
      kimlik: { sun: (_tur, id) => id, coz: (_tur, id) => id, ad: (_tur, _id, ad) => ad },
      hatirlatma: () => null, notlar: () => null, takvim: () => null, rutin: () => null, saat: () => k.durum.simdi,
      vadeler: () => [{ kaynak: 'customer_service', kaynakId: H2, kurum: 'meanval', yon: 'yenile',
        tur: 'bakim', vade: '2027-01-05', kalanGun: 1, dilim: 'gun_1_7', sinif: 'is' }],
    });
    const ek = { isTtlSaat: 24, pushPlaniBitis: null, onaySayisi: 0 };
    const once = bugun.paket('cihaz', ek);
    expect(k.bakim.tara().acilanAdet).toBe(1);
    const sonra = bugun.paket('cihaz', ek);
    expect(BugunPaketYukuSemasi.parse(sonra)).toEqual(sonra);
    expect(Object.keys(sonra)).toEqual(Object.keys(once));
    expect(sonra.vadeler).toEqual(once.vadeler);
    expect(sonra.vadeler).toEqual([{ sinif: 'is', id: `customer_service:${H2}`, tarih: '2027-01-05', baslik: 'bakim' }]);
  } finally {
    k.db.kapat();
  }
});
