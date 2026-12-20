// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import type { EnvanterListeSonucu, PanoProjesi, ProjePanoSonucu, RepoKarti } from '@ofis/contracts';
import { afterEach, expect, it } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { Projeler } from '../../src/renderer/sekmeler/Projeler.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';

const PROJE: PanoProjesi = {
  id: 'lig', ad: 'YİLDİZ', kurumId: 'diger', durum: 'aktif', yerel: true, repo: null, hassas: true,
  geciciBitis: null, gitYok: true, sonCommit: null,
};
const KURUMLAR = [{ id: 'diger', ad: 'İNCİ', renk: '#123456' }];
const PROC = {
  procId: 'bcf47c1a-1e70-4b6a-9943-88136619d032', projeId: 'lig', profilId: 'dev', durum: 'hazir',
  atananPort: 4100, port: 4101, dinlenenPortlar: [4101], baslangic: 100, bitis: null, cikisKodu: null,
};
const PROFILLER = {
  projeId: 'lig', paketYoneticisi: 'pnpm', profiller: [{ id: 'dev', ad: 'Geliştirme', komut: 'pnpm dev', kaynak: 'elle', tur: 'betik' }],
  uyarilar: [], surecler: [], algilanmaZamani: 100,
};
const uzak: RepoKarti = {
  id: 'gh:123', nodeId: 'N_1', fullName: 'org/ekin', normalizedFullName: 'org/ekin', owner: 'org',
  roles: ['collaborator'], ownerType: 'Organization', viewerPermission: 'READ', isFork: false,
  parentRepo: null, isArchived: false, isPrivate: false, language: null, pushedAt: null, localPath: null, projeId: null,
  cloneState: 'remote', suggestedState: 'beklemede', effectiveState: 'beklemede', stateSource: 'suggested',
  kurumId: null, kurumKaynagi: 'atanmamis', observedAt: 100, coverage: 'complete', accessUnverified: false,
  aliases: [], sourceScopes: [], katkilar: [],
  rozetler: { sahiplik: 'org / İşbirlikçi', rolEtiketi: 'İşbirlikçi', kurumEtiketi: 'Atanmamış',
    kendiSahibiMi: false, yerlesim: 'uzak', katkiEtiketi: '3 commit', erisimDogrulanamadi: false },
};

function envanter(...ogeler: RepoKarti[]): EnvanterListeSonucu {
  return {
    ogeler, toplamSayi: ogeler.length, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null,
    kapsamFarki: { hamToplam: 130, tekilToplam: 120, nonForkToplam: 115,
      forkToplam: 5, ortusmeSayisi: 5, fark: 10, aciklama: 'Kapsam farkı' },
  };
}

function pano(...projeler: PanoProjesi[]): ProjePanoSonucu {
  return { gizli: false, projeler, kurumlar: KURUMLAR, ipuclari: [] };
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

it('dört sütunda sürükleme ve klavye seçimi aynı doğrulanmış RPC’yi kullanır', async () => {
  let proje = PROJE;
  const kopru = sahteKopru({
    'proje.pano': () => pano(proje),
    'envanter.liste': () => envanter(uzak),
    'proje.durumDegistir': p => {
      if (p && typeof p === 'object' && 'durum' in p && (p.durum === 'arsiv' || p.durum === 'gecici')) {
        proje = { ...proje, durum: p.durum };
      }
      return { degisti: true, durum: proje.durum };
    },
  });
  ofisIle(createElement(Projeler, { aktif: true }), { kopru });
  const aktif = await screen.findByRole('region', { name: /Aktif/ });
  const baslik = await within(aktif).findByText('YİLDİZ');
  const arsiv = screen.getByRole('region', { name: /Arşiv/ });
  expect(screen.getByRole('region', { name: /Beklemede/ })).toBeTruthy();
  const aktarim = new Map<string, string>();
  const dataTransfer = { effectAllowed: '', dropEffect: '', setData: (k: string, v: string) => aktarim.set(k, v),
    getData: (k: string) => aktarim.get(k) ?? '' };
  fireEvent.drop(arsiv, { dataTransfer });
  expect(kopru.cagrilar.filter(c => c.method === 'proje.durumDegistir')).toHaveLength(0);
  const kart = baslik.closest('li');
  if (!kart) throw new Error('Kart bulunamadı');
  fireEvent.dragStart(kart, { dataTransfer });
  fireEvent.dragOver(arsiv, { dataTransfer });
  fireEvent.drop(arsiv, { dataTransfer });
  await within(arsiv).findByText('YİLDİZ');
  const secim = within(arsiv).getByRole('combobox', { name: /Durumu değiştir/ });
  secim.focus();
  fireEvent.change(secim, { target: { value: 'gecici' } });
  const gecici = screen.getByRole('region', { name: /Geçici/ });
  await within(gecici).findByText('YİLDİZ');
  expect(kopru.cagrilar.filter(c => c.method === 'proje.durumDegistir').map(c => c.params)).toEqual([
    { projeId: 'lig', durum: 'arsiv', oncekiDurum: 'aktif' },
    { projeId: 'lig', durum: 'gecici', oncekiDurum: 'arsiv' },
  ]);
  expect(document.activeElement).toBe(within(gecici).getByText('YİLDİZ'));
});

it('kurum süzgeci ve renk çalışır; öneri ancak düğmeye basılınca yanıtlanır', async () => {
  const kopru = sahteKopru({
    'proje.pano': () => ({ ...pano(PROJE), ipuclari: [{ id: 7, projeId: 'lig', kural: 'salona', olusturuldu: 100, hedefler: ['beklemede'] }] }),
    'envanter.liste': () => envanter(uzak),
    'ipucu.yanitla': () => ({ yanitlandi: true }),
  });
  ofisIle(createElement(Projeler, { aktif: true }), { kopru, kurum: 'diger' });
  const bolge = await screen.findByRole('region', { name: /Yaşam döngüsü önerileri/ });
  expect(screen.queryByText('org/ekin')).toBeNull();
  expect(screen.getByText('İNCİ', { selector: 'span.rozet' }).firstElementChild?.getAttribute('style')).toContain('18, 52, 86');
  expect(kopru.cagrilar.filter(c => c.method === 'ipucu.yanitla')).toHaveLength(0);
  fireEvent.click(within(bolge).getByRole('button', { name: 'Şimdi değil' }));
  await screen.findByText('Öneri yanıtlandı.');
  expect(kopru.cagrilar.find(c => c.method === 'ipucu.yanitla')?.params).toEqual({ ipucuId: 7, yanit: 'ertele' });
});

it('arşivde tek profili bir tıkla çalıştırır, gerçek portu ve logu gösterir, durdurur', async () => {
  const kopru = sahteKopru({
    'proje.pano': () => pano({ ...PROJE, durum: 'arsiv' }),
    'envanter.liste': () => envanter(),
    'calistir.profiller': () => PROFILLER,
    'calistir.baslat': () => PROC,
    'calistir.log': () => ({ procId: PROC.procId, satirlar: ['Sunucu hazır'], kesik: false }),
    'calistir.durdur': () => ({ ...PROC, durum: 'durdu', port: null, bitis: 120 }),
  });
  ofisIle(createElement(Projeler, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'Çalıştır' }));
  await screen.findByText(/Port 4101/);
  expect(kopru.cagrilar.find(c => c.method === 'calistir.baslat')?.params).toEqual({ projeId: 'lig', profilId: 'dev' });
  fireEvent.click(screen.getByRole('button', { name: 'Log' }));
  expect(await screen.findByText('Sunucu hazır')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Durdur' }));
  expect(await screen.findByText('Durdu')).toBeTruthy();
});

it('uzak kart kontrat üzerinden klonlar ve kurulum beklediğini gösterir', async () => {
  const kopru = sahteKopru({
    'proje.pano': () => pano(),
    'envanter.liste': () => envanter(uzak),
    'repo.klonlaCalistir': () => ({ durum: 'kurulum_gerekli', yerelYol: '/gecici', yeniKlon: true,
      kurulum: { komut: 'pnpm install', nedenler: ['Bağımlılıklar kurulu değil'] } }),
  });
  ofisIle(createElement(Projeler, { aktif: true }), { kopru });
  expect(await screen.findByText('3 commit')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Klonla ve çalıştır' }));
  expect(await screen.findByText('Kurulum gerekli')).toBeTruthy();
  expect(kopru.cagrilar.find(c => c.method === 'repo.klonlaCalistir')?.params).toEqual({ projeId: 'github-org.ekin', repo: 'org/ekin' });
  expect(kopru.cagrilar.some(c => c.method === 'calistir.baslat')).toBe(false);
});

it('kayıt modunda pano ve log eski revizyonun gerçek adlarını tekrar göstermez', async () => {
  let gizli = false;
  let loguBitir: (d: unknown) => void = () => undefined;
  const kopru = sahteKopru({
    'ofis.durum': () => ({ hostVersion: '1', protocolVersion: 1, lastEventId: 0, kayitModu: gizli }),
    'kurum.eslemeKartlari': () => [],
    'proje.pano': () => gizli
      ? { gizli, projeler: [{ ...PROJE, id: 'proje-pano-1', ad: 'Proje A', kurumId: 'kurum-pano-1' }],
          kurumlar: [{ id: 'kurum-pano-1', ad: 'Kurum A', renk: '#123456' }], ipuclari: [] } : pano(PROJE),
    'envanter.liste': () => gizli ? envanter() : envanter(uzak),
    'calistir.profiller': () => ({ ...PROFILLER, surecler: [PROC] }),
    'calistir.log': () => new Promise(coz => { loguBitir = coz; }),
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(Uygulama));
  await screen.findAllByRole('tab');
  sekmeyeGit('Projeler');
  expect(await screen.findByText('YİLDİZ')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Profiller ve loglar' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Log' }));
  await waitFor(() => expect(kopru.cagrilar.some(c => c.method === 'calistir.log')).toBe(true));
  await act(async () => {
    gizli = true;
    kopru.modRev = 1;
    kopru.olayGonder(olay('proje.durum'));
    loguBitir({ procId: PROC.procId, satirlar: ['YİLDİZ İNCİ lig ekin'], kesik: false });
  });
  expect(await screen.findByText('Proje A')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/YİLDİZ|İNCİ|\blig\b|\besam\b/iu);
  expect(screen.queryByRole('button', { name: 'Log' })).toBeNull();
});
