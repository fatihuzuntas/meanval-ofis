// @vitest-environment jsdom
// ÇALIŞTIR düğmesi: PIN oturumu istemez, ret sonrası yeniden etkin, profil seçici güncel listeyi izler, çift dokunuş tek istek.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MacYuk } from '@ofis/mobil-protokol';
import { macYukUygula, type CepAnlik, type IslemKaydi } from '../src/cekirdek/durum.js';
import { CepSaglayici, type TarayiciYuzeyi } from '../src/bilesenler/CepBaglami.js';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { Onaylar } from '../src/ekranlar/Onaylar.js';
import { Projeler } from '../src/ekranlar/Projeler.js';
import { ElleSaat, eslenmisDepo, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const tarayici: TarayiciYuzeyi = {
  bildirimIzni: () => 'granted',
  bildirimIzniIste: async () => 'granted',
  swKaydi: async () => null,
};

async function kur(): Promise<CepIstemcisi> {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  return new CepIstemcisi({
    depo: e.depo,
    fetch: new SahteRole().fetch,
    wsFabrikasi: (u) => new SahteWs(u),
    zaman: new ElleSaat(),
    saat: () => Date.now(),
    kok: ROLE,
  });
}

function uygula(istemci: CepIstemcisi, yuk: MacYuk, ek: Partial<CepAnlik> = {}): void {
  istemci.durum.guncelle((a) => ({ ...(macYukUygula(a, yuk, Date.now())?.anlik ?? a), hazir: true, eslesme: 'etkin', ...ek }));
}

const liste = (rev: number, profiller: string[]): MacYuk => ({
  tur: 'proje.liste',
  modRev: 0,
  rev,
  projeler: [{ id: 'kanarya', ad: 'Kanarya', durum: 'aktif', profiller }],
  calisanlar: [],
});

const OTURUM: Partial<CepAnlik> = { oturum: { durum: 'acik', bitis: null } };

function islem(istemci: CepIstemcisi, id: string, durum: IslemKaydi['durum'], ek: Partial<IslemKaydi> = {}): void {
  act(() => {
    istemci.durum.guncelle((a) => ({ ...a, islemler: { ...a.islemler, [id]: { tur: 'calistir.iste', durum, zaman: Date.now(), ...ek } } }));
  });
}

const onayListesi = (rev: number, hedefId: string | null): MacYuk => ({
  tur: 'onay.liste',
  modRev: 0,
  rev,
  kartlar: hedefId === null ? [] : [{
    tur: 'calistir', hedefId, baslik: 'ÇALIŞTIR: Kanarya', ayrinti: 'Profil: web', etki: 'orta',
    bitis: Date.now() + 600_000, jetonOnayla: 'o'.repeat(20), jetonReddet: 'r'.repeat(20),
  }],
});

async function ac(istemci: CepIstemcisi): Promise<void> {
  const gezinme = { ekran: 'projeler' as const, taslak: null, git: vi.fn() };
  render(createElement(CepSaglayici, { istemci, gezinme, tarayici, children: createElement(Projeler) }));
  fireEvent.click(screen.getByRole('button', { name: /Çalıştır…/ }));
}

const dugme = (): HTMLButtonElement => screen.getByRole('button', { name: /ÇALIŞTIR/ }) as HTMLButtonElement;
const secici = (): HTMLSelectElement => screen.getByLabelText('Profil') as HTMLSelectElement;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ÇALIŞTIR kilidi', () => {
  it('PIN oturumu yokken düğme etkin, PIN alanı yok; gelen kart onaylanabilir', async () => {
    const istemci = await kur();
    uygula(istemci, liste(1, ['web']));
    expect(istemci.anlik().oturum?.durum === 'acik').toBe(false);
    const calistir = vi.spyOn(istemci, 'calistir').mockResolvedValue('i1');
    const karar = vi.spyOn(istemci, 'onayKarar').mockResolvedValue('k1');
    await ac(istemci);
    expect(screen.queryByLabelText('Mac PIN’i')).toBeNull();
    expect(dugme().disabled).toBe(false);
    await act(async () => { fireEvent.click(dugme()); });
    expect(calistir).toHaveBeenCalledWith('kanarya', 'web');
    act(() => { uygula(istemci, onayListesi(1, 'i1')); });
    islem(istemci, 'i1', 'tamam');
    const onayla = screen.getByRole('button', { name: /Onayla/ }) as HTMLButtonElement;
    expect(onayla.disabled).toBe(false);
    await act(async () => { fireEvent.click(onayla); });
    expect(karar).toHaveBeenCalledWith('o'.repeat(20), 'onayla');
  });

  it('Onaylar ekranı: yalnız ÇALIŞTIR kartı varken PIN istenmez ve düğmeler etkin', async () => {
    const istemci = await kur();
    uygula(istemci, onayListesi(1, 'i1'));
    const gezinme = { ekran: 'onaylar' as const, taslak: null, git: vi.fn() };
    render(createElement(CepSaglayici, { istemci, gezinme, tarayici, children: createElement(Onaylar) }));
    expect(screen.queryByLabelText('Mac PIN’i')).toBeNull();
    expect((screen.getByRole('button', { name: /Onayla/ }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: /Reddet/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('iki profilli projede seçici görünür; ret sonrası düğme yeniden etkin, yeni dokunuş yeni istek', async () => {
    const istemci = await kur();
    uygula(istemci, liste(1, ['web', 'api']), OTURUM);
    const ids = ['i1', 'i2'];
    const calistir = vi.spyOn(istemci, 'calistir').mockImplementation(async () => ids.shift() ?? 'x');
    await ac(istemci);
    expect([...secici().options].map((o) => o.value)).toEqual(['web', 'api']);
    fireEvent.change(secici(), { target: { value: 'api' } });
    await act(async () => { fireEvent.click(dugme()); });
    expect(calistir).toHaveBeenCalledWith('kanarya', 'api');
    islem(istemci, 'i1', 'gonderiliyor');
    expect(dugme().disabled).toBe(true);
    islem(istemci, 'i1', 'ret');
    expect(dugme().disabled).toBe(false);
    await act(async () => { fireEvent.click(dugme()); });
    expect(calistir).toHaveBeenCalledTimes(2);
  });

  it('proje listesi yeni profillerle gelince seçici güncellenir, seçili değer listede', async () => {
    const istemci = await kur();
    uygula(istemci, liste(1, ['web', 'api']), OTURUM);
    const calistir = vi.spyOn(istemci, 'calistir').mockResolvedValue('i1');
    await ac(istemci);
    fireEvent.change(secici(), { target: { value: 'api' } });
    act(() => { uygula(istemci, liste(2, ['worker', 'cron'])); });
    expect([...secici().options].map((o) => o.value)).toEqual(['worker', 'cron']);
    expect(secici().value).toBe('worker');
    await act(async () => { fireEvent.click(dugme()); });
    expect(calistir).toHaveBeenCalledWith('kanarya', 'worker');
  });

  it('hızlı iki dokunuş tek istek üretir', async () => {
    const istemci = await kur();
    uygula(istemci, liste(1, ['web', 'api']), OTURUM);
    let coz: (id: string) => void = () => undefined;
    const calistir = vi.spyOn(istemci, 'calistir').mockImplementation(() => new Promise<string>((r) => { coz = r; }));
    await ac(istemci);
    const d = dugme();
    act(() => {
      d.click();
      d.click();
    });
    expect(calistir).toHaveBeenCalledTimes(1);
    expect(dugme().disabled).toBe(true);
    await act(async () => { coz('i1'); });
    expect(calistir).toHaveBeenCalledTimes(1);
  });

  it('kart açıkken kilitli; kart reddedilince ya da düşünce düğme yeniden etkin', async () => {
    const istemci = await kur();
    uygula(istemci, liste(1, ['web', 'api']), OTURUM);
    vi.spyOn(istemci, 'calistir').mockResolvedValue('i1');
    await ac(istemci);
    await act(async () => { fireEvent.click(dugme()); });
    act(() => { uygula(istemci, onayListesi(1, 'i1')); });
    islem(istemci, 'i1', 'tamam');
    expect(dugme().disabled).toBe(true);
    act(() => { uygula(istemci, onayListesi(2, null)); });
    expect(dugme().disabled).toBe(false);
  });

  it('kart gelmeden sonuç tamam ise kısa süre kilitli kalır (çift istek yok)', async () => {
    const istemci = await kur();
    uygula(istemci, liste(1, ['web', 'api']), OTURUM);
    vi.spyOn(istemci, 'calistir').mockResolvedValue('i1');
    await ac(istemci);
    await act(async () => { fireEvent.click(dugme()); });
    islem(istemci, 'i1', 'tamam');
    expect(dugme().disabled).toBe(true);
    islem(istemci, 'i1', 'tamam', { zaman: Date.now() - 60_000 });
    expect(dugme().disabled).toBe(false);
  });

  it('profilsiz istek "Profil seç" ile reddedilince uyarı gösterilir; seçim yapılana kadar gönderilmez', async () => {
    const istemci = await kur();
    uygula(istemci, liste(1, []), OTURUM);
    const calistir = vi.spyOn(istemci, 'calistir').mockImplementation(async () => (calistir.mock.calls.length === 1 ? 'i1' : 'i2'));
    await ac(istemci);
    await act(async () => { fireEvent.click(dugme()); });
    expect(calistir).toHaveBeenCalledWith('kanarya', undefined);
    // Kayıt modunda mesaj silinir: yalnız kod kalır.
    islem(istemci, 'i1', 'ret', { kod: 'calistir_hatasi' });
    act(() => { uygula(istemci, liste(2, ['web', 'api'])); });
    expect(screen.getByText('Profil seç')).toBeTruthy();
    expect(screen.queryByText('Çalıştırılamadı.')).toBeNull();
    expect(secici().value).toBe('');
    expect(dugme().disabled).toBe(true);
    fireEvent.change(secici(), { target: { value: 'api' } });
    expect(dugme().disabled).toBe(false);
    await act(async () => { fireEvent.click(dugme()); });
    expect(calistir).toHaveBeenLastCalledWith('kanarya', 'api');
  });
});
