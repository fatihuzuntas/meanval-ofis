import { expect, it } from 'vitest';
import { takvimAdimi } from '../../src/bakim/takvim.js';

it.each([
  [46, null, null, null], [45, 'fiyat_onerisi', null, null], [31, 'fiyat_onerisi', null, null],
  [30, 'taslak', 'tahsilat_taslagi', 'musteriye_haber'], [8, 'taslak', 'tahsilat_taslagi', 'musteriye_haber'],
  [7, 'hatirlatma', 'saglayicida_yenile', 'musteriye_haber_tekrar'], [1, 'hatirlatma', 'saglayicida_yenile', 'musteriye_haber_tekrar'],
  [0, 'vade', 'gozlem_dogrular', 'bitis_gecti'], [-6, 'vade', 'gozlem_dogrular', 'bitis_gecti'],
  [-7, 'gecikme_7', 'gozlem_dogrular', 'bitis_gecti'], [-29, 'gecikme_7', 'gozlem_dogrular', 'bitis_gecti'],
  [-30, 'gecikme_30', 'gozlem_dogrular', 'bitis_gecti'],
] as const)('vade günü farkı %i', (kalanGun, bakim, biz, musteri) => {
  expect(takvimAdimi('bakim', kalanGun)).toBe(bakim);
  expect(takvimAdimi('biz_oder_yansit', kalanGun)).toBe(biz);
  expect(takvimAdimi('musteri_oder', kalanGun)).toBe(musteri);
});
