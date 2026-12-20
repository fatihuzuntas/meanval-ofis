// @vitest-environment jsdom
// Composer → terminal.isVer: Claude/Codex çalışanı, SDK'da kalan Kime'ler, bilinmeyen çalışan ve canlı terminale yazılan iş (yeni:false).
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import type { TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, SahteHata, sahteKopru, type Isleyici } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

afterEach(cleanup);

const TERM = '33333333-3333-4333-8333-333333333333';
const OTURUM = '44444444-4444-4444-8444-444444444444';
const HEDEF = { tur: 'proje' as const, projeId: 'acmeSite', ad: 'acmeSite' };
const CALISANLAR = [
  { id: 'ceren', takmaAd: 'Ceren', saglayici: 'claude', hesapId: 'claude-ceren', tur: 'rol' },
  { id: 'kodcu', takmaAd: 'Kodcu', saglayici: 'codex', hesapId: 'codex-1', tur: 'rol' },
  { id: 'muhasip', takmaAd: 'Muhasip', saglayici: 'claude', hesapId: 'claude-fin', tur: 'rol', mcpProfili: 'finans' },
];
const secim: Isleyici = () => ({ hedef: HEDEF, hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' });
const cagrilar = (k: { cagrilar: { method: string; params: unknown }[] }, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params);
const yaz = (m: string) => fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: m } });

function kur(yeni: boolean, calisanListesi?: Isleyici, calisanId?: string) {
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    'calisan.liste': calisanListesi ?? (() => ({ calisanlar: CALISANLAR, hesaplar: [] })),
    'gorev.olustur': () => ({ gorevId: 'g2', kosuId: 'r2', durum: 'kuyrukta' }),
    'gm.planla': () => ({ tur: 'gorev', gorevId: 'g1', kaynak: 'yetenek', durum: 'suruyor', ozet: null, adimlar: [], routerCagrisi: 0 }),
    'terminal.secim': secim,
    'terminal.isVer': () => ({ termId: TERM, sessionId: OTURUM, yeni, hedef: HEDEF }),
  });
  const acilan: TerminalSekmesi[] = [];
  ofisIle(createElement(Composer, { istek: calisanId === undefined ? null : { calisanId, n: 1 }, onTerminal: (s: TerminalSekmesi) => acilan.push(s) }), { kopru, kayitModu: false });
  return { kopru, acilan };
}

describe('Composer → terminal.isVer', () => {
  it('Claude çalışanı: Enter terminal.isVer (çalışanın hesabı), gm.planla/gorev.olustur çağrılmaz', async () => {
    const { kopru, acilan } = kur(true);
    await screen.findByRole('option', { name: /ceren/ });
    fireEvent.change(screen.getByLabelText('Kime'), { target: { value: 'calisan:ceren' } });
    yaz('çalışana iş');
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.secim')[0]).toEqual({ soru: 'çalışana iş', hesapId: 'claude-ceren' });
    expect(cagrilar(kopru, 'gm.planla')).toHaveLength(0);
    expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(0);
  });

  it.each(['kodcu', 'muhasip'])('Codex ve finans profilli çalışanda terminal eylemi yok, Ctrl+Enter SDK (%s)', async (id) => {
    const { kopru } = kur(true);
    await screen.findByRole('option', { name: new RegExp(id) });
    fireEvent.change(screen.getByLabelText('Kime'), { target: { value: `calisan:${id}` } });
    yaz('sdk işi');
    expect(screen.queryByRole('button', { name: 'Terminalde aç' })).toBeNull();
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(0);
  });

  it('Claude çalışanı: Model/Düşünme yok; "Arka planda" ve Ctrl+Enter varsayılanlarla gorev.olustur', async () => {
    const { kopru, acilan } = kur(true);
    await screen.findByRole('option', { name: /ceren/ });
    fireEvent.change(screen.getByLabelText('Kime'), { target: { value: 'calisan:ceren' } });
    expect(screen.queryByLabelText('Model')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Görevi ver' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Terminalde aç' })).toBeTruthy();
    yaz('arka plan');
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(cagrilar(kopru, 'gorev.olustur')).toEqual([{ calisanId: 'ceren', prompt: 'arka plan' }]));
    yaz('ikinci');
    fireEvent.click(screen.getByRole('button', { name: 'Arka planda' }));
    await waitFor(() => expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(2));
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(0);
    expect(acilan).toHaveLength(0);
  });

  it('sağlayıcısı bilinmeyen çalışan (liste alınamadı) iş vermez, SDK\'ya düşmez', async () => {
    // Palet ya da "Kim ne yapabilir" Kime'yi çalışanla doldurur; liste alınamadığı için sağlayıcı bilinmez.
    const { kopru } = kur(true, () => { throw new SahteHata('ic_hata', 'liste yok'); }, 'ceren');
    yaz('iş');
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });
    expect(await screen.findByText(/sağlayıcısı bilinmiyor/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Görevi ver' })).toBeNull();
    expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(0);
  });

  it('yeni:false aynı termId ile döner (mevcut sekme odaklanır)', async () => {
    const { acilan } = kur(false);
    yaz('ek iş');
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(acilan[0]?.termId).toBe(TERM);
  });
});
