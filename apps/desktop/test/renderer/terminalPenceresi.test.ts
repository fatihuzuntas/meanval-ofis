// @vitest-environment jsdom
// Ayrık terminal penceresi kökü: sahne/sekme/Composer yok; mod doğrulanana kadar perde, kayıt modunda adlar gizli;
// modRev değişince yeniden kilit; ana pencereden gelen seçim isteği sekmeyi ekleyip seçer; "Ana pencereye al".
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { TerminalPenceresi } from '../../src/renderer/TerminalPenceresi.js';
import { terminalSecDinle, terminalSecTamponla, terminalSecTamponuSifirla } from '../../src/renderer/kabuk/terminalSecTamponu.js';
import { sahteKopru, sahteYuzey, type Isleyici, type SahteKopru } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const OTURUM = id(9);
const A = { tur: 'proje' as const, projeId: 'alfa', ad: 'Alfa Proje' };
const B = { tur: 'proje' as const, projeId: 'beta', ad: 'Beta Proje' };
const oturum = (n: number, hedef: typeof A) => ({ termId: id(n), sessionId: OTURUM, hedef, hesapId: 'claude-is', durum: 'canli', baslangic: 1, sonEtkinlik: n });
const cagrilar = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m);

interface Kurulum {
  kayitModu?: boolean;
  durum?: Isleyici;
  liste?: Isleyici;
}

function kur(k: Kurulum = {}) {
  const kopru = sahteKopru({
    'ofis.durum': k.durum ?? (() => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: k.kayitModu ?? false })),
    'terminal.liste': k.liste ?? (() => ({ oturumlar: [oturum(1, A)] })),
    'terminal.kabukListe': () => ({ oturumlar: [] }),
    'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
    'terminal.birak': () => ({ ok: true }),
    'terminal.onay': () => ({ ok: true }),
    'terminal.yaz': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
  });
  const pencere = vi.fn<(eylem: string, termId?: string) => Promise<{ ok: true }>>(() => Promise.resolve({ ok: true }));
  const secDinleyiciler = new Set<(termId: string) => void>();
  Object.assign(kopru, {
    pencereTuru: 'terminal',
    terminalPenceresi: pencere,
    terminalSecDinle: (cb: (termId: string) => void) => {
      secDinleyiciler.add(cb);
      return () => void secDinleyiciler.delete(cb);
    },
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(TerminalPenceresi, { yuzeyKur: () => sahteYuzey() }));
  const sec = (termId: string) => act(() => { for (const cb of secDinleyiciler) cb(termId); });
  return { kopru, pencere, sec };
}

describe('ayrık terminal penceresi', () => {
  it('yalnız terminal görünümü: sahne, sekme çubuğu, Composer yok; başlık ve "Ana pencereye al"', async () => {
    const { pencere } = kur();
    expect(await screen.findByRole('button', { name: /Alfa Proje/ })).toBeTruthy();
    expect(document.querySelector('main > #panel-terminal > .trm-gorunum')).not.toBeNull();
    expect(document.querySelector('.sahne-katmani, .sekme-cubugu, .composer, .ust-bar')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    await waitFor(() => expect(document.title).toBe('Meanval Ofis · Terminaller'));
    const d = screen.getByRole('button', { name: 'Ana pencereye al' });
    expect(screen.getByRole('button', { name: 'Yeni terminal' }).closest('.trm-yeni')?.nextElementSibling).toBe(d);
    fireEvent.click(d);
    expect(pencere).toHaveBeenCalledWith('birlestir');
  });

  it('mod doğrulanana kadar perde: görünüm ve xterm kurulmaz, terminal çağrısı yok; birleştirme yine erişilebilir', async () => {
    const { kopru, pencere } = kur({ durum: () => new Promise(() => undefined) });
    expect(await screen.findByText('Kayıt modu doğrulanıyor…')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('.trm-gorunum')).toBeNull();
    expect(cagrilar(kopru, 'terminal.liste')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.abone')).toHaveLength(0);
    expect(document.title).toBe('Ofis');
    fireEvent.click(screen.getByRole('button', { name: 'Ana pencereye al' }));
    expect(pencere).toHaveBeenCalledWith('birlestir');
  });

  it('kayıt modunda sekme adları gizli, başlık nötr', async () => {
    kur({ kayitModu: true });
    expect(await screen.findByRole('button', { name: 'Ana pencereye al' })).toBeTruthy();
    expect(screen.getByText(/Kayıt modunda terminal kapalı/)).toBeTruthy();
    expect(screen.queryByText(/Alfa Proje/)).toBeNull();
    expect(document.title).toBe('Ofis');
  });

  it('yeni modRev\'li olay görünümü kilitler ve ofis.durum yeniden sorulur', async () => {
    const { kopru } = kur();
    await screen.findByRole('button', { name: /Alfa Proje/ });
    expect(cagrilar(kopru, 'ofis.durum')).toHaveLength(1);
    let coz: (v: unknown) => void = () => undefined;
    kopru.isleyiciler['ofis.durum'] = () => new Promise((r) => { coz = r; });
    const olay = { id: 11, ts: 1, type: 'gorev.olustu', gorevId: 'g' } as unknown as KayitliOlay;
    kopru.modRev = 1;
    act(() => { kopru.olayGonder(olay, 1); });
    expect(await screen.findByText('Kayıt modu doğrulanıyor…')).toBeTruthy();
    expect(document.querySelector('.trm-gorunum')).toBeNull();
    expect(cagrilar(kopru, 'ofis.durum')).toHaveLength(2);
    await act(async () => { coz({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 11, kayitModu: true }); });
    // Açık sekme kalır ama adı gizlenir.
    expect(await screen.findByRole('button', { name: /Grup 1/ })).toBeTruthy();
    expect(screen.queryByText(/Alfa Proje/)).toBeNull();
  });

  it('ana pencereden seçim isteği: bilinmeyen oturum host listesinden sekme olarak eklenip seçilir', async () => {
    let oturumlar = [oturum(1, A)];
    const { sec } = kur({ liste: () => ({ oturumlar }) });
    await screen.findByRole('button', { name: /Alfa Proje/ });
    oturumlar = [oturum(1, A), oturum(2, B)];
    sec(id(2));
    const grup = await screen.findByRole('button', { name: /Beta Proje/ });
    await waitFor(() => expect(grup.getAttribute('aria-expanded')).toBe('true'));
    expect(screen.getByRole('button', { name: 'Claude' }).closest('li')?.getAttribute('aria-current')).toBe('true');
  });

  it('× ile kapatılmış oturum için seçim isteği sekmeyi geri ekler ve seçer', async () => {
    const { sec } = kur({ liste: () => ({ oturumlar: [oturum(1, A), oturum(2, B)] }) });
    const beta = await screen.findByRole('button', { name: /Beta Proje/ });
    fireEvent.click(beta);
    fireEvent.click(await screen.findByRole('button', { name: 'Claude sekmesini kapat' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Beta Proje/ })).toBeNull());
    sec(id(2));
    const geri = await screen.findByRole('button', { name: /Beta Proje/ });
    await waitFor(() => expect(geri.getAttribute('aria-expanded')).toBe('true'));
    expect(screen.getByRole('button', { name: 'Claude' }).closest('li')?.getAttribute('aria-current')).toBe('true');
  });
});

describe('terminalSec tamponu', () => {
  afterEach(terminalSecTamponuSifirla);

  it('dinleyici yokken gelen son termId saklanır, ilk dinleyiciye bir kez verilir', () => {
    let it_: ((t: string) => void) | null = null;
    const kopru = sahteKopru();
    Object.assign(kopru, { terminalSecDinle: (cb: (t: string) => void) => { it_ = cb; return () => undefined; } });
    terminalSecTamponla(kopru);
    const itle = (t: string) => (it_ as ((t: string) => void) | null)?.(t);
    itle(id(1));
    itle(id(2));
    const alinan: string[] = [];
    const birak = terminalSecDinle(kopru, (t) => alinan.push(t));
    expect(alinan).toEqual([id(2)]);
    itle(id(3));
    birak();
    itle(id(4));
    expect(alinan).toEqual([id(2), id(3)]);
    const ikinci: string[] = [];
    terminalSecDinle(kopru, (t) => ikinci.push(t));
    expect(ikinci).toEqual([id(4)]);
  });
});
