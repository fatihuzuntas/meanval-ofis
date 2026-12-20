// @vitest-environment jsdom
// Proje kartı canlı satırı: Canlıyı aç · Demoyu aç · Coolify'da aç + mevcut Coolify gözlemi (plan §5.4).
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { EnvanterListeSonucu, PanoCanli, PanoProjesi, ProjePanoSonucu } from '@ofis/contracts';
import { afterEach, expect, it } from 'vitest';
import { Projeler } from '../../src/renderer/sekmeler/Projeler.js';
import { ofisIle, sahteKopru } from './yardimci.js';

const AN = Date.parse('2026-11-22T06:00:00Z');
const CANLI: PanoCanli = {
  baglantilar: [
    { tur: 'canli', url: 'https://ark.example/giris', engel: null },
    { tur: 'demo', url: 'http://localhost:4100', engel: 'https_degil' },
    { tur: 'coolify', url: 'https://coolify.example/', engel: null },
  ],
  coolify: { esleme: 'eslesti', uygulamaAd: 'ARK Web', durum: 'running', saglik: 'saglikli', observedAt: AN, stale: false },
};
const PROJE: PanoProjesi = {
  id: 'ark-web', ad: 'ARK Vitrin', kurumId: 'ark', durum: 'aktif', yerel: true, repo: null, hassas: false,
  geciciBitis: null, gitYok: false, sonCommit: null, canli: CANLI,
};
const BOS_ENVANTER: EnvanterListeSonucu = {
  ogeler: [], toplamSayi: 0, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null,
  kapsamFarki: { hamToplam: 0, tekilToplam: 0, nonForkToplam: 0, forkToplam: 0, ortusmeSayisi: 0, fark: 0, aciklama: '' },
};

function pano(gizli: boolean, ...projeler: PanoProjesi[]): ProjePanoSonucu {
  return { gizli, projeler, kurumlar: [{ id: 'ark', ad: gizli ? 'Kurum A' : 'ARK', renk: null }], ipuclari: [] };
}

function kur(sonuc: ProjePanoSonucu, kayitModu = false) {
  const kopru = sahteKopru({ 'proje.pano': () => sonuc, 'envanter.liste': () => BOS_ENVANTER });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  const ekran = ofisIle(createElement(Projeler, { aktif: true }), { kopru, kayitModu });
  return { kopru, ...ekran };
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

it('kart canlı ve Coolify bağlantısını açar, mevcut sağlık ve gözlem zamanını gösterir; adres köprüye gitmez', async () => {
  const { kopru, container } = kur(pano(false, PROJE));
  const canliDugme = await screen.findByRole('button', { name: 'ARK Vitrin · Canlıyı aç' });
  expect(canliDugme.textContent).toContain('ark.example');
  expect(screen.getByRole('button', { name: 'ARK Vitrin · Coolify’da aç' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Demoyu aç/ })).toBeNull();
  expect(screen.getByText('Demo · localhost:4100 · yalnız https adresi açılır')).toBeTruthy();
  expect(screen.getByText(/Coolify · ARK Web · Çalışıyor · Sağlıklı/)).toBeTruthy();
  expect(container.querySelector('time')?.getAttribute('dateTime')).toBe(new Date(AN).toISOString());

  fireEvent.click(canliDugme);
  fireEvent.click(screen.getByRole('button', { name: 'ARK Vitrin · Coolify’da aç' }));
  await waitFor(() => expect(kopru.acilanBaglantilar).toEqual([
    { projeId: 'ark-web', tur: 'canli' }, { projeId: 'ark-web', tur: 'coolify' },
  ]));
  expect(kopru.acilanUrller).toEqual([]);
  expect(await screen.findByRole('status')).toHaveProperty('textContent', 'ARK Vitrin · sistem tarayıcısında açıldı');
});

it('aynı adlı iki Coolify uygulamasında hedef tahmin edilmez: Coolify düğmesi yok, neden yazılır', async () => {
  const belirsiz: PanoProjesi = { ...PROJE, canli: {
    baglantilar: [{ tur: 'coolify', url: null, engel: 'belirsiz' }],
    coolify: { esleme: 'belirsiz', uygulamaAd: null, durum: null, saglik: null, observedAt: AN, stale: true },
  } };
  kur(pano(false, belirsiz));
  expect(await screen.findByText(/Coolify · aynı adlı birden çok uygulama var; hedef tahmin edilmedi/)).toBeTruthy();
  expect(screen.getByText(/· eski/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Coolify’da aç/ })).toBeNull();
});

it('köprü reddederse hata gösterilir', async () => {
  const { kopru } = kur(pano(false, PROJE));
  kopru.projeBaglantiAc = async () => ({ ok: false, hata: { kod: 'kayit_modu', mesaj: 'Kayıt modunda bağlantılar kapalı' } });
  fireEvent.click(await screen.findByRole('button', { name: 'ARK Vitrin · Canlıyı aç' }));
  expect(await screen.findByText('Kayıt modunda bağlantılar kapalı')).toHaveProperty('className', 'hata');
  expect(document.body.textContent).not.toContain('(kayit_modu)');
  expect(screen.queryAllByRole('alert')).toHaveLength(1);
});

it('kayıt modunda adres, uygulama adı ve düğme DOM’a girmez; sağlık durumu kalır', async () => {
  const gizli: PanoProjesi = { ...PROJE, id: 'proje-pano-1', ad: 'Proje A', kurumId: 'kurum-pano-1', canli: {
    baglantilar: (['canli', 'demo', 'coolify'] as const).map(tur => ({ tur, url: null, engel: 'kayit_modu' as const })),
    coolify: { ...CANLI.coolify!, uygulamaAd: null },
  } };
  const { container } = kur(pano(true, gizli), true);
  expect(await screen.findByText(/Coolify · Çalışıyor · Sağlıklı/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /aç$/ })).toBeNull();
  expect(container.innerHTML).not.toMatch(/ark\.example|coolify\.example|localhost|ARK Web|ARK Vitrin/u);
});

it('kayıt modu açıkken host henüz gizli olmayan pano dönerse kart çizilmez', async () => {
  kur(pano(false, PROJE), true);
  await screen.findAllByText('Proje yok');
  expect(document.body.innerHTML).not.toMatch(/ark\.example|ARK Vitrin/u);
});
