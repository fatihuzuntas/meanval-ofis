// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MacYuk } from '@ofis/mobil-protokol';
import { macYukUygula, type CepAnlik } from '../src/cekirdek/durum.js';
import { CepSaglayici, type TarayiciYuzeyi } from '../src/bilesenler/CepBaglami.js';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { Bugun } from '../src/ekranlar/Bugun.js';
import { bugunPaketi, ElleSaat, eslenmisDepo, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const tarayici: TarayiciYuzeyi = {
  bildirimIzni: () => 'granted',
  bildirimIzniIste: async () => 'granted',
  swKaydi: async () => null,
};
const MAC_ACIK: Partial<CepAnlik> = { mac: { cevrimici: true, sonGorulme: null } };
const an = (s: string): number => Date.parse(`${s}+03:00`);
const ROZET = 'Saati geçti';

function oge(id: string, baslik: string, vade: number, ek: Record<string, unknown> = {}) {
  return { sinif: 'is' as const, id, kaynak: 'yerel' as const, baslik, vade, revizyon: 1, tamamlanabilir: true, ...ek };
}

async function kur(simdi: string, ogeler: ReturnType<typeof oge>[]) {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  const istemci = new CepIstemcisi({
    depo: e.depo, fetch: new SahteRole().fetch, wsFabrikasi: (u) => new SahteWs(u), zaman: new ElleSaat(), saat: () => Date.now(), kok: ROLE,
  });
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(an(simdi));
  const yuk: MacYuk = bugunPaketi(0, { yapilacaklar: ogeler, sayilar: { hatirlatma: 0, yapilacak: ogeler.length, takvim: 1, vade: 0 } });
  istemci.durum.guncelle((a) => ({ ...(macYukUygula(a, yuk, Date.now())?.anlik ?? a), hazir: true, eslesme: 'etkin', ...MAC_ACIK }));
  const gezinme = { ekran: 'bugun' as const, taslak: null, git: vi.fn() };
  render(createElement(CepSaglayici, { istemci, gezinme, tarayici, children: createElement(Bugun) }));
}

// useSimdi'nin 30 sn'lik tiki tam `zaman` anında düşer.
const ilerlet = (zaman: string) => act(async () => {
  vi.setSystemTime(an(zaman) - 30_000);
  vi.advanceTimersByTime(30_000);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Bugün: saatli vade', () => {
  it('gerçek 09:00 saati gösterilir; varsayılan 09:00 yapay saat olarak yazılmaz', async () => {
    await kur('2027-01-15T08:00:00', [
      oge('g', 'Gerçek saat', an('2027-01-15T09:00:00'), { vadeSaatli: true }),
      oge('v', 'Varsayılan saat', an('2027-01-15T09:00:00'), { vadeSaatli: false }),
    ]);
    const metinler = screen.getAllByText(/^Vade /).map((n) => n.textContent ?? '');
    expect(metinler.filter((m) => m.startsWith('Vade 09:00'))).toHaveLength(1);
    expect(metinler.filter((m) => m.startsWith('Vade bugün'))).toHaveLength(1);
    expect(screen.queryByText(ROZET)).toBeNull();
  });

  it('gün bazlı vadede 00:00 görünmez, gelecek günde yalnız tarih yazılır', async () => {
    await kur('2027-01-15T10:00:00', [oge('y', 'Haftaya', an('2027-01-22T00:00:00'), { vadeSaatli: false })]);
    const m = screen.getByText(/^Vade /).textContent ?? '';
    expect(m).toMatch(/22 Oca/);
    expect(m).not.toMatch(/00:00/);
  });

  it('saat sınırında tik düşünce "Saati geçti" çıkar, öncesinde çıkmaz', async () => {
    await kur('2027-01-15T08:59:00', [oge('g', 'Sınır', an('2027-01-15T09:00:00'), { vadeSaatli: true })]);
    expect(screen.queryByText(ROZET)).toBeNull();
    await ilerlet('2027-01-15T09:00:00');
    expect(screen.getByText(ROZET)).toBeTruthy();
  });

  it('gün dönmüş bayat pakette rozet çıkmaz (öğe Gecikti grubunda kalır)', async () => {
    await kur('2027-01-16T10:00:00', [oge('g', 'Dünkü', an('2027-01-15T09:00:00'), { vadeSaatli: true })]);
    expect(screen.queryByText(ROZET)).toBeNull();
    expect(screen.getByText('Gecikti', { selector: 'span,strong,small,div' })).toBeTruthy();
  });

  it('alanı taşımayan eski paket mevcut gösterimle açılır, yeni rozeti almaz', async () => {
    await kur('2027-01-15T10:00:00', [oge('e', 'Eski', an('2027-01-15T09:00:00'))]);
    expect(screen.getByText(/^Vade 09:00/)).toBeTruthy();
    expect(screen.queryByText(ROZET)).toBeNull();
  });
});
