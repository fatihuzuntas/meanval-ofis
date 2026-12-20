// Telefonda tamamlanan saatli yapılacak: röle planı hemen yenilenir, tamamlanan işin bildirimi gitmez.
import { describe, expect, it, vi } from 'vitest';
import { kimlikUret } from '@ofis/mobil-protokol';
import { dagiticiKur, type DagiticiKurulumu } from '../../src/mobil/dagit.js';
import type { IslemBaglami } from '../../src/mobil/gelen.js';

function kur(durum: 'tamam' | 'ret') {
  const yenile = vi.fn(async () => undefined);
  const bugun = vi.fn(async () => undefined);
  const cihaz = { id: 'tel-1' };
  const dagit = dagiticiKur({
    bugun: { notTamamla: () => (durum === 'tamam' ? { durum } : { durum, kod: 'yok' }) },
    push: { yenile },
    anliklar: { bugun },
    cihaz: () => cihaz,
  } as unknown as DagiticiKurulumu);
  return { dagit, yenile, bugun, cihaz };
}

const baglam = { cihazId: 'tel-1', zaman: 0, cevrimdisi: false } as IslemBaglami;

describe('not.tamamla push planı', () => {
  it('başarılı tamamlamada push planı hemen yenilenir', async () => {
    const { dagit, yenile, bugun, cihaz } = kur('tamam');
    await dagit({ tur: 'not.tamamla', islemId: kimlikUret(), notId: 'n1', revizyon: 1 }, baglam);
    expect(bugun).toHaveBeenCalledOnce();
    expect(yenile).toHaveBeenCalledWith(cihaz);
  });

  it('reddedilen tamamlamada plan yenilenmez', async () => {
    const { dagit, yenile } = kur('ret');
    await dagit({ tur: 'not.tamamla', islemId: kimlikUret(), notId: 'n1', revizyon: 1 }, baglam);
    expect(yenile).not.toHaveBeenCalled();
  });
});
