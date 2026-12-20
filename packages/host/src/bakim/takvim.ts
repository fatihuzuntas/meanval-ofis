import type { BakimKalemTuru, BakimTakvimAdimi } from '@ofis/contracts';

export function takvimAdimi(tur: BakimKalemTuru, kalanGun: number): BakimTakvimAdimi | null {
  if (tur === 'bakim') {
    if (kalanGun > 45) return null;
    if (kalanGun > 30) return 'fiyat_onerisi';
    if (kalanGun > 7) return 'taslak';
    if (kalanGun > 0) return 'hatirlatma';
    if (kalanGun <= -30) return 'gecikme_30';
    if (kalanGun <= -7) return 'gecikme_7';
    return 'vade';
  }
  if (kalanGun > 30) return null;
  if (tur === 'biz_oder_yansit') {
    if (kalanGun > 7) return 'tahsilat_taslagi';
    return kalanGun > 0 ? 'saglayicida_yenile' : 'gozlem_dogrular';
  }
  if (kalanGun > 7) return 'musteriye_haber';
  return kalanGun > 0 ? 'musteriye_haber_tekrar' : 'bitis_gecti';
}
