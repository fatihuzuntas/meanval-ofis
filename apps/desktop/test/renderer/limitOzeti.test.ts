// @vitest-environment jsdom
// Canlı 6 bulgu F: hesap limitindeki çalışan sahne özetinde "1 kişi çalışıyor" diye sayılıyordu, olay akışında
// limit olayı "Adım hata verdi" yazıyordu. Limit ayrı sayılır ve ayrı metinle yazılır.
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { akisSatirlari } from '../../src/renderer/sekmeler/canli/canliDurum.js';
import { onerilenOfis } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { useSahneDeposu } from '../../src/renderer/sahne/depo.js';
import { SahneAraclari } from '../../src/renderer/sahne/SahneKatmani.js';

afterEach(cleanup);

function limiteSok(d: SahneDenetcisi): void {
  d.olayGonder({ type: 'gorev.basladi', ts: 1, gorevId: 'g1', calisanId: 'seo-geo' } as never);
  d.olayGonder({ type: 'adim.basladi', ts: 2, gorevId: 'g1', runId: 'r1', calisanId: 'seo-geo', ozet: 'İş' } as never);
  d.olayGonder({ type: 'started', ts: 3, provider: 'demo', accountId: 'demo', runId: 'r1', seq: 0 } as never);
  d.olayGonder({
    type: 'adim.hata', ts: 4, gorevId: 'g1', runId: 'r1', calisanId: 'seo-geo', durum: 'limit_bekliyor', neden: 'limitli',
  } as never);
}

describe('Limit durumu çalışıyor sayılmaz (canlı 6 F)', () => {
  it('denetçi özeti: limitteki çalışan calisan değil limitte sayılır', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    limiteSok(d);
    for (let i = 0; i < 40; i += 1) d.adim(250);
    expect(d.karakterDurumlari().find((k) => k.id === 'seo-geo')?.gosterim.durum).toBe('limit');
    expect(d.ozet()).toMatchObject({ calisan: 0, limitte: 1 });
    d.birak();
  });

  it('üst bar özeti limit bekleyeni ayrı yazar', () => {
    render(createElement(SahneAraclari, { olaylar: undefined }));
    act(() => useSahneDeposu.getState().ac(true));
    act(() => useSahneDeposu.getState().ozetAyarla(0, 0, 1));
    expect(screen.getByText('1 kişi limit bekliyor')).toBeTruthy();
    expect(screen.queryByText(/kişi çalışıyor/)).toBeNull();
    act(() => useSahneDeposu.getState().ozetAyarla(2, 0, 1));
    expect(screen.getByText('2 kişi çalışıyor · 1 kişi limit bekliyor')).toBeTruthy();
    act(() => useSahneDeposu.getState().ozetAyarla(0, 0, 0));
    expect(screen.getByText('Herkes oturuyor')).toBeTruthy();
  });

  it('olay akışı limit olayını "Adım hata verdi" diye yazmaz', () => {
    const olay = (id: number, ek: Record<string, unknown>): KayitliOlay =>
      ({ id, ts: id, type: 'adim.hata', gorevId: 'g1', runId: 'r1', calisanId: 'seo-geo', ...ek }) as unknown as KayitliOlay;
    const [gercek, bekliyor, limitli] = akisSatirlari([
      olay(3, { durum: 'hata', neden: 'hata' }), olay(2, { durum: 'limit_bekliyor' }), olay(1, { neden: 'limitli' }),
    ].reverse());
    expect(limitli?.metin).toBe('Adım limit bekliyor');
    expect(bekliyor?.metin).toBe('Adım limit bekliyor');
    expect(gercek?.metin).toBe('Adım hata verdi');
  });
});
