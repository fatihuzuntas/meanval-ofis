// @vitest-environment jsdom
// ⌘K paleti ekran testi: ⌘K açar, yazınca süzer, Enter sekmeye/projeye gider, Esc kapatır (sinemada önce palet),
// açık ya da kapalıyken RPC çağrısı yapmaz.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { useSahneDeposu } from '../../src/renderer/sahne/depo.js';
import { sahteKopru, type SahteKopru } from './yardimci.js';

// jsdom'da showModal/close yok; tarayıcı davranışının asgarisi (open özniteliği).
const proto = HTMLDialogElement.prototype as unknown as Record<'showModal' | 'close', unknown>;
const asil = { showModal: proto.showModal, close: proto.close };
beforeAll(() => {
  proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  proto.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});
afterAll(() => {
  proto.showModal = asil.showModal;
  proto.close = asil.close;
});
beforeEach(() => useSahneDeposu.setState({ tur: null, sinema: false, acik: false }));
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const GIRDI = {
  kurumlar: [{ id: 'meanval', ad: 'Meanval' }],
  odalar: [{ id: 'oda-mv', ad: 'Meanval odası', kurum: 'meanval' }],
  calisanlar: [{ id: 'backend', oda: 'oda-mv', tur: 'rol' }],
  projeler: [
    { id: 'ofis', ad: 'Ofis', kurum: 'meanval', durum: 'aktif' },
    { id: 'eski', ad: 'Eski site', kurum: 'meanval', durum: 'arsiv' },
  ],
};

function ac(): SahteKopru {
  const kopru = sahteKopru({
    'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: false }),
    'kurum.eslemeKartlari': () => [],
    'sahne.yerlesim': () => ({ kayitModu: false, observedAt: 1, calisiyor: [], girdi: GIRDI }),
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(Uygulama));
  return kopru;
}

const palet = (): HTMLElement | null => screen.queryByRole('dialog', { name: 'Komut paleti' });
const icinde = () => within(palet() as HTMLElement);
const girdi = (): HTMLElement => within(palet() as HTMLElement).getByRole('combobox');

/** İlk yüklemeler bitene kadar bekler; sonra çağrı sayısı sabittir. */
async function otur(kopru: SahteKopru): Promise<number> {
  await screen.findByRole('radiogroup', { name: 'Kurum' });
  await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'sahne.yerlesim')).toBe(true));
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  return kopru.cagrilar.length;
}

describe('⌘K komut paleti', () => {
  it('⌘K açar (metin alanındayken de), Ara düğmesi de açar; Esc kapatır', async () => {
    ac();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    expect(palet()).toBeNull();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(palet()?.hasAttribute('open')).toBe(true);
    expect(document.activeElement).toBe(girdi());
    fireEvent.keyDown(girdi(), { key: 'Escape' });
    expect(palet()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Ara/ }));
    expect(palet()).not.toBeNull();
    fireEvent.keyDown(girdi(), { key: 'k', ctrlKey: true });
    expect(palet()).toBeNull();
  });

  it('boşken sekmeler ve aktif projeler; yazınca süzer, ↓/Enter sekmeye gider', async () => {
    await otur(ac());
    fireEvent.keyDown(window, { key: 'K', metaKey: true });
    expect(icinde().queryByRole('option', { name: /^Ofis/ })).not.toBeNull();
    expect(icinde().queryByRole('option', { name: /Eski site/ })).toBeNull();
    expect(icinde().getByRole('group', { name: 'Sekmeler' })).toBeTruthy();
    fireEvent.change(girdi(), { target: { value: 'vade' } });
    const secenekler = icinde().getAllByRole('option');
    expect(secenekler[0]?.textContent).toBe('Para › Vadeler');
    expect(girdi().getAttribute('aria-activedescendant')).toBe(secenekler[0]?.id);
    fireEvent.change(girdi(), { target: { value: 'yok-boyle-bir-sey' } });
    expect(icinde().queryAllByRole('option')).toHaveLength(0);
    expect(document.querySelector('.palet-durum')?.textContent).toBe('Eşleşen yok');
    fireEvent.change(girdi(), { target: { value: 'para' } });
    fireEvent.keyDown(girdi(), { key: 'ArrowDown' });
    expect(icinde().getByRole('option', { selected: true }).textContent).toBe('Para › Vadeler');
    fireEvent.keyDown(girdi(), { key: 'Enter' });
    expect(palet()).toBeNull();
    expect(screen.getByRole('tab', { name: 'Vadeler' }).getAttribute('aria-selected')).toBe('true');
  });

  it('arşiv proje soluk + rozetli bulunur; Enter Projeler sekmesini açar', async () => {
    await otur(ac());
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(girdi(), { target: { value: 'eski' } });
    const satir = icinde().getByRole('option', { name: /Eski site/ });
    expect(satir.className).toContain('soluk');
    expect(satir.textContent).toContain('Arşiv');
    fireEvent.keyDown(girdi(), { key: 'Enter' });
    expect(screen.getByRole('tab', { name: 'Projeler' }).getAttribute('aria-selected')).toBe('true');
  });

  it('sinemada Esc önce paleti kapatır, ikinci Esc sinemadan çıkar', async () => {
    ac();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    act(() => useSahneDeposu.setState({ acik: true, sinema: true }));
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.keyDown(girdi(), { key: 'Escape' });
    expect(palet()).toBeNull();
    expect(useSahneDeposu.getState().sinema).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useSahneDeposu.getState().sinema).toBe(false);
  });

  it('sahne komutu depo eylemini çalıştırır', async () => {
    ac();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(girdi(), { target: { value: 'sahneyi aç' } });
    fireEvent.keyDown(girdi(), { key: 'Enter' });
    expect(useSahneDeposu.getState().acik).toBe(true);
  });

  it('sinemada sekmeye gitmek sinemadan çıkar ve sekme düğmesini odaklar; Sahneyi kapat sinemayı da kapatır', async () => {
    ac();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    act(() => useSahneDeposu.setState({ acik: true, sinema: true }));
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(girdi(), { target: { value: 'vade' } });
    fireEvent.keyDown(girdi(), { key: 'Enter' });
    expect(useSahneDeposu.getState().sinema).toBe(false);
    const sekme = screen.getByRole('tab', { name: 'Vadeler' });
    expect(sekme.getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(sekme));
    act(() => useSahneDeposu.setState({ acik: true, sinema: true }));
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(girdi(), { target: { value: 'sahneyi kapat' } });
    fireEvent.keyDown(girdi(), { key: 'Enter' });
    expect(useSahneDeposu.getState()).toMatchObject({ acik: false, sinema: false });
  });

  it('⌘K yinelemesi yok sayılır; girdiden arka plana sürükleme kapatmaz; dialog odağı girdiye döner', async () => {
    ac();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.keyDown(window, { key: 'k', metaKey: true, repeat: true });
    expect(palet()).not.toBeNull();
    const d = palet() as HTMLElement;
    fireEvent.mouseDown(girdi());
    fireEvent.click(d);
    expect(palet()).not.toBeNull();
    d.focus();
    expect(document.activeElement).toBe(girdi());
    fireEvent.mouseDown(d);
    fireEvent.click(d);
    expect(palet()).toBeNull();
  });

  it('çalışan seçimi Composer Kime alanını o çalışanla doldurur; Kişisel › Notlar bölümü açar', async () => {
    await otur(ac());
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(girdi(), { target: { value: 'backend' } });
    expect(icinde().getByRole('group', { name: 'Çalışanlar' })).toBeTruthy();
    fireEvent.keyDown(girdi(), { key: 'Enter' });
    await waitFor(() => expect((screen.getByRole('combobox', { name: /Kime/ }) as HTMLSelectElement).value).toBe('calisan:backend'));
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(girdi(), { target: { value: 'notlar' } });
    fireEvent.keyDown(girdi(), { key: 'Enter' });
    expect(screen.getByRole('tab', { name: 'Kişisel' }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Notlar' }).getAttribute('aria-selected')).toBe('true'));
  });

  it('palet açıkken ve kapalıyken RPC çağrısı yok', async () => {
    const kopru = ac();
    const once = await otur(kopru);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(girdi(), { target: { value: 'ofis' } });
    fireEvent.keyDown(girdi(), { key: 'ArrowDown' });
    fireEvent.keyDown(girdi(), { key: 'Escape' });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(kopru.cagrilar.slice(once).map((c) => c.method)).toEqual([]);
  });
});
