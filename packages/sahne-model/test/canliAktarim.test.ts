// Bulgu 10 (dalga 2): girdi yenilenince yeni model önceki modelin canlı durumunu (etkin koşu eşlemesi,
// karakter etkinliği, uygulama portu, ipucu) devralır; yeni girdide olmayan karakter/proje taşınmaz.
import type { Olay } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { SahneModeli } from '../src/index.js';
import type { KarakterIstegi, ModelCiktisi } from '../src/index.js';

const kosu = { provider: 'demo', accountId: 'demo', runId: 'r1', seq: 0, ts: 0 } as const;

function modelKur(projeler: ReadonlyArray<{ id: string; durum: 'aktif' }>, onceki?: SahneModeli): SahneModeli {
  return new SahneModeli({ gmId: 'gm', calisanlar: ['seo'], projeler, onceki });
}

function karakter(c: ModelCiktisi[]): KarakterIstegi | undefined {
  return c.find((x): x is KarakterIstegi => x.tur === 'karakter');
}

describe('bulgu 10 · SahneModeli canlı durum aktarımı', () => {
  it('etkin koşu eşlemesi yeni modele geçer; izin olayı aynı karaktere ulaşır', () => {
    const eski = modelKur([{ id: 'site', durum: 'aktif' }]);
    eski.uygula({ type: 'adim.basladi', ts: 0, gorevId: 'g', runId: 'r1', calisanId: 'seo' } as Olay);
    eski.uygula({ ...kosu, type: 'started' });
    const yeni = modelKur([{ id: 'site', durum: 'aktif' }, { id: 'yeni', durum: 'aktif' }], eski);
    expect(yeni.baslangic('seo').durum).toBe('basladi');
    const c = yeni.uygula({ ...kosu, type: 'waiting_permission', reqId: 'q', tur: 'deploy', ozet: 'x' });
    expect(karakter(c)?.karakterId).toBe('seo');
    expect(karakter(c)?.gosterim.durum).toBe('onay_bekliyor');
  });

  it('uygulama portu taşınır; yeni girdide olmayan proje ve koşusu taşınmaz', () => {
    const eski = modelKur([{ id: 'site', durum: 'aktif' }, { id: 'giden', durum: 'aktif' }]);
    eski.uygula({ type: 'calistir.durum', ts: 0, projeId: 'site', durum: 'hazir', port: 4110 } as unknown as Olay);
    eski.uygula({ type: 'adim.basladi', ts: 0, gorevId: 'g', runId: 'r2', calisanId: 'giden' } as Olay);
    const yeni = modelKur([{ id: 'site', durum: 'aktif' }], eski);
    expect(yeni.proje('site')?.uygulamaPort).toBe(4110);
    expect(yeni.karakterIdleri()).not.toContain('giden');
    expect(yeni.uygula({ ...kosu, runId: 'r2', type: 'started' })).toEqual([]);
  });
});
