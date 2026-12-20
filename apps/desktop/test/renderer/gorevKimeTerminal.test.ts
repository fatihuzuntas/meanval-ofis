// @vitest-environment jsdom
// Görevler > Görev ver (GorevKime): elle iş telefonla aynı kuralla terminale gider; SDK yalnız bilinçli "Arka planda",
// Codex çalışanı SDK'da kalır, sağlayıcısı bilinmeyen çalışana iş verilmez.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GorevKime } from '../../src/renderer/sekmeler/GmPlanKarti.js';
import type { TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, SahteHata, sahteKopru, type Isleyici } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

afterEach(cleanup);

const TERM = '33333333-3333-4333-8333-333333333333';
const OTURUM = '44444444-4444-4444-8444-444444444444';
const HEDEF = { tur: 'proje' as const, projeId: 'site', ad: 'Site' };
const GIRDI = {
  kurumlar: [{ id: 'meanval', ad: 'Meanval' }],
  odalar: [{ id: 'oda', ad: 'Oda', kurum: 'meanval' }],
  calisanlar: [{ id: 'ceren', oda: 'oda', tur: 'rol' }, { id: 'kodcu', oda: 'oda', tur: 'rol' }],
  projeler: [{ id: 'site', ad: 'Site', kurum: 'meanval', durum: 'aktif' }],
};
const CALISANLAR = [
  { id: 'ceren', takmaAd: 'Ceren', saglayici: 'claude', hesapId: 'claude-ceren', tur: 'rol' },
  { id: 'kodcu', takmaAd: 'Kodcu', saglayici: 'codex', hesapId: 'codex-1', tur: 'rol' },
];
const cagrilar = (k: { cagrilar: { method: string; params: unknown }[] }, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params);

function kur(calisanListesi?: Isleyici, kayitModu = false) {
  const kopru = sahteKopru({
    'sahne.yerlesim': () => ({ kayitModu: false, observedAt: 1, calisiyor: [], girdi: GIRDI }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
    'calisan.liste': calisanListesi ?? (() => ({ calisanlar: CALISANLAR, hesaplar: [] })),
    'gorev.olustur': () => ({ gorevId: 'g1', kosuId: 'r1', durum: 'kuyrukta' }),
    'gm.planla': () => ({ tur: 'gorev', gorevId: 'g1', kaynak: 'router', durum: 'suruyor', ozet: null, adimlar: [], routerCagrisi: 0 }),
    'terminal.secim': () => ({ hedef: HEDEF, hesapId: 'claude-ceren', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' }),
    'terminal.isVer': () => ({ termId: TERM, sessionId: OTURUM, yeni: true, hedef: HEDEF }),
  });
  const acilan: TerminalSekmesi[] = [];
  ofisIle(createElement(GorevKime, { onPlan: () => undefined, onTerminal: (s: TerminalSekmesi) => acilan.push(s) }), { kopru, kayitModu });
  return { kopru, acilan };
}
const kime = (id: string) => fireEvent.change(screen.getByLabelText('Kime'), { target: { value: id } });
const yaz = (m: string) => fireEvent.change(screen.getByLabelText('Görev metni (zorunlu)'), { target: { value: m } });

describe('GorevKime elle iş', () => {
  it('Claude çalışanı varsayılan olarak terminale gider', async () => {
    const { kopru, acilan } = kur();
    await screen.findByRole('option', { name: 'ceren' });
    kime('ceren');
    yaz('siteyi düzelt');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Terminalde ver' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Terminalde ver' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.secim')[0]).toMatchObject({ soru: 'siteyi düzelt', hesapId: 'claude-ceren' });
    expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(0);
    expect(cagrilar(kopru, 'gm.planla')).toHaveLength(0);
  });

  it('"Arka planda" bilinçli tıklamayla SDK\'ya gider (açıklamalı)', async () => {
    const { kopru, acilan } = kur();
    await screen.findByRole('option', { name: 'ceren' });
    kime('ceren');
    yaz('arka plan');
    const dugme = await screen.findByRole('button', { name: 'Arka planda' });
    expect(dugme.getAttribute('title')).toBe('Çalışan arka planda yürütür; terminal açılmaz');
    fireEvent.click(dugme);
    await waitFor(() => expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(0);
    expect(acilan).toHaveLength(0);
  });

  it('GM seçiliyken "Arka planda" açıklaması GM metni', async () => {
    kur();
    await screen.findByRole('option', { name: 'ceren' });
    yaz('planla');
    const dugme = await screen.findByRole('button', { name: 'Arka planda' });
    expect(dugme.getAttribute('title')).toBe('Genel müdür planlar, işi çalışanlara böler; terminal açılmaz');
  });

  it('kayıt modunda form yok: iki düğme de yok, açıklama var, host çağrısı yok', async () => {
    const { kopru } = kur(undefined, true);
    expect(screen.getByText(/Kayıt modunda iş verilemez/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Arka planda' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Terminalde ver' })).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(0);
    expect(cagrilar(kopru, 'gm.planla')).toHaveLength(0);
    expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(0);
  });

  it('Codex çalışanı SDK\'da kalır (gorev.olustur)', async () => {
    const { kopru, acilan } = kur();
    await screen.findByRole('option', { name: 'kodcu' });
    kime('kodcu');
    yaz('kodla');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Görevi ver' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    await waitFor(() => expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(0);
    expect(acilan).toHaveLength(0);
  });

  it('çalışan listesi alınamadıysa iş verilmez, SDK\'ya düşmez', async () => {
    const { kopru } = kur(() => { throw new SahteHata('ic_hata', 'liste yok'); });
    await screen.findByRole('option', { name: 'ceren' });
    kime('ceren');
    yaz('siteyi düzelt');
    expect(screen.queryByRole('button', { name: 'Arka planda' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Terminalde ver' }));
    expect((await screen.findByRole('alert')).textContent).toContain('sağlayıcısı bilinmiyor');
    expect(cagrilar(kopru, 'gorev.olustur')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(0);
  });
});
