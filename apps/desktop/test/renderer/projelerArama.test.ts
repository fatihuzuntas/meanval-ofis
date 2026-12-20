// @vitest-environment jsdom
// Arama dalgası A: Projeler arama alanları, hariç listesi, boş durum, `/` çakışması, palet odak isteği.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, useState } from 'react';
import type { PanoProjesi, RepoKarti } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AramaKutusu } from '../../src/renderer/ortak/AramaKutusu.js';
import { Projeler } from '../../src/renderer/sekmeler/Projeler.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const yaz = (ad: string, deger: string) => fireEvent.change(screen.getByRole('searchbox', { name: ad }), { target: { value: deger } });
const proje = (id: string, ad: string, ek: Partial<PanoProjesi> = {}): PanoProjesi => ({
  id, ad, kurumId: 'meanval', durum: 'aktif', yerel: true, repo: null, hassas: false, geciciBitis: null, gitYok: false,
  sonCommit: null, yol: null, ...ek,
});
const haricRepo: RepoKarti = {
  id: 'gh:9', nodeId: 'N_9', fullName: 'org/gizli-depo', normalizedFullName: 'org/gizli-depo', owner: 'org',
  roles: ['collaborator'], ownerType: 'Organization', viewerPermission: 'READ', isFork: false,
  parentRepo: null, isArchived: false, isPrivate: false, language: null, pushedAt: null, localPath: null, projeId: null,
  cloneState: 'remote', suggestedState: 'haric', effectiveState: 'haric', stateSource: 'suggested',
  kurumId: null, kurumKaynagi: 'atanmamis', observedAt: 100, coverage: 'complete', accessUnverified: false,
  aliases: [], sourceScopes: [], katkilar: [],
  rozetler: { sahiplik: 'org / İşbirlikçi', rolEtiketi: 'İşbirlikçi', kurumEtiketi: 'Atanmamış',
    kendiSahibiMi: false, yerlesim: 'uzak', katkiEtiketi: null, erisimDogrulanamadi: false },
};
const env = (ogeler: RepoKarti[] = []) => ({
  ogeler, toplamSayi: ogeler.length, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null,
  kapsamFarki: { hamToplam: 0, tekilToplam: 0, nonForkToplam: 0, forkToplam: 0, ortusmeSayisi: 0, fark: 0, aciklama: 'x' },
});
const veri = [
  proje('lig', 'Lig Paneli', { durum: 'beklemede', hassas: true,
    canli: { baglantilar: [{ tur: 'canli', url: 'https://lig.ornek-alan.com/', engel: null }], coolify: null } }),
  proje('ekin', 'Ekin', { yerel: false, gitYok: true, kurumId: 'diger' }),
  proje('eski', 'Eski Depo'),
];
function kopru(ogeler: RepoKarti[] = []) {
  return sahteKopru({
    'proje.pano': () => ({
      gizli: false, ipuclari: [], projeler: veri,
      kurumlar: [{ id: 'meanval', ad: 'Meanval', renk: null }, { id: 'diger', ad: 'Diğer Kurum', renk: null }],
    }),
    'envanter.liste': () => env(ogeler),
  });
}
const kutu = () => screen.getByRole('searchbox', { name: 'Projelerde ara' }) as HTMLInputElement;

describe('Projeler araması (A)', () => {
  it('1: durum adı, rozet metni ve canlı alan adı aranır', async () => {
    ofisIle(createElement(Projeler, { aktif: true }), { kopru: kopru() });
    await screen.findByText('Ekin');
    yaz('Projelerde ara', 'beklemede');
    expect(screen.queryByText('Ekin')).toBeNull();
    expect(screen.getByText('Lig Paneli')).toBeTruthy();
    yaz('Projelerde ara', 'hassas');
    expect(screen.getByText('Lig Paneli')).toBeTruthy();
    expect(screen.queryByText('Eski Depo')).toBeNull();
    yaz('Projelerde ara', 'uzak');
    expect(screen.getByText('Ekin')).toBeTruthy();
    expect(screen.queryByText('Lig Paneli')).toBeNull();
    yaz('Projelerde ara', 'git yok');
    expect(screen.getByText('Ekin')).toBeTruthy();
    expect(screen.queryByText('Eski Depo')).toBeNull();
    yaz('Projelerde ara', 'ornek-alan');
    expect(screen.getByText('Lig Paneli')).toBeTruthy();
    expect(screen.queryByText('Ekin')).toBeNull();
  });

  it('2: hariç depolar eşleşmede açılır, kullanıcı kapatabilir, arama temizlenince eski hâline döner', async () => {
    const { container } = ofisIle(createElement(Projeler, { aktif: true }), { kopru: kopru([haricRepo]) });
    await screen.findByText('Ekin');
    const det = await waitFor(() => {
      const d = container.querySelector('details.pano-haric') as HTMLDetailsElement | null;
      expect(d).not.toBeNull();
      return d as HTMLDetailsElement;
    });
    expect(det.open).toBe(false);
    yaz('Projelerde ara', 'gizli-depo');
    await waitFor(() => expect(det.open).toBe(true));
    det.open = false;
    fireEvent(det, new Event('toggle'));
    await waitFor(() => expect(det.open).toBe(false));
    yaz('Projelerde ara', '');
    await waitFor(() => expect(det.open).toBe(false));
    yaz('Projelerde ara', 'gizli');
    await waitFor(() => expect(det.open).toBe(true));
  });

  it('2b: arama öncesi elle açılan hariç listesi arama temizlenince açık kalır', async () => {
    const { container } = ofisIle(createElement(Projeler, { aktif: true }), { kopru: kopru([haricRepo]) });
    await screen.findByText('Ekin');
    const det = await waitFor(() => container.querySelector('details.pano-haric') as HTMLDetailsElement);
    det.open = true;
    fireEvent(det, new Event('toggle'));
    await waitFor(() => expect(det.open).toBe(true));
    yaz('Projelerde ara', 'gizli');
    await waitFor(() => expect(det.open).toBe(true));
    det.open = false;
    fireEvent(det, new Event('toggle'));
    await waitFor(() => expect(det.open).toBe(false));
    yaz('Projelerde ara', '');
    await waitFor(() => expect(det.open).toBe(true));
  });

  it('3: arama açıkken boş sütun "Eşleşen yok" der, kapalıyken "Proje yok"', async () => {
    ofisIle(createElement(Projeler, { aktif: true }), { kopru: kopru() });
    await screen.findByText('Ekin');
    expect(screen.getAllByText('Proje yok').length).toBeGreaterThan(0);
    yaz('Projelerde ara', 'ekin');
    expect(screen.queryByText('Proje yok')).toBeNull();
    expect(screen.getAllByText('Eşleşen yok').length).toBeGreaterThan(0);
  });

  it('4: ana kutu `/` ile odaklanır; kısayolu kapalı kutu (defter) `/` almaz ve ipucu göstermez', async () => {
    ofisIle(createElement(Projeler, { aktif: true }), { kopru: kopru() });
    await screen.findByText('Ekin');
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(kutu());
    cleanup();
    render(createElement(AramaKutusu, { deger: '', degisti: () => undefined, ad: 'Defterde ara', kisayol: false }));
    const defter = screen.getByRole('searchbox', { name: 'Defterde ara' }) as HTMLInputElement;
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).not.toBe(defter);
    expect(defter.placeholder).toBe('Defterde ara');
  });

  it('5: odakIstegi aramayı temizler, kartı odaklar ve vurgular; aynı sayaç tekrar işlenmez', async () => {
    function Sarmal() {
      const [istek, setIstek] = useState<{ projeId: string; sayac: number } | undefined>(undefined);
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => setIstek({ projeId: 'ekin', sayac: 501 }) }, 'odakla'),
        createElement(Projeler, { aktif: true, odakIstegi: istek }));
    }
    ofisIle(createElement(Sarmal), { kopru: kopru() });
    await screen.findByText('Ekin');
    yaz('Projelerde ara', 'zzz');
    fireEvent.click(screen.getByRole('button', { name: 'odakla' }));
    const baslik = await screen.findByText('Ekin');
    await waitFor(() => expect(document.activeElement).toBe(baslik));
    expect(kutu().value).toBe('');
    expect(baslik.closest('li')?.className).toContain('pano-vurgu');
  });

  it('5b: istekle birlikte ilk kez kurulan Pano (başka sekmeden palet) veri gelince kartı odaklar', async () => {
    ofisIle(createElement(Projeler, { aktif: true, odakIstegi: { projeId: 'ekin', sayac: 601 } }), { kopru: kopru() });
    const baslik = await screen.findByText('Ekin');
    await waitFor(() => expect(document.activeElement).toBe(baslik));
    expect(baslik.closest('li')?.className).toContain('pano-vurgu');
  });

  it('5c: kurum süzgeci başka kurumdaysa Tümü\'ne alınır; hariç depo istenince liste açılır ve envanter kimliğiyle bulunur', async () => {
    const secKurum = vi.fn();
    ofisIle(createElement(Projeler, { aktif: true, odakIstegi: { projeId: 'ekin', sayac: 602 } }), { kopru: kopru(), kurum: 'meanval', secKurum });
    await waitFor(() => expect(secKurum).toHaveBeenCalledWith('tumu'));
    cleanup();
    const { container } = ofisIle(createElement(Projeler, { aktif: true, odakIstegi: { projeId: 'gh:9', sayac: 603 } }), { kopru: kopru([haricRepo]) });
    const baslik = await screen.findByText('org/gizli-depo');
    await waitFor(() => expect(document.activeElement).toBe(baslik));
    expect((container.querySelector('details.pano-haric') as HTMLDetailsElement).open).toBe(true);
  });
});
