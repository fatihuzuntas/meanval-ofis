// @vitest-environment jsdom
// GitHub senkron hatası Projeler'de nedeni ve çözüm önerisiyle görünür; özet satırı eksikliği gizlemez.
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { EnvanterListeSonucu, SenkronHatasi, SenkronOzeti } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { SenkronDurumu } from '../../src/renderer/sekmeler/projeler/SenkronDurumu.js';

afterEach(cleanup);

const KAPSAM: EnvanterListeSonucu['kapsamFarki'] = {
  hamToplam: 3, tekilToplam: 2, nonForkToplam: 2, forkToplam: 0, ortusmeSayisi: 1, fark: 0, aciklama: 'ham fazlası örtüşme',
};
const hata = (kod: SenkronHatasi['kod']): SenkronHatasi => ({ kapsam: 'user/repos:owner', kod, httpDurum: 401, mesaj: 'ham mesaj', zamanMs: 1 });
const ozet = (hatalar: SenkronHatasi[]) => ({ durum: 'error', hatalar } as unknown as SenkronOzeti);

describe('GitHub senkron durumu', () => {
  it('kimlik hatasında eksik senkron etiketi ve gh auth login önerisi görünür', () => {
    render(createElement(SenkronDurumu, {
      kapsam: KAPSAM, eksikSenkron: true, etiket: 'eksik senkron', sonSenkron: ozet([hata('kimlik')]), gizli: false,
    }));
    const durum = screen.getByRole('status');
    expect(durum.textContent).toContain('Eksik senkron');
    expect(durum.textContent).toContain('GitHub oturumu bulunamadı ya da süresi doldu');
    expect(durum.textContent).toContain('gh auth login');
    expect(durum.textContent).not.toContain('ham mesaj');
    expect(screen.getByText(/GitHub · son senkron eksik · 2 tekil depo/)).toBeTruthy();
  });

  it('kota ve ağ hatası ayrı metinle, tekrar etmeden görünür', () => {
    render(createElement(SenkronDurumu, {
      kapsam: KAPSAM, eksikSenkron: true, etiket: null, sonSenkron: ozet([hata('kota'), hata('ag'), hata('ag')]), gizli: false,
    }));
    expect(screen.getAllByText(/GitHub’a ulaşılamadı/)).toHaveLength(1);
    expect(screen.getByText(/istek sınırına ulaşıldı/)).toBeTruthy();
  });

  it('senkron tamsa uyarı yok, özet satırı düz', () => {
    render(createElement(SenkronDurumu, { kapsam: KAPSAM, eksikSenkron: false, etiket: null, sonSenkron: ozet([]), gizli: false }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText(/^GitHub · 2 tekil depo/)).toBeTruthy();
  });
});
