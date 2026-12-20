// Bulgu 10 (dalga 2): host girdisi yeniden çekilip uygulanırken süren koşunun runId → çalışan eşlemesi ve canlı
// olay durumu (uygulama portu) korunur; yeniden çekmeden sonra gelen izin olayı karaktere ulaşır.
import type { Olay } from '@ofis/contracts';
import { onerilenOfis } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';

const kosu = (type: string, runId: string, ek: Record<string, unknown> = {}): Olay =>
  ({ type, ts: 1, provider: 'claude', accountId: 'a', runId, seq: 0, ...ek } as Olay);
const ilerlet = (d: SahneDenetcisi, ms: number): void => {
  for (let t = 0; t < ms; t += 50) d.adim(50);
};
const durumu = (d: SahneDenetcisi, id: string): string | undefined => d.karakterDurumlari().find((k) => k.id === id)?.gosterim.durum;

describe('bulgu 10 · yeniden çekme canlı koşu durumunu korur', () => {
  it('başlangıç yeniden çekmeden önce, izin bekleme sonra: karakter onay bekliyor görünür', () => {
    const d = new SahneDenetcisi({ kayitModu: false });
    d.girdiAyarla(onerilenOfis());
    d.olayGonder({ type: 'adim.basladi', ts: 1, gorevId: 'g1', runId: 'r1', calisanId: 'planlayici' } as Olay);
    d.olayGonder(kosu('started', 'r1'));
    ilerlet(d, 2000);
    expect(durumu(d, 'planlayici')).toBe('basladi');

    // Envantere proje eklendi: girdi yeniden çekildi (host anlığı bu koşuyu henüz göstermiyor).
    const yeni = onerilenOfis();
    yeni.projeler.push({ id: 'yeni-proje', kurum: 'meanval', durum: 'aktif' });
    d.girdiAyarla(yeni);
    expect(durumu(d, 'planlayici')).not.toBe('bosta');

    d.olayGonder(kosu('waiting_permission', 'r1', { reqId: 'q1', tur: 'deploy', ozet: 'x' }));
    ilerlet(d, 2000);
    expect(durumu(d, 'planlayici')).toBe('onay_bekliyor');

    d.olayGonder(kosu('permission_resolved', 'r1', { reqId: 'q1', karar: 'onay' }));
    d.olayGonder(kosu('done', 'r1'));
    ilerlet(d, 2000);
    expect(durumu(d, 'planlayici')).toBe('bitti');
    d.birak();
  });

  it('çalışan uygulamanın portu yeniden çekmeden sonra da görünür', () => {
    const d = new SahneDenetcisi({ kayitModu: false });
    d.girdiAyarla(onerilenOfis());
    d.olayGonder({ type: 'calistir.durum', ts: 1, projeId: 'ekin', durum: 'hazir', port: 4110 } as unknown as Olay);
    ilerlet(d, 100);
    const portVar = (): boolean => d.ekler().some((e) => JSON.stringify(e).includes('4110'));
    expect(portVar()).toBe(true);
    const yeni = onerilenOfis();
    yeni.projeler.push({ id: 'yeni-proje', kurum: 'meanval', durum: 'aktif' });
    d.girdiAyarla(yeni);
    ilerlet(d, 100);
    expect(portVar()).toBe(true);
    d.birak();
  });

  it('kayıt modu değişimi canlı durumu taşımaz (temiz başlangıç korunur)', () => {
    const d = new SahneDenetcisi({ kayitModu: false });
    d.girdiAyarla(onerilenOfis());
    d.olayGonder({ type: 'adim.basladi', ts: 1, gorevId: 'g1', runId: 'r1', calisanId: 'planlayici' } as Olay);
    d.olayGonder(kosu('started', 'r1'));
    ilerlet(d, 2000);
    d.kayitModuAyarla(true);
    d.olayGonder(kosu('waiting_permission', 'r1', { reqId: 'q1', tur: 'deploy', ozet: 'x' }));
    ilerlet(d, 2000);
    expect(durumu(d, 'planlayici')).not.toBe('onay_bekliyor');
    d.birak();
  });
});
