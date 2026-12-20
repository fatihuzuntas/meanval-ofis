// @vitest-environment jsdom
// Görevler terminal alanı: canlı oturumlar sekme olarak geri gelir (yeniden başlatma sonrası boş şerit);
// × ile kapatılan geri eklenmez, bilinçli açılış (ac) affeder.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement, Fragment, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { TerminalGorunumu } from '../../src/renderer/sekmeler/terminal/TerminalGorunumu.js';
import { useKabukSekmeleri } from '../../src/renderer/sekmeler/terminal/kabukSekmeleri.js';
import { useTerminalSekmeleri, type TerminalSekmeleriEkle } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, sahteKopru, sahteYuzey, type SahteKopru } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

afterEach(cleanup);

const CANLI = '33333333-3333-4333-8333-333333333333';
const BITTI = '55555555-5555-4555-8555-555555555555';
const OTURUM = '44444444-4444-4444-8444-444444444444';
const HEDEF = { tur: 'proje' as const, projeId: 'alfa', ad: 'Alfa Proje' };
const oturum = (termId: string, durum: string) =>
  ({ termId, sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is', durum, baslangic: 1, sonEtkinlik: 2 });
const listeSayisi = (k: SahteKopru) => k.cagrilar.filter((c) => c.method === 'terminal.liste').length;

let eri: TerminalSekmeleriEkle | null = null;

function kur(kayitModu = false) {
  const kopru = sahteKopru({ 'terminal.liste': () => ({ oturumlar: [oturum(CANLI, 'canli'), oturum(BITTI, 'bitti')] }) });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  function Sarici() {
    const terminal = useTerminalSekmeleri();
    eri = terminal;
    // Panel kurulmasın (xterm yok): Terminal görünümü açıkmış gibi.
    return createElement(Gorevler, { terminal, terminalBaska: true });
  }
  ofisIle(createElement(Sarici), { kopru, kayitModu });
  return kopru;
}

const sekmeler = () => screen.queryByRole('list', { name: 'Açık terminaller' });
const sekmeAdlari = () => {
  const l = sekmeler();
  return l === null ? [] : within(l).queryAllByRole('button', { name: 'Alfa Proje' });
};
const al = () => eri as unknown as TerminalSekmeleriEkle;

describe('Görevler canlı oturum sekmeleri', () => {
  it('canlı oturum sekme olur ve seçilir; bitmiş oturum eklenmez; sekme verisi Terminal görünümüyle aynı ("Claude"), şeritte proje adı', async () => {
    kur();
    await waitFor(() => expect(sekmeAdlari()).toHaveLength(1));
    expect(al().liste.map((t) => t.termId)).toEqual([CANLI]);
    expect(al().secili).toBe(CANLI);
    expect(al().odak).toBe(0);
    expect(al().liste[0]).toMatchObject({ sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is', baslik: 'Claude', uzaktan: false });
  });

  it('× ile kapatılan liste tazelense de geri eklenmez; bilinçli açılışla döner ve kalır', async () => {
    const kopru = kur();
    await waitFor(() => expect(sekmeAdlari()).toHaveLength(1));
    fireEvent.click(within(sekmeler() as HTMLElement).getByRole('button', { name: 'Alfa Proje sekmesini kapat' }));
    expect(al().liste).toHaveLength(0);
    expect(al().kapaliMi(CANLI)).toBe(true);
    const once = listeSayisi(kopru);
    act(() => kopru.terminalGonder({ tur: 'terminal.durum', termId: CANLI, nesil: 1, durum: 'canli' }));
    await waitFor(() => expect(listeSayisi(kopru)).toBeGreaterThan(once));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(al().liste).toHaveLength(0);

    const sekme = { termId: CANLI, sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is', baslik: 'Claude' };
    act(() => al().ac(sekme));
    expect(al().kapaliMi(CANLI)).toBe(false);
    const sonra = listeSayisi(kopru);
    act(() => kopru.terminalGonder({ tur: 'terminal.durum', termId: CANLI, nesil: 1, durum: 'canli' }));
    await waitFor(() => expect(listeSayisi(kopru)).toBeGreaterThan(sonra));
    expect(al().liste.map((t) => t.termId)).toEqual([CANLI]);
  });

  it('kayıt modunda liste çekilmez, sekme eklenmez', async () => {
    const kopru = kur(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(listeSayisi(kopru)).toBe(0);
    expect(al().liste).toHaveLength(0);
  });
});

/** Terminal görünümü: sayılan odak çağrıları; kabuk açılışı sayılır. */
function gorunumKur() {
  const kopru = sahteKopru({
    'terminal.liste': () => ({ oturumlar: [oturum(CANLI, 'canli')] }),
    'terminal.kabukListe': () => ({ oturumlar: [] }),
    'terminal.kabukBaslat': () => ({ termId: BITTI }),
    'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
    'terminal.birak': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  const odaklama = { n: 0 };
  const yuzeyKur = () => ({ ...sahteYuzey(), odakla: () => { odaklama.n += 1; } });
  function Sarici() {
    const claude = useTerminalSekmeleri();
    const kabuk = useKabukSekmeleri();
    const [gorunur, setGorunur] = useState(true);
    eri = claude;
    return createElement(Fragment, null,
      createElement('button', { type: 'button', 'aria-label': 'görünümü değiştir', onClick: () => setGorunur((g) => !g) }),
      createElement(TerminalGorunumu, { gorunur, claude, kabuk, yuzeyKur, kabukYuzeyKur: yuzeyKur }));
  }
  ofisIle(createElement(Sarici), { kopru });
  return { kopru, odaklama };
}
const cagriSayisi = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m).length;

describe('Terminal görünümü: kapatılan sekme ve odak', () => {
  it('arka plan eklemesi klavye odağı almaz; bilinçli seçim alır', async () => {
    const { odaklama } = gorunumKur();
    await screen.findByRole('button', { name: 'Claude' });
    await waitFor(() => expect(document.querySelectorAll('.trm-panel-kap')).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(al().secili).toBe(CANLI);
    expect(al().odakHedefi).toBeNull();
    expect(odaklama.n).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Claude' }));
    await waitFor(() => expect(odaklama.n).toBeGreaterThan(0));
  });

  it('tek Claude sekmesi × ile kapatılıp görünüm yeniden açılınca boş kalmaz: varsayılan zsh açılır', async () => {
    const { kopru } = gorunumKur();
    await screen.findByRole('button', { name: 'Claude' });
    expect(cagriSayisi(kopru, 'terminal.kabukBaslat')).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Claude sekmesini kapat' }));
    fireEvent.click(screen.getByRole('button', { name: 'görünümü değiştir' }));
    fireEvent.click(screen.getByRole('button', { name: 'görünümü değiştir' }));
    await waitFor(() => expect(cagriSayisi(kopru, 'terminal.kabukBaslat')).toBe(1));
    expect(await screen.findByRole('button', { name: 'zsh' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Claude' })).toBeNull();
  });
});
