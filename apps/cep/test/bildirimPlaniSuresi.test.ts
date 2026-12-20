// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MacYuk } from '@ofis/mobil-protokol';
import { macYukUygula, type CepAnlik } from '../src/cekirdek/durum.js';
import { CepSaglayici, type TarayiciYuzeyi } from '../src/bilesenler/CepBaglami.js';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { Bugun } from '../src/ekranlar/Bugun.js';
import { bugunPaketi, ElleSaat, eslenmisDepo, jsonYanit, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const tarayici: TarayiciYuzeyi = {
  bildirimIzni: () => 'granted',
  bildirimIzniIste: async () => 'granted',
  swKaydi: async () => null,
};
const MAC_ACIK: Partial<CepAnlik> = { mac: { cevrimici: true, sonGorulme: null } };
const an = (s: string): number => Date.parse(`${s}+03:00`);
const HAZIR = /tarihine kadar hazır/;
const DOLDU = /Son bildirim planının süresi doldu/;
const YOK = 'Bildirim planı yok.';

async function kur(bitis: number | null, role = new SahteRole()) {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  const istemci = new CepIstemcisi({
    depo: e.depo,
    fetch: role.fetch,
    wsFabrikasi: (u) => new SahteWs(u),
    zaman: new ElleSaat(),
    saat: () => Date.now(),
    kok: ROLE,
  });
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(an('2027-01-15T10:00:00'));
  uygula(istemci, bugunPaketi(0, { pushPlaniBitis: bitis }));
  const gezinme = { ekran: 'bugun' as const, taslak: null, git: vi.fn() };
  const govde: ReactElement = createElement(Bugun);
  render(createElement(CepSaglayici, { istemci, gezinme, tarayici, children: govde }));
  return istemci;
}

function uygula(istemci: CepIstemcisi, yuk: MacYuk): void {
  istemci.durum.guncelle((a) => ({ ...(macYukUygula(a, yuk, Date.now())?.anlik ?? a), hazir: true, eslesme: 'etkin', ...MAC_ACIK }));
}

// useSimdi'nin 30 sn'lik tiki tam `zaman` anında düşer: saat 30 sn öncesine kurulur, sonra ilerletilir.
const ilerlet = (zaman: string) => act(async () => {
  vi.setSystemTime(an(zaman) - 30_000);
  vi.advanceTimersByTime(30_000);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Bugün: bildirim planı süresi', () => {
  it('plan yoksa "Bildirim planı yok." ve paket tarihi görünür', async () => {
    await kur(null);
    expect(screen.getByText(new RegExp(`^${YOK.replace('.', '\\.')} Paket: `))).toBeTruthy();
    expect(screen.queryByText(HAZIR)).toBeNull();
    expect(screen.queryByText(DOLDU)).toBeNull();
  });

  it('gelecek bitişte "hazır" metni ve paket tarihi görünür', async () => {
    await kur(an('2027-01-15T12:00:00'));
    const not = screen.getByText(HAZIR);
    expect(not.textContent).toMatch(/Paket: /);
    expect(screen.queryByText(DOLDU)).toBeNull();
  });

  it('bitişe ulaşılan ilk tikte "hazır" kalkar, uyarı yeni paket gelmeden görünür', async () => {
    await kur(an('2027-01-15T10:00:30'));
    expect(screen.getByText(HAZIR)).toBeTruthy();
    await ilerlet('2027-01-15T10:00:30');
    expect(Date.now()).toBe(an('2027-01-15T10:00:30'));
    expect(screen.queryByText(HAZIR)).toBeNull();
    const not = screen.getByText(DOLDU);
    expect(not.textContent).toMatch(/15 Oca/);
    expect(not.textContent).toMatch(/Paket: /);
  });

  it('bitişten sonra de uyarı kalır; yeni paket plan uzatınca "hazır" döner', async () => {
    const istemci = await kur(an('2027-01-15T10:00:30'));
    await ilerlet('2027-01-15T11:00:00');
    expect(screen.getByText(DOLDU)).toBeTruthy();
    act(() => uygula(istemci, bugunPaketi(1, { pushPlaniBitis: an('2027-01-16T10:00:00') })));
    expect(screen.queryByText(DOLDU)).toBeNull();
    expect(screen.getByText(HAZIR)).toBeTruthy();
  });

  it('röle durumundaki güncel bitiş eski Bugün paketindeki planın yerine geçer', async () => {
    let bitis: number | null = an('2027-01-16T10:00:00');
    const role = new SahteRole().yol('GET', '/v1/durum', () =>
      jsonYanit({ macCevrimici: true, macSonGorulme: null, bekleyenTm: 0, bekleyenMt: 0, pushPlaniBitis: bitis, pushDurumu: 'gecerli' }),
    );
    const istemci = await kur(null, role);
    expect(screen.getByText(new RegExp(`^${YOK.replace('.', '\\.')} Paket: `))).toBeTruthy();
    await act(() => istemci.httpYokla(false));
    expect(screen.getByText(HAZIR)).toBeTruthy();
    bitis = null;
    await act(() => istemci.httpYokla(false));
    expect(screen.queryByText(HAZIR)).toBeNull();
    expect(screen.getByText(/^Bildirim planı yok\. Paket: /)).toBeTruthy();
  });
});
