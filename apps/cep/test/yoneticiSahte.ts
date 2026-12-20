// Yönetici testleri için örnek istek ve liste (protokol vektörüyle aynı alanlar).
import type { YoneticiIstegi, YoneticiListeYuku } from '@ofis/mobil-protokol';
import vektor from '../../../packages/mobil-protokol/test/vektorler/yonetici-onay.json' with { type: 'json' };

export { vektor };
export const ONCE = vektor.istek.bitisMs - 60_000;

export function ornekIstek(ek: Partial<YoneticiIstegi> = {}): YoneticiIstegi {
  const v = vektor.istek;
  return {
    istekId: v.istekId,
    komut: v.komut,
    cwd: v.cwd,
    isteyen: 'proje ai-ofis terminali',
    dogrulanmis: true,
    sureSn: v.sureSn,
    bitis: v.bitisMs,
    nonce: v.nonce,
    makineId: v.makineId,
    rozetler: [],
    ...ek,
  };
}

export function ornekListe(ek: Partial<YoneticiListeYuku> = {}): YoneticiListeYuku {
  return {
    tur: 'yonetici.liste',
    modRev: 1,
    rev: 1,
    kurulum: { durum: 'kurulu', parmakIzi: vektor.parmakIzi },
    istekler: [ornekIstek()],
    ...ek,
  };
}
