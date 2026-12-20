import { expect, it } from 'vitest';
import { gunlukOzetAni, gunlukPencere, sonraki } from '../../src/zamanlayici/gunluk.js';

const utc = (zaman: string) => Date.parse(`${zaman}Z`);

it('İstanbul 09:00 ve gün devrini makinenin yerel saatinden bağımsız çözer', () => {
  expect(sonraki(utc('2026-11-22T05:59:59.999'))).toBe(utc('2026-11-22T06:00:00'));
  expect(sonraki(utc('2026-11-22T06:00:00'))).toBe(utc('2026-11-23T06:00:00'));
  expect(sonraki(utc('2026-12-31T22:00:00'))).toBe(utc('2027-01-01T06:00:00'));
});

it('ilk onaydan önceki günleri dışarıda tutar ve kaçan günleri tek telafi penceresine alır', () => {
  const etkinlesme = utc('2026-11-22T04:00:00');
  expect(gunlukPencere(utc('2026-11-22T05:59:00'), etkinlesme, null)).toBeNull();
  expect(gunlukPencere(utc('2026-11-22T06:00:00'), etkinlesme, null)).toEqual({ ilkGun: '2026-11-22', sonGun: '2026-11-22' });
  expect(gunlukPencere(utc('2026-11-25T05:00:00'), etkinlesme, '2026-11-22')).toEqual({ ilkGun: '2026-11-23', sonGun: '2026-11-24' });
  expect(gunlukPencere(utc('2026-11-25T05:00:00'), etkinlesme, '2026-11-24')).toBeNull();
});

it('kusur 11: özet saati yapılandırılabilir (telegram.gunlukOzet); varsayılan 09:00 değişmez', () => {
  const etkinlesme = utc('2026-11-22T04:00:00');
  // 08:00 İstanbul = 05:00Z; 08:05'te o gün pencerede, 07:59'da değil.
  expect(gunlukOzetAni('2026-11-23', '08:00')).toBe(utc('2026-11-23T05:00:00'));
  expect(gunlukOzetAni('2026-11-23', '23:30')).toBe(utc('2026-11-23T20:30:00'));
  expect(gunlukOzetAni('2026-11-23')).toBe(utc('2026-11-23T06:00:00'));
  expect(gunlukPencere(utc('2026-11-23T05:05:00'), etkinlesme, '2026-11-22', '08:00')).toEqual({ ilkGun: '2026-11-23', sonGun: '2026-11-23' });
  expect(gunlukPencere(utc('2026-11-23T04:59:00'), etkinlesme, '2026-11-22', '08:00')).toBeNull();
  expect(gunlukPencere(utc('2026-11-23T05:05:00'), etkinlesme, '2026-11-22')).toBeNull();
  expect(sonraki(utc('2026-11-23T05:05:00'), '08:00')).toBe(utc('2026-11-24T05:00:00'));
});
