// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { PanoProjesi } from '@ofis/contracts';
import { afterEach, expect, it } from 'vitest';
import { Projeler } from '../../src/renderer/sekmeler/Projeler.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

const PROJE: PanoProjesi = {
  id: 'lig', ad: 'YİLDİZ', kurumId: 'diger', durum: 'aktif', yerel: true, repo: null, hassas: false,
  geciciBitis: null, gitYok: true, sonCommit: null, yol: '/Users/x/Projelerim/yildiz', klasorDurumu: 'var',
  coolifyPanel: null, coolifySecenekleri: ['cf1', 'cf2'],
};
const BOS_ENV = { ogeler: [], toplamSayi: 0, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null, kapsamFarki: { hamToplam: 0, tekilToplam: 0, nonForkToplam: 0, forkToplam: 0, ortusmeSayisi: 0, fark: 0, aciklama: 'Kapsam farkı' } };
const pano = (p: PanoProjesi, gizli = false) => ({ gizli, projeler: [p], kurumlar: [{ id: 'diger', ad: 'İNCİ', renk: '#123456' }], ipuclari: [] });

afterEach(() => { cleanup(); });

function ac(isleyiciler: Record<string, (p: unknown) => unknown>, proje: PanoProjesi = PROJE) {
  const kopru = sahteKopru({ 'proje.pano': () => pano(proje), 'envanter.liste': () => BOS_ENV, ...isleyiciler });
  ofisIle(createElement(Projeler, { aktif: true }), { kopru, kayitModu: false });
  return kopru;
}

it('seçim doğru parametreyle çağrılır; "Bağlı değil" panelId null gönderir', async () => {
  const kopru = ac({ 'proje.coolifyAta': () => ({ adet: 1 }) });
  const secim = await screen.findByLabelText('Coolify paneli', { selector: 'select' });
  fireEvent.change(secim, { target: { value: 'cf2' } });
  await screen.findByText('YİLDİZ');
  expect(kopru.cagrilar.find(c => c.method === 'proje.coolifyAta')?.params).toEqual({ projeId: 'lig', panelId: 'cf2' });
  cleanup();
  const k2 = ac({ 'proje.coolifyAta': () => ({ adet: 1 }) }, { ...PROJE, coolifyPanel: 'cf1' });
  const s2 = await screen.findByLabelText('Coolify paneli', { selector: 'select' });
  fireEvent.change(s2, { target: { value: '' } });
  await screen.findByText('YİLDİZ');
  expect(k2.cagrilar.find(c => c.method === 'proje.coolifyAta')?.params).toEqual({ projeId: 'lig', panelId: null });
});

it('panel_yok hatası Türkçe alert olarak gösterilir', async () => {
  ac({ 'proje.coolifyAta': () => { throw new SahteHata('panel_yok', 'x'); } });
  fireEvent.change(await screen.findByLabelText('Coolify paneli', { selector: 'select' }), { target: { value: 'cf1' } });
  expect((await screen.findByRole('alert')).textContent).toBe('Panel bu projenin kurumunda tanımlı değil.');
});

it('seçenek ve bağ yoksa ipucu gösterilir, select yok', async () => {
  ac({}, { ...PROJE, coolifySecenekleri: [] });
  expect(await screen.findByText("Bu kurum için Coolify paneli yok — Bağlantılar'dan ekleyin.")).toBeTruthy();
  expect(screen.queryByLabelText('Coolify paneli', { selector: 'select' })).toBeNull();
});

it('kayıt modunda ve alanlar yokken satır çizilmez', async () => {
  const kopru = sahteKopru({ 'proje.pano': () => pano({ ...PROJE, yol: null, coolifyPanel: null, coolifySecenekleri: [] }, true), 'envanter.liste': () => BOS_ENV });
  ofisIle(createElement(Projeler, { aktif: true }), { kopru, kayitModu: true });
  await screen.findByText('YİLDİZ');
  expect(screen.queryByText('Coolify paneli')).toBeNull();
  expect(screen.queryByText(/Coolify paneli yok/)).toBeNull();
  cleanup();
  const eski: PanoProjesi = { ...PROJE };
  delete eski.coolifyPanel;
  delete eski.coolifySecenekleri;
  ac({}, eski);
  await screen.findByText('YİLDİZ');
  expect(screen.queryByText('Coolify paneli')).toBeNull();
});

it('bağlı uygulama varken seçim satır içi onay ister; Vazgeç çağrı yapmaz, Onayla yazar', async () => {
  const kopru = ac({ 'proje.coolifyAta': () => ({ adet: 1 }) },
    { ...PROJE, coolifyPanel: 'cf1', coolifyUygulamaVar: true, coolifyUygulamaAd: 'yildiz-web' });
  fireEvent.change(await screen.findByLabelText('Coolify paneli', { selector: 'select' }), { target: { value: 'cf2' } });
  expect((await screen.findByText(/bağlı Coolify uygulamasını \(yildiz-web\) projeden ayırır/))).toBeTruthy();
  expect(kopru.cagrilar.some(c => c.method === 'proje.coolifyAta')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
  expect(screen.queryByText(/projeden ayırır/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Coolify paneli', { selector: 'select' }), { target: { value: '' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Onayla' }));
  await screen.findByText('YİLDİZ');
  expect(kopru.cagrilar.filter(c => c.method === 'proje.coolifyAta').map(c => c.params)).toEqual([{ projeId: 'lig', panelId: null }]);
});

it('yaml_yazilamadi Türkçe; kurumda olmayan mevcut bağ notlanır', async () => {
  ac({ 'proje.coolifyAta': () => { throw new SahteHata('yaml_yazilamadi', 'x'); } },
    { ...PROJE, coolifyPanel: 'eski', coolifySecenekleri: ['cf1'] });
  expect(await screen.findByText('eski (bu kurumda değil — etkisiz)')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Coolify paneli', { selector: 'select' }), { target: { value: 'cf1' } });
  expect((await screen.findByRole('alert')).textContent).toBe('Coolify paneli kaydedilemedi.');
});

it('açıklama enjeksiyonun yalnız Claude görevlerine yapıldığını söyler', async () => {
  ac({});
  await screen.findByLabelText('Coolify paneli', { selector: 'select' });
  const aciklama = document.getElementById('coolify-lig-aciklama')?.textContent ?? '';
  expect(aciklama).toMatch(/Claude görevleri/);
  expect(aciklama).not.toMatch(/ajan görevleri/);
});
