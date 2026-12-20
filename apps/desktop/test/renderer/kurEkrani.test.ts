// @vitest-environment jsdom
// Kur ve TL tahsilat ekranı (Dalga 6b O4): kart kur eki, "Ödendi" formu, ödenmiş döviz satırı, Finans Kurlar listesi.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { MusteriOdemeSatiriSemasi, type MusteriOdemeSatiri, type OneriKarti } from '@ofis/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { bugunGunu, dovizMetni, kurE4Cevir, kurMetni, tahsilatMetni } from '../../src/renderer/ortak/kurGosterim.js';
import { Kurlar } from '../../src/renderer/sekmeler/finans/Kurlar.js';
import { OdemeTablosu } from '../../src/renderer/sekmeler/musteriler/OdemeTablosu.js';
import { GirdiFormu } from '../../src/renderer/sekmeler/onay/GirdiFormu.js';
import { KartGovdesi } from '../../src/renderer/sekmeler/onay/KartGovdesi.js';
import { BOS_FORM, girdiOlustur } from '../../src/renderer/sekmeler/onay/onayMantik.js';
import { onizlemeHataMetni, onizlemeSatirlari } from '../../src/renderer/sekmeler/onay/onizlemeGosterim.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);

const KUR = { kurE4: 506_286, bultenGunu: '2026-11-24', kaynak: 'tcmb', eski: false } as const;
const tahsilatKarti = (kur?: typeof KUR | (Omit<typeof KUR, 'eski'> & { eski: boolean })): OneriKarti => ({
  id: 9, tur: 'tahsilat', durum: 'acik', musteriId: null, hizmetId: null, varlik: 'Örnek', kanitOzeti: 'k', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null,
  veri: { tur: 'tahsilat', eylem: 'showcase_odendi', eylemler: ['showcase_odendi', 'showcase_bol'], odemeId: '55555555-5555-4555-8555-555555555555', donemBaslangic: '2026-01-05', donemBitis: '2027-01-05', tutarKurus: 10_000, paraBirimi: 'USD', vade: '2027-01-05', ...(kur === undefined ? {} : { kur }) },
} as unknown as OneriKarti);

it('saf biçimler: kur, döviz, tahsilat satırı, elle kur ayrıştırma', () => {
  expect(kurMetni(506_286)).toBe('50,6286');
  expect(kurMetni(506_286, true)).toBe('50,63');
  expect(dovizMetni(10_000, 'USD')).toBe('100 $');
  expect(dovizMetni(506_300, 'TRY')).toBe('5.063 TL');
  expect(dovizMetni(10_050, 'EUR')).toBe('100,50 €');
  expect(tahsilatMetni({ kurus: 10_000, paraBirimi: 'USD' }, { tutarKurus: 506_300, paraBirimi: 'TRY', kurE4: 506_286, kurGunu: '2026-11-24', kaynak: 'tcmb' }))
    .toBe('100 $ · 5.063 TL alındı · kur 50,63 (TCMB 24 Kas)');
  expect(kurE4Cevir('50,63')).toBe(506_300);
  expect(kurE4Cevir('50.6286')).toBe(506_286);
  expect(kurE4Cevir('0,5')).toBeNull();
  expect(kurE4Cevir('abc')).toBeNull();
  expect(bugunGunu(new Date('2026-11-24T22:30:00Z'))).toBe('2026-11-25');
});

it('girdiOlustur: döviz alacağında TL tahsilat; elle kur, TCMB (null) ve "döviz olarak alındı"', () => {
  const d = { ...BOS_FORM, tarih: '2026-11-25' };
  expect(girdiOlustur('showcase_odendi', d, 10_000, 'USD')).toEqual({ ok: false, hata: expect.stringContaining('Alınan TL') });
  expect(girdiOlustur('showcase_odendi', { ...d, tlTutar: '5.063' }, 10_000, 'USD'))
    .toEqual({ ok: true, girdi: { eylem: 'showcase_odendi', tarih: '2026-11-25', dekont: null, tahsilat: { tutarKurus: 506_300, kurE4: null } } });
  expect(girdiOlustur('showcase_odendi', { ...d, tlTutar: '5.063', kur: '50,63' }, 10_000, 'USD'))
    .toEqual({ ok: true, girdi: { eylem: 'showcase_odendi', tarih: '2026-11-25', dekont: null, tahsilat: { tutarKurus: 506_300, kurE4: 506_300 } } });
  expect(girdiOlustur('showcase_odendi', { ...d, tlTutar: '5.063', kur: 'x' }, 10_000, 'USD').ok).toBe(false);
  expect(girdiOlustur('showcase_odendi', { ...d, dovizOlarak: true }, 10_000, 'USD'))
    .toEqual({ ok: true, girdi: { eylem: 'showcase_odendi', tarih: '2026-11-25', dekont: null } });
  expect(girdiOlustur('showcase_odendi', d, 10_000, 'TRY').ok).toBe(true);
  expect(girdiOlustur('showcase_bakim_satiri', { ...BOS_FORM, kok: '2026-01-05', tutar: '100' }, null)).toMatchObject({ ok: true, girdi: { paraBirimi: 'TRY' } });
});

it('tahsilat kartı: "$100,00 ≈ 5.063 TL · kur 50,6286 · TCMB 24 Kas" ve eski bülten rozeti', () => {
  render(createElement(KartGovdesi, { kart: tahsilatKarti(KUR) }));
  expect(screen.getByText(/≈ 5\.063 TL · kur 50,6286 · TCMB 24 Kas/)).toBeTruthy();
  expect(screen.queryByText('Kur eski')).toBeNull();
  cleanup();
  render(createElement(KartGovdesi, { kart: tahsilatKarti({ ...KUR, eski: true }) }));
  expect(screen.getByText('Kur eski')).toBeTruthy();
  cleanup();
  render(createElement(KartGovdesi, { kart: tahsilatKarti() }));
  expect(screen.queryByText(/≈/)).toBeNull();
});

it('Ödendi formu: döviz alacağında Alınan TL ve kur alanı, bugünse canlı karşılık, gönderimde tahsilat', () => {
  const gonder = vi.fn();
  render(createElement(GirdiFormu, { kart: tahsilatKarti(KUR), mesgul: false, gonder }));
  fireEvent.change(screen.getByLabelText('Ödeme tarihi'), { target: { value: bugunGunu() } });
  fireEvent.change(screen.getByLabelText('Alınan TL'), { target: { value: '5.063' } });
  expect(screen.getByRole('status').textContent).toContain('Karşılık');
  expect(screen.getByRole('status').textContent).toContain('kur 50,6286');
  fireEvent.click(screen.getByRole('button', { name: 'Ödendi' }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'showcase_odendi', tarih: bugunGunu(), dekont: null, tahsilat: { tutarKurus: 506_300, kurE4: null } });
  gonder.mockClear();
  fireEvent.click(screen.getByLabelText(/olarak alındı/));
  expect(screen.queryByLabelText('Alınan TL')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Ödendi' }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'showcase_odendi', tarih: bugunGunu(), dekont: null });
});

it('Ödendi formu: TL alacakta TL alanı yok', () => {
  const k = tahsilatKarti(); (k.veri as { paraBirimi: string }).paraBirimi = 'TRY';
  render(createElement(GirdiFormu, { kart: k, mesgul: false, gonder: vi.fn() }));
  expect(screen.queryByLabelText('Alınan TL')).toBeNull();
});

it('onay diyaloğu: TL tahsilat alanları etiketlenir ve biçimlenir', () => {
  const o = { degisiklik: { alanlar: [
    { alan: 'settled_try_minor', onceki: null, yeni: '506300' }, { alan: 'fx_rate_e4', onceki: null, yeni: '506286' },
    { alan: 'fx_rate_date', onceki: null, yeni: '2026-11-24' }, { alan: 'fx_source', onceki: null, yeni: 'tcmb_satis' },
    { alan: 'covered_minor', onceki: null, yeni: '10000' },
  ] } } as never;
  const s = onizlemeSatirlari(o, 'USD');
  expect(s.map((x) => x.etiket)).toEqual(['Alınan TL', 'Kur', 'Kur günü', 'Kur kaynağı', 'Karşılanan tutar']);
  expect(s[0]?.yeni).toBe(new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(5063));
  expect(s[1]?.yeni).toBe('50,6286');
  expect(s[2]?.yeni).toBe('24 Kas');
  expect(s[3]?.yeni).toBe('TCMB döviz satış');
  expect(s[4]?.yeni).toContain('$');
});

it('müşteri ödeme tablosu: ödenmiş döviz satırında tahsilat; alan yoksa eski görünüm', () => {
  const satir = (tahsilat?: MusteriOdemeSatiri['tahsilat']): MusteriOdemeSatiri => MusteriOdemeSatiriSemasi.parse({
    id: '55555555-5555-4555-8555-555555555555', hizmetId: null, aciklama: 'Bakım', durum: 'odendi', vade: '2026-11-20', kalanGun: -5, gecikmis: false,
    odemeTarihi: '2026-11-25', tutar: { kurus: 10_000, paraBirimi: 'USD' }, kaynaktaSilindi: false, ...(tahsilat === undefined ? {} : { tahsilat }),
  });
  render(createElement(OdemeTablosu, { odemeler: [satir({ tutarKurus: 506_300, paraBirimi: 'TRY', kurE4: 506_286, kurGunu: '2026-11-24', kaynak: 'tcmb' })], toplamAdet: 1 }));
  expect(screen.getByText('100 $ · 5.063 TL alındı · kur 50,63 (TCMB 24 Kas)')).toBeTruthy();
  cleanup();
  render(createElement(OdemeTablosu, { odemeler: [satir()], toplamAdet: 1 }));
  expect(screen.queryByText(/alındı/)).toBeNull();
});

const kurYaniti = () => ({ gizli: false, sonBasariliGun: '2026-11-30', kurlar: [
  { para: 'USD', gun: '2026-11-24', kaynak: 'tcmb', kurE4: 506_286, cekildiAt: 1 },
  { para: 'USD', gun: '2026-11-24', kaynak: 'elle', kurE4: 507_000, cekildiAt: 2 },
] });

it('Finans Kurlar listesi: bültenler ve elle girilenler; boş, hata ve kayıt modu', async () => {
  const kopru = sahteKopru({ 'kur.liste': kurYaniti });
  ofisIle(createElement(Kurlar, { aktif: true }), { kopru });
  expect(await screen.findByText('50,6286')).toBeTruthy();
  // Başlık bülten günü ile çekim gününü ayırır.
  expect(screen.getByText(/son bülten/).textContent).toContain('24');
  expect(screen.getByText(/son çekim/).textContent).toContain('30');
  expect(screen.getByText('50,7000')).toBeTruthy();
  expect(screen.getByText('Elle girildi')).toBeTruthy();
  expect(kopru.cagrilar[0]).toEqual({ method: 'kur.liste', params: { limit: 24 } });
  cleanup();
  ofisIle(createElement(Kurlar, { aktif: true }), { kopru: sahteKopru({ 'kur.liste': () => ({ gizli: false, sonBasariliGun: null, kurlar: [] }) }) });
  expect(await screen.findByText(/Henüz kur yok/)).toBeTruthy();
  cleanup();
  ofisIle(createElement(Kurlar, { aktif: true }), { kopru: sahteKopru({}) });
  expect((await screen.findByRole('alert')).textContent).toBeTruthy();
  cleanup();
  const gizli = sahteKopru({ 'kur.liste': kurYaniti });
  ofisIle(createElement(Kurlar, { aktif: true }), { kopru: gizli, kayitModu: true });
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Kurlar' })).toBeNull());
  expect(gizli.cagrilar.some((c) => c.method === 'kur.liste')).toBe(false);
});

it('onay diyaloğu: ana teklifte müşteri ve çift taslak uyarısı etiketlenir; yansima_eski host açıklamasıyla görünür', () => {
  const o = { degisiklik: { alanlar: [
    { alan: 'musteri_adi', onceki: null, yeni: 'Alfa · Alfa AŞ' }, { alan: 'acik_ana_taslak_adedi', onceki: null, yeni: '1' },
  ] } } as never;
  const s = onizlemeSatirlari(o, 'TRY');
  expect(s[0]).toEqual({ etiket: 'Müşteri', onceki: '—', yeni: 'Alfa · Alfa AŞ' });
  expect(s[1]).toMatchObject({ etiket: expect.stringContaining('açık ana teklif taslağı'), uyari: true });
  expect(onizlemeHataMetni({ kod: 'yansima_eski', mesaj: 'Showcase henüz v6 değil; ana teklif yazılamaz.' })).toContain('v6');
  expect(onizlemeHataMetni({ kod: 'makbuz_bekliyor', mesaj: 'x' })).toBe('Yazım sonucu belirsiz; makbuzu alın.');
});
