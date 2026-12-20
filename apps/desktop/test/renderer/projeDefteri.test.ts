// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import type { DefterListeSonucu, DefterSatiri, PanoProjesi } from '@ofis/contracts';
import { afterEach, expect, it } from 'vitest';
import { Projeler } from '../../src/renderer/sekmeler/Projeler.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

const PROJE: PanoProjesi = {
  id: 'lig', ad: 'YİLDİZ', kurumId: 'diger', durum: 'aktif', yerel: true, repo: null, hassas: false,
  geciciBitis: null, gitYok: true, sonCommit: null, yol: '/Users/x/Projelerim/yildiz', klasorDurumu: 'var',
};
const BOS_ENV = { ogeler: [], toplamSayi: 0, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null, kapsamFarki: { hamToplam: 0, tekilToplam: 0, nonForkToplam: 0, forkToplam: 0, ortusmeSayisi: 0, fark: 0, aciklama: 'Kapsam farkı' } };
const pano = (p: PanoProjesi) => ({ gizli: false, projeler: [p], kurumlar: [{ id: 'diger', ad: 'İNCİ', renk: '#123456' }], ipuclari: [] });

const GOREV: DefterSatiri = {
  id: 'oto:gorev:g1', kaynak: 'otomatik', zaman: 1_000, baslik: 'Giriş ekranı', revizyon: null,
  icerik: { tur: 'gorev', gorevId: 'g1', durum: 'bitti', arayuz: 'cep', gizli: false, saglayici: 'claude', hesapId: 'h1',
    hesapEtiket: 'Kişisel Claude', model: 'opus', oturumId: 's1', sureMs: 125_000, maliyetUsd: 0.42, tokenGirdi: 10, tokenCikti: 5, kosuSayisi: 2 },
};
const ELLE: DefterSatiri = {
  id: '6f1c3b2a-1111-4222-8333-444455556666', kaynak: 'elle', zaman: 2_000, baslik: 'Alan adı alındı', revizyon: 3,
  icerik: { tur: 'domain', alanAdi: 'yildiz.org' },
};
const liste = (satirlar: DefterSatiri[], ek: Partial<DefterListeSonucu> = {}): DefterListeSonucu => ({
  gizli: false, satirlar, panel: { panelId: 'cf1', uygulama: 'yildiz-web' }, sonraki: null, ...ek,
});

afterEach(() => { cleanup(); });

function ac(isleyiciler: Record<string, (p: unknown) => unknown>, ek: { kayitModu?: boolean; proje?: PanoProjesi } = {}) {
  const kopru = sahteKopru({ 'proje.pano': () => pano(ek.proje ?? PROJE), 'envanter.liste': () => BOS_ENV, ...isleyiciler });
  ofisIle(createElement(Projeler, { aktif: true }), { kopru, kayitModu: ek.kayitModu ?? false });
  return kopru;
}

it('klasör satırı yolu, durum rozetini ve yolAyarla çağrısını gösterir; hata Türkçe', async () => {
  const kopru = ac({
    'proje.yolAyarla': () => { throw new SahteHata('yol_cakismasi', 'x'); },
  }, { proje: { ...PROJE, klasorDurumu: 'yok' } });
  expect(await screen.findByText('/Users/x/Projelerim/yildiz')).toBeTruthy();
  expect(screen.getByText('Klasör yok')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /klasörü değiştir/ }));
  fireEvent.change(screen.getByLabelText('Klasör yolu'), { target: { value: '~/Documents/Projelerim/yeni' } });
  fireEvent.click(screen.getByLabelText(/Yoksa oluştur/));
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Bu klasör başka bir projeye ait.');
  expect(kopru.cagrilar.find(c => c.method === 'proje.yolAyarla')?.params)
    .toEqual({ projeId: 'lig', yol: '~/Documents/Projelerim/yeni', olustur: true });
});

it('klasör dizin değilse rozet gösterilir; kayıt modunda yol satırı yok', async () => {
  ac({}, { proje: { ...PROJE, klasorDurumu: 'dizin_degil' } });
  expect(await screen.findByText('Klasör değil')).toBeTruthy();
  cleanup();
  const kopru = sahteKopru({ 'proje.pano': () => ({ ...pano({ ...PROJE, yol: null }), gizli: true }), 'envanter.liste': () => BOS_ENV });
  ofisIle(createElement(Projeler, { aktif: true }), { kopru, kayitModu: true });
  await screen.findByText('YİLDİZ');
  expect(screen.queryByText('Klasör değil')).toBeNull();
  expect(screen.queryByRole('button', { name: /klasörü değiştir/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Defter' })).toBeNull();
});

it('defter satırları, çipler ve görev ayrıntıları çizilir; elle girdi silinir', async () => {
  let satirlar = [ELLE, GOREV];
  const kopru = ac({
    'defter.liste': () => liste(satirlar),
    'defter.sil': () => { satirlar = [GOREV]; return { id: ELLE.id, silindi: true }; },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Defter' }));
  const bolge = await screen.findByRole('region', { name: 'Proje defteri' });
  await within(bolge).findAllByText('Alan adı alındı');
  expect(within(bolge).getByText('yildiz.org')).toBeTruthy();
  expect(within(bolge).getByText('cf1 · yildiz-web')).toBeTruthy();
  expect(within(bolge).getAllByText('Kişisel Claude').length).toBeGreaterThan(0);
  expect(within(bolge).getByText(/Kişisel Claude · opus · Cep · 2 dk 5 sn · \$0.420/)).toBeTruthy();
  expect(within(bolge).getByRole('button', { name: /görev ayrıntıları/ })).toBeTruthy();
  fireEvent.click(within(bolge).getByRole('button', { name: 'Alan adı alındı · sil' }));
  await screen.findByText('Girdi silindi.');
  expect(kopru.cagrilar.find(c => c.method === 'defter.sil')?.params).toEqual({ id: ELLE.id, revizyon: 3 });
  expect(within(bolge).queryByRole('button', { name: /sil$/ })).toBeNull();
});

it('forma girilen elle girdi defter.kaydet parametrelerine dönüşür', async () => {
  const kopru = ac({
    'defter.liste': () => liste([]),
    'ortam.yenile': () => { throw new SahteHata('x', 'y'); },
    'defter.kaydet': () => ({ id: ELLE.id, revizyon: 1 }),
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Defter' }));
  await screen.findByText('Defterde henüz kayıt yok.');
  fireEvent.click(screen.getByRole('button', { name: 'Girdi ekle' }));
  fireEvent.change(screen.getByLabelText('Tür'), { target: { value: 'domain' } });
  fireEvent.change(screen.getByLabelText('Tarih ve saat'), { target: { value: '2026-11-20T10:30' } });
  fireEvent.change(screen.getByLabelText('Başlık'), { target: { value: 'Alan adı' } });
  fireEvent.change(screen.getByLabelText('Alan adı'), { target: { value: 'yildiz.org' } });
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(kopru.cagrilar.some(c => c.method === 'defter.kaydet')).toBe(true));
  expect(kopru.cagrilar.find(c => c.method === 'defter.kaydet')?.params).toEqual({
    projeId: 'lig', zaman: new Date('2026-11-20T10:30').getTime(), baslik: 'Alan adı', girdi: { tur: 'domain', alanAdi: 'yildiz.org' },
  });
});

it('revizyon çakışmasında Türkçe mesaj gösterilir ve liste yenilenir', async () => {
  const kopru = ac({
    'defter.liste': () => liste([ELLE]),
    'defter.kaydet': () => { throw new SahteHata('revizyon_degisti', 'x'); },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Defter' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Alan adı alındı · düzenle' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  expect((await screen.findByText(/başka yerden değişmiş/))).toBeTruthy();
  expect(kopru.cagrilar.find(c => c.method === 'defter.kaydet')?.params).toMatchObject({ id: ELLE.id, revizyon: 3 });
  expect(kopru.cagrilar.filter(c => c.method === 'defter.liste').length).toBeGreaterThan(1);
});

it('daha fazla düğmesi sonraki imleciyle çağırır; gizli yanıt kayıt modu metni verir', async () => {
  const kopru = ac({ 'defter.liste': p => (p as { once?: number }).once === undefined ? liste([GOREV], { sonraki: 1_000 }) : liste([ELLE]) });
  fireEvent.click(await screen.findByRole('button', { name: 'Defter' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Daha fazla' }));
  await screen.findAllByText('Alan adı alındı');
  expect(kopru.cagrilar.filter(c => c.method === 'defter.liste').map(c => c.params))
    .toEqual([{ projeId: 'lig' }, { projeId: 'lig', once: 1_000 }]);
  cleanup();
  ac({ 'defter.liste': () => liste([], { gizli: true, panel: null }) });
  fireEvent.click(await screen.findByRole('button', { name: 'Defter' }));
  expect(await screen.findByText('Kayıt modunda defter gizli.')).toBeTruthy();
});
