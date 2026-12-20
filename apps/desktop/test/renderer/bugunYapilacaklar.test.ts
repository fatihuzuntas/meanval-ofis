// @vitest-environment jsdom
// Bugünkü yapılacaklar: yerel tamamlama, hata toparlama, Google salt okuma, hızlı ekleme.
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDakikalikSaat } from '../../src/renderer/sekmeler/Kisisel/BugunTakvim.js';
import { BugunYapilacaklar } from '../../src/renderer/sekmeler/Kisisel/BugunYapilacaklar.js';
import { gecikmeEtiketi, gunBasligi, gunEkle, istanbulSaati, sonrakiGun, yaklasanGunler } from '../../src/renderer/sekmeler/Kisisel/bugunYapilacakMantik.js';
import { istanbulGunu } from '../../src/renderer/sekmeler/Kisisel/takvimGosterim.js';
import { ofisIle, sahteKopru, SahteHata, type Isleyici } from './yardimci.js';

// Yazma anındaki gün Date.now()'dan gelir: saat yalnız Date için sahte, varsayılan an `simdi`.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 10, 24, 9) }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const ID = '11111111-1111-4111-8111-111111111111';
const simdi = Date.UTC(2026, 10, 24, 9);
const BUGUN = '2026-11-24';
const oge = (id: string, kaynak: 'yerel' | 'harici', ek: Record<string, unknown> = {}) => ({
  id, kaynak, tur: 'yapilacak', sinif: 'ozel', durum: 'acik', revizyon: kaynak === 'yerel' ? 3 : null,
  vade: BUGUN, vadeSaati: null, atandi: false, atanabilir: false, baslik: { sinif: 'ozel', deger: id }, govde: { sinif: 'ozel', deger: '' }, ...ek,
});
const say = (k: { cagrilar: { method: string }[] }, m: string) => k.cagrilar.filter(c => c.method === m).length;
const kur = (ek: Record<string, Isleyici> = {}, ogeler: unknown[] = [oge(ID, 'yerel')], an = simdi) => {
  const kopru = sahteKopru({ 'not.liste': () => ({ ogeler }), ...ek });
  vi.setSystemTime(an);
  ofisIle(createElement(BugunYapilacaklar, { aktif: true, simdi: an }), { kopru });
  return kopru;
};

it('Tamamla tam parametreyle bir kez gider ve liste yenilenir', async () => {
  const kopru = kur({ 'not.tamamla': () => ({ id: ID, revizyon: 4, sinif: 'ozel' }) });
  fireEvent.click(await screen.findByRole('button', { name: `Tamamla: ${ID}` }));
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
  expect(kopru.cagrilar.filter(c => c.method === 'not.tamamla').map(c => c.params)).toEqual([{ id: ID, revizyon: 3, tamam: true }]);
});

it('hızlı çift tık tek not.tamamla üretir', async () => {
  const kopru = kur({ 'not.tamamla': () => ({ id: ID, revizyon: 4, sinif: 'ozel' }) });
  const d = await screen.findByRole('button', { name: `Tamamla: ${ID}` });
  fireEvent.click(d);
  fireEvent.click(d);
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
  expect(say(kopru, 'not.tamamla')).toBe(1);
});

it('revizyon_degisti hatası görünür, satır durur, liste yenilenir', async () => {
  const kopru = kur({ 'not.tamamla': () => { throw new SahteHata('revizyon_degisti', 'Öğe başka yerde değişti'); } });
  fireEvent.click(await screen.findByRole('button', { name: `Tamamla: ${ID}` }));
  expect((await screen.findByRole('alert')).textContent).toContain('Öğe başka yerde değişti');
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
  expect(screen.getByText(ID)).toBeTruthy();
});

it('Google satırında düğme yok', async () => {
  kur({}, [oge('gsatir', 'harici', { rozet: 'google' })]);
  const li = (await screen.findByText('gsatir')).closest('li')!;
  expect(within(li).queryByRole('button')).toBeNull();
});

it('hızlı ekleme not.kaydet yollar ve girdiyi temizler; boşluklu başlık çağrı üretmez', async () => {
  const kopru = kur({ 'not.kaydet': () => ({ id: ID, revizyon: 1, sinif: 'ozel' }) });
  const form = await screen.findByRole('form', { name: 'Bugüne yapılacak ekle' });
  const girdi = within(form).getByLabelText('Bugüne ekle:') as HTMLInputElement;
  fireEvent.change(girdi, { target: { value: '   ' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Ekle' }));
  expect(say(kopru, 'not.kaydet')).toBe(0);
  fireEvent.change(girdi, { target: { value: ' X ' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Ekle' }));
  await waitFor(() => expect(girdi.value).toBe(''));
  expect(kopru.cagrilar.filter(c => c.method === 'not.kaydet').map(c => c.params))
    .toEqual([{ tur: 'yapilacak', sinif: 'ozel', baslik: 'X', vade: BUGUN, vadeSaati: null }]);
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
});

it('notlar_kapali yanıtında bölüm ve form çizilmez', async () => {
  const kopru = sahteKopru({ 'not.liste': () => { throw new SahteHata('notlar_kapali', 'x'); } });
  ofisIle(createElement(BugunYapilacaklar, { aktif: true, simdi }), { kopru });
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(1));
  await new Promise(r => setTimeout(r, 20));
  expect(screen.queryByRole('region', { name: 'Bugünkü yapılacaklar' })).toBeNull();
  expect(screen.queryByRole('form', { name: 'Bugüne yapılacak ekle' })).toBeNull();
});

const kaydet = { 'not.kaydet': () => ({ id: ID, revizyon: 4, sinif: 'ozel' }) };

it('Saati geçti rozeti yalnız bugünkü geçmiş saatte çıkar', async () => {
  kur({}, [
    oge('a', 'yerel', { vadeSaati: '09:00' }), oge('b', 'yerel', { vadeSaati: '13:00' }),
    oge('c', 'yerel'), oge('d', 'yerel', { vade: '2026-11-23', vadeSaati: '09:00' }),
  ]);
  const li = async (t: string) => (await screen.findByText(t)).closest('li')!;
  expect(within(await li('a')).queryByText('Saati geçti')).toBeTruthy();
  expect(within(await li('b')).queryByText('Saati geçti')).toBeNull();
  expect(within(await li('c')).queryByText('Saati geçti')).toBeNull();
  expect(within(await li('d')).queryByText('Saati geçti')).toBeNull();
  expect(within(await li('d')).queryByText('Gecikti')).toBeTruthy();
});

const ertele = { 'not.ertele': () => ({ id: ID, revizyon: 4, sinif: 'ozel' }) };

it('Yarına yalnız {id, revizyon, vade} ile tek not.ertele yollar, liste yenilenir', async () => {
  const kopru = kur(ertele, [oge(ID, 'yerel', { govde: { sinif: 'ozel', deger: 'gövde metni' }, vadeSaati: '09:00' })]);
  fireEvent.click(await screen.findByRole('button', { name: `Yarına ertele: ${ID}` }));
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
  expect(kopru.cagrilar.filter(c => c.method === 'not.ertele').map(c => c.params)).toEqual([{ id: ID, revizyon: 3, vade: '2026-11-25' }]);
  expect(say(kopru, 'not.kaydet')).toBe(0);
});

it('Yarına çift tık tek çağrı; hata görünür, satır durur', async () => {
  const kopru = kur({ 'not.ertele': () => { throw new SahteHata('revizyon_degisti', 'Öğe başka yerde değişti'); } });
  const d = await screen.findByRole('button', { name: `Yarına ertele: ${ID}` });
  fireEvent.click(d);
  fireEvent.click(d);
  expect((await screen.findByRole('alert')).textContent).toContain('Öğe başka yerde değişti');
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
  expect(say(kopru, 'not.ertele')).toBe(1);
  expect(screen.getByText(ID)).toBeTruthy();
});

it('maskeli başlık ve gövdede Yarına çalışır; maskeli metin RPC\'ye girmez', async () => {
  const ID2 = '22222222-2222-4222-8222-222222222222';
  const kopru = kur(ertele, [
    oge(ID, 'yerel', { baslik: { sinif: 'ozel', deger: 'gizli-govde' }, govde: { sinif: 'ozel', deger: 'password: [GİZLİ:ortam]' } }),
    oge(ID2, 'yerel', { baslik: { sinif: 'ozel', deger: 'Token: [GİZLİ:ortam]' } }),
  ]);
  for (const [ad, sira] of [['gizli-govde', 1], ['Token: [GİZLİ:ortam]', 2]] as const) {
    const li = (await screen.findByText(ad)).closest('li')!;
    fireEvent.click(within(li).getByRole('button', { name: `Yarına ertele: ${ad}` }));
    await waitFor(() => expect(say(kopru, 'not.ertele')).toBe(sira));
  }
  const cagrilar = JSON.stringify(kopru.cagrilar.filter(c => c.method === 'not.ertele'));
  expect(cagrilar).not.toContain('GİZLİ');
  expect(cagrilar).not.toContain('password');
  expect(say(kopru, 'not.kaydet')).toBe(0);
});

it('Google satırında Yarına yok; not.ertele gitmez', async () => {
  const kopru = kur({}, [oge('gsatir', 'harici', { rozet: 'google' })]);
  const li = (await screen.findByText('gsatir')).closest('li')!;
  expect(within(li).queryByRole('button', { name: /Yarına/ })).toBeNull();
  expect(say(kopru, 'not.ertele')).toBe(0);
});

it('saatli hızlı ekleme vadeSaati taşır ve saati temizler', async () => {
  const kopru = kur(kaydet);
  const form = await screen.findByRole('form', { name: 'Bugüne yapılacak ekle' });
  const saat = within(form).getByLabelText('Saat (isteğe bağlı):') as HTMLInputElement;
  fireEvent.change(within(form).getByLabelText('Bugüne ekle:'), { target: { value: 'Y' } });
  fireEvent.change(saat, { target: { value: '14:30' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Ekle' }));
  await waitFor(() => expect(saat.value).toBe(''));
  expect(kopru.cagrilar.filter(c => c.method === 'not.kaydet').map(c => c.params))
    .toEqual([{ tur: 'yapilacak', sinif: 'ozel', baslik: 'Y', vade: BUGUN, vadeSaati: '14:30' }]);
});

const not = (id: string, ek: Record<string, unknown> = {}) => oge(id, 'yerel', { tur: 'not', ...ek });

it('Saati geçen notlar: İstanbul 11.00 öncesi ve önceki gün açık yerel not, tek kez; tek not.liste', async () => {
  const kopru = kur({}, [
    not('n09', { vadeSaati: '09:00' }), not('n11', { vadeSaati: '11:00' }), not('n13', { vadeSaati: '13:00' }),
    not('ndun', { vade: '2026-11-23', vadeSaati: '09:00' }), not('nsiz'), not('ntam', { vadeSaati: '08:00', durum: 'tamam' }),
    oge('nh', 'harici', { tur: 'not', vadeSaati: '08:00' }),
  ], Date.UTC(2026, 10, 24, 8)); // İstanbul 11.00
  const bolum = await screen.findByRole('list', { name: 'Saati geçen notlar' });
  expect(screen.getByRole('heading', { name: 'Saati geçen notlar' })).toBeTruthy();
  expect(within(bolum).getAllByRole('listitem').map(l => l.textContent?.split(' ')[0])).toEqual(['ndun', 'n09']);
  expect(within(bolum).getByText('23 Kasım Pazartesi 09:00', { exact: false })).toBeTruthy();
  expect(screen.getAllByText('n09')).toHaveLength(1);
  expect(screen.getAllByText('ndun')).toHaveLength(1);
  for (const id of ['n11', 'n13', 'nsiz', 'ntam', 'nh']) expect(screen.queryByText(id)).toBeNull();
  expect(say(kopru, 'not.liste')).toBe(1);
});

it('Dün 23.55 vadeli not bugün 08.00de bir kez; Yarına bugünün ertesi', async () => {
  const kopru = kur(ertele, [not('gece', { vade: '2026-11-23', vadeSaati: '23:55' }), not('ileri', { vade: '2026-11-25', vadeSaati: '07:00' })],
    Date.UTC(2026, 10, 24, 5)); // İstanbul 08.00
  const bolum = await screen.findByRole('list', { name: 'Saati geçen notlar' });
  expect(screen.getAllByText('gece')).toHaveLength(1);
  expect(within(bolum).queryByText('ileri')).toBeNull();
  expect(say(kopru, 'not.liste')).toBe(1);
  fireEvent.click(within(bolum).getByRole('button', { name: 'Yarına ertele: gece' }));
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
  expect(kopru.cagrilar.filter(c => c.method === 'not.ertele').map(c => c.params)).toEqual([{ id: 'gece', revizyon: 3, vade: '2026-11-25' }]);
});

it('Saati geçen notlar sıralı; Yarına yalnız {id, revizyon, vade} yollar', async () => {
  const kopru = kur(ertele, [not('b', { vadeSaati: '10:00' }), not('a', { vadeSaati: '07:30' })]);
  const bolum = await screen.findByRole('list', { name: 'Saati geçen notlar' });
  expect(within(bolum).getAllByRole('listitem').map(l => l.textContent?.startsWith('a'))).toEqual([true, false]);
  fireEvent.click(within(bolum).getByRole('button', { name: 'Yarına ertele: a' }));
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
  expect(kopru.cagrilar.filter(c => c.method === 'not.ertele').map(c => c.params)).toEqual([{ id: 'a', revizyon: 3, vade: '2026-11-25' }]);
});

it('Saati geçen not Tamamla ile tamamlanır; kilitli kasada bölüm görünmez', async () => {
  const kopru = kur({ 'not.tamamla': () => ({ id: ID, revizyon: 4, sinif: 'ozel' }) }, [not(ID, { vadeSaati: '07:30' })]);
  const bolum = await screen.findByRole('list', { name: 'Saati geçen notlar' });
  fireEvent.click(within(bolum).getByRole('button', { name: `Tamamla: ${ID}` }));
  await waitFor(() => expect(say(kopru, 'not.liste')).toBe(2));
  expect(kopru.cagrilar.filter(c => c.method === 'not.tamamla').map(c => c.params)).toEqual([{ id: ID, revizyon: 3, tamam: true }]);
  expect(screen.queryByRole('alert')).toBeNull();
  cleanup();
  const k2 = sahteKopru({ 'not.liste': () => { throw new SahteHata('kasa_kilitli', 'x'); } });
  ofisIle(createElement(BugunYapilacaklar, { aktif: true, simdi }), { kopru: k2 });
  await waitFor(() => expect(say(k2, 'not.liste')).toBe(1));
  await new Promise(r => setTimeout(r, 20));
  expect(screen.queryByText('Saati geçen notlar')).toBeNull();
});

it('saf yardımcılar', () => {
  expect(sonrakiGun('2026-11-30')).toBe('2026-12-01');
  expect(sonrakiGun('2026-12-31')).toBe('2027-01-01');
  expect(istanbulSaati(Date.UTC(2026, 10, 24, 9))).toBe('12:00');
});

const yak = (id: string, vade: string | null, ek: Record<string, unknown> = {}) => oge(id, 'yerel', { vade, ...ek });

it('Yaklaşan: +1 ve +7 dahil, bugün ve +8 dışarıda; harici/tamamlanmış/vadesiz elenir; tek not.liste', async () => {
  const kopru = kur({}, [
    yak('bugun', BUGUN), yak('p1', '2026-11-25'), yak('p7', '2026-12-01'), yak('p8', '2026-12-02'),
    yak('tam', '2026-11-26', { durum: 'tamam' }), yak('vsiz', null), oge('har', 'harici', { vade: '2026-11-26', rozet: 'google' }),
  ]);
  await screen.findByText('p1');
  expect(screen.getByText('p7')).toBeTruthy();
  for (const id of ['p8', 'tam', 'vsiz', 'har']) expect(screen.queryByText(id)).toBeNull();
  expect(screen.getAllByText('bugun')).toHaveLength(1); // yalnız bugünkü listede
  expect(screen.queryByRole('list', { name: 'Yaklaşan: 2026-11-24' })).toBeNull();
  expect(say(kopru, 'not.liste')).toBe(1);
});

it('Yaklaşan: gün başlığı, not ve yapılacak birlikte; saatliler saat sırasıyla, saatsizler sonra; Yarına yok', async () => {
  kur(ertele, [
    yak('sz', '2026-11-26', { tur: 'not' }), yak('s2', '2026-11-26', { vadeSaati: '15:00' }),
    yak('s1', '2026-11-26', { tur: 'not', vadeSaati: '08:30' }),
  ]);
  const l = await screen.findByRole('list', { name: 'Yaklaşan: 2026-11-26' });
  expect(within(l).getAllByRole('listitem').map((i) => i.textContent?.split(' ')[0] ?? '')).toEqual(['s1', 's2', 'sz']);
  expect(screen.getByRole('heading', { name: '26 Kasım Perşembe' })).toBeTruthy();
  expect(within(l).queryByRole('button', { name: /Yarına/ })).toBeNull();
  expect(within(l).getAllByRole('button', { name: /Tamamla/ })).toHaveLength(3);
});

it('Yaklaşan: maskeli başlık gösterilir; liste boşsa bölüm çizilmez', async () => {
  kur({}, [yak('m', '2026-11-25', { baslik: { sinif: 'ozel', deger: 'Token: [GİZLİ:ortam]' } })]);
  expect(await screen.findByText('Token: [GİZLİ:ortam]')).toBeTruthy();
  cleanup();
  kur({}, [yak('bugun2', BUGUN)]);
  await screen.findByText('bugun2');
  expect(screen.queryByRole('heading', { name: 'Önümüzdeki 7 gün' })).toBeNull();
});

it('Yaklaşan: İstanbul gece yarısında simdi ilerleyince aralık kayar', () => {
  const o = [yak('a', '2026-12-01'), yak('b', '2026-12-02')] as never[];
  const once = Date.UTC(2026, 10, 24, 20, 59); // İstanbul 23:59, gün 24
  const sonra = Date.UTC(2026, 10, 24, 21, 0); // İstanbul 00:00, gün 25
  expect(yaklasanGunler(o, istanbulGunu(once)).map((g) => g.gun)).toEqual(['2026-12-01']);
  expect(yaklasanGunler(o, istanbulGunu(sonra)).map((g) => g.gun)).toEqual(['2026-12-01', '2026-12-02']);
});

it('gunEkle negatif ve ay/yıl sınırlarında doğru gün verir', () => {
  expect(gunEkle('2024-03-01', -1)).toBe('2024-02-29');
  expect(gunEkle('2026-01-01', -1)).toBe('2025-12-31');
  expect(gunEkle('2026-12-31', 1)).toBe('2027-01-01');
  expect(gunEkle('2026-11-24', 0)).toBe('2026-11-24');
});

it('gecikmeEtiketi: dün, eski tarih, yıl farkı ve gecikmemiş', () => {
  expect(gecikmeEtiketi(gunEkle(BUGUN, -1), BUGUN)).toBe('Dün');
  expect(gecikmeEtiketi(gunEkle(BUGUN, -3), BUGUN)).toBe('21 Kas');
  expect(gecikmeEtiketi('2025-12-30', BUGUN)).toBe('30 Ara 2025');
  expect(gecikmeEtiketi(BUGUN, BUGUN)).toBeNull();
  expect(gecikmeEtiketi(null, BUGUN)).toBeNull();
});

it('geciken işler kendi vade etiketleriyle görünür, bugünkü saat rozeti kalır', async () => {
  kur({}, [
    oge('dun', 'yerel', { vade: gunEkle(BUGUN, -1) }),
    oge('uc', 'yerel', { vade: gunEkle(BUGUN, -3) }),
    oge('saat', 'yerel', { vadeSaati: '05:00' }),
  ]);
  expect((await screen.findByText('dun')).closest('li')?.textContent).toContain('Dün');
  expect((await screen.findByText('uc')).closest('li')?.textContent).toContain('21 Kas');
  const s = (await screen.findByText('saat')).closest('li');
  expect(s?.textContent).toContain('05:00');
  expect(s?.textContent).toContain('Saati geçti');
});

it('gecikmeEtiketi: gelecek tarih null; ay ve yıl sınırında Dün; geçersiz ya da taşan gün ham metin, fırlatmaz', () => {
  expect(gecikmeEtiketi('2026-11-25', BUGUN)).toBeNull();
  expect(gecikmeEtiketi('2026-11-30', '2026-12-01')).toBe('Dün');
  expect(gecikmeEtiketi('2025-12-31', '2026-01-01')).toBe('Dün');
  expect(gecikmeEtiketi('2024-02-29', '2024-03-01')).toBe('Dün');
  expect(gecikmeEtiketi('2025-12-30', '2026-01-01')).toBe('30 Ara 2025');
  expect(gecikmeEtiketi('2025-13-01', BUGUN)).toBe('2025-13-01');
  expect(gecikmeEtiketi('2026-02-30', '2026-03-05')).toBe('2026-02-30');
  expect(gecikmeEtiketi('2026-02-29', '2026-03-01')).toBe('2026-02-29');
  expect(gunBasligi('2026-11-31')).toBe('2026-11-31');
  expect(gunBasligi('2026-11-25')).toBe('25 Kasım Çarşamba');
});

it('kasadaki bozuk vadeli satır listeyi düşürmez: ham gün ve Gecikti görünür', async () => {
  kur({}, [oge('bozuk', 'yerel', { vade: '2025-13-01' }), oge('tasan', 'yerel', { vade: '2026-02-30' }), oge('saglam', 'yerel')]);
  expect((await screen.findByText('bozuk')).closest('li')?.textContent).toContain('2025-13-01');
  expect(screen.getByText('tasan').closest('li')?.textContent).toContain('2026-02-30');
  expect(screen.getByText('tasan').closest('li')?.textContent).toContain('Gecikti');
  expect(screen.getByText('saglam')).toBeTruthy();
});

it('gece yarısından sonra eski tik: Yarına ve Bugüne ekle yazma anındaki İstanbul gününü kullanır', async () => {
  const eskiTik = Date.UTC(2026, 10, 24, 20, 59, 30); // İstanbul 24 Kasım 23:59:30
  const kopru = kur({ ...ertele, ...kaydet }, [oge(ID, 'yerel')], eskiTik);
  await screen.findByRole('button', { name: `Yarına ertele: ${ID}` });
  vi.setSystemTime(Date.UTC(2026, 10, 24, 21, 0, 30)); // İstanbul 25 Kasım 00:00:30, tik henüz gelmedi
  fireEvent.click(screen.getByRole('button', { name: `Yarına ertele: ${ID}` }));
  await waitFor(() => expect(say(kopru, 'not.ertele')).toBe(1));
  expect(kopru.cagrilar.filter(c => c.method === 'not.ertele').map(c => c.params)).toEqual([{ id: ID, revizyon: 3, vade: '2026-11-26' }]);
  const form = screen.getByRole('form', { name: 'Bugüne yapılacak ekle' });
  fireEvent.change(within(form).getByLabelText('Bugüne ekle:'), { target: { value: 'Z' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Ekle' }));
  await waitFor(() => expect(say(kopru, 'not.kaydet')).toBe(1));
  expect(kopru.cagrilar.filter(c => c.method === 'not.kaydet').map(c => c.params))
    .toEqual([{ tur: 'yapilacak', sinif: 'ozel', baslik: 'Z', vade: '2026-11-25', vadeSaati: null }]);
});

it('useDakikalikSaat dakika sınırına hizalı: açılıştan 60 sn değil, sınırdan ~1 sn sonra güncellenir', () => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.UTC(2026, 10, 24, 20, 59, 58) });
  const { result } = renderHook(() => useDakikalikSaat(true));
  const ilk = result.current;
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(result.current).toBe(ilk); // aynı dakika: yeniden çizim yok
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(istanbulGunu(result.current)).toBe('2026-11-25');
  expect(result.current).toBe(Date.UTC(2026, 10, 24, 21, 0, 0));
});
