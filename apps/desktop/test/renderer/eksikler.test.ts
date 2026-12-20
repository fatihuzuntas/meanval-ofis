// @vitest-environment jsdom
// Müşteriler > Eksikler: sekme rozeti, yalnız eksik alanların girdileri, Hepsi bende, canlı sahiplik hatası, tek kart gönderimi,
// açık kart rozeti, salt-okunur bölüm, boş durum, kayıt modu ve olayla tazeleme.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EksikHizmet, EksikMusteri, EksikOdeme, EksikTeklif, MusteriEksiklerSonucu } from '@ofis/contracts';
import { Musteriler } from '../../src/renderer/sekmeler/Musteriler.js';
import { ofisIle, olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const M1 = '11111111-1111-4111-8111-111111111111';
const H1 = '22222222-2222-4222-8222-222222222222';
const H2 = '33333333-3333-4333-8333-333333333333';
const T1 = '44444444-4444-4444-8444-444444444444';
const P1 = '66666666-6666-4666-8666-666666666666';

function hizmet(ek: Partial<EksikHizmet> = {}): EksikHizmet {
  return {
    hizmetId: H1, tur: 'alan_adi', etiket: null, tanimlayici: 'ornek.com', saglayici: null, donemBaslangic: null, donemBitis: '2027-01-01', tutar: null, paraBirimi: 'TRY',
    hesapSahibi: 'bilinmiyor', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak', aktif: true,
    eksikler: ['saglayici', 'hesap_sahibi', 'odeyen', 'yansitma'], acikOdemeAdedi: 0, tutarsizOdemeAdedi: 0, acikOdemeler: [], yazilabilir: true, ...ek,
  };
}
function musteri(ek: Partial<EksikMusteri> = {}): EksikMusteri {
  return { musteriId: M1, ad: 'Örnek Ltd', iliski: null, durum: 'aktif', yazilabilir: true, eksikler: ['iliski'], acikKartId: null, hizmetler: [hizmet()], teklifler: [], ...ek };
}
function sonuc(musteriler: EksikMusteri[], ek: Partial<MusteriEksiklerSonucu> = {}): MusteriEksiklerSonucu {
  return {
    gizli: false, durum: 'guncel', kesitAt: Date.UTC(2026, 10, 25, 9, 0), musteriler,
    sayilar: { musteri: musteriler.length, toplam: 6, yazilabilir: 5, saltOkunur: 1 }, ...ek,
  };
}
const liste = () => ({ gizli: false, durum: 'guncel', kesitAt: 1, cekildiAt: 1, nesil: 1, esitleniyor: false, sonHata: null, musteriler: [] });

async function eksiklerAc(kopru: ReturnType<typeof sahteKopru>, ek: { onayAc?: (id: number) => void; kayitModu?: boolean } = {}) {
  const sonuc = ofisIle(createElement(Musteriler, { aktif: true, ...(ek.onayAc === undefined ? {} : { onayAc: ek.onayAc }) }), { kopru, ...(ek.kayitModu === undefined ? {} : { kayitModu: ek.kayitModu }) });
  fireEvent.click(await screen.findByRole('button', { name: /^Eksikler/ }));
  return sonuc;
}
function teklif(ek: Partial<EksikTeklif> = {}): EksikTeklif {
  return { teklifId: T1, baslik: 'Web sitesi', durum: 'gonderildi', toplam: null, paraBirimi: 'TRY', gecerlilik: null, eksikler: ['teklif_toplam'], yazilabilir: true, ...ek };
}
function odeme(ek: Partial<EksikOdeme> = {}): EksikOdeme {
  return { odemeId: P1, aciklama: 'Yenileme 2026', vade: '2026-10-01', durum: 'gecikti', tutar: { kurus: 125000, paraBirimi: 'TRY' }, tur: 'hizmet', faturali: false, yazilabilir: true, ...ek };
}
const islemCagrilari = (k: ReturnType<typeof sahteKopru>) => k.cagrilar.filter((c) => c.method === 'musteri.eksikIslemAc');
const kartCagrilari = (k: ReturnType<typeof sahteKopru>) => k.cagrilar.filter((c) => c.method === 'musteri.eksikKartAc');

describe('Eksikler sekmesi', () => {
  it('rozet düzeltilebilir sayıyı gösterir; satırda yalnız eksik alanların girdileri vardır', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri({ hizmetler: [hizmet({ yansitma: 'yok' })] })]) });
    await eksiklerAc(kopru);
    expect(screen.getByRole('button', { name: /^Eksikler\s*5$/ })).toBeTruthy();
    const satir = (await screen.findByText(/Alan adı yenileme · ornek\.com/)).closest('fieldset') as HTMLElement;
    expect(within(satir).getByLabelText('Sağlayıcı')).toBeTruthy();
    expect(within(satir).getByLabelText('Hesap sahibi')).toBeTruthy();
    expect(within(satir).queryByLabelText('Tutar')).toBeNull();
    expect(within(satir).queryByLabelText('Dönem başlangıcı')).toBeNull();
    expect(within(satir.closest('section') as HTMLElement).getByLabelText('İlişki')).toBeTruthy();
  });

  it('Hepsi bende üç alanı doldurur ama göndermez', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri()]) });
    await eksiklerAc(kopru);
    const satir = (await screen.findByText(/Alan adı yenileme · ornek\.com/)).closest('fieldset') as HTMLElement;
    fireEvent.click(within(satir).getByRole('button', { name: 'Hepsi bende' }));
    expect((within(satir).getByLabelText('Hesap sahibi') as HTMLSelectElement).value).toBe('biz');
    expect((within(satir).getByLabelText('Ödeyen') as HTMLSelectElement).value).toBe('biz');
    expect((within(satir).getByLabelText('Yansıtma') as HTMLSelectElement).value).toBe('ayri');
    expect(kartCagrilari(kopru)).toHaveLength(0);
  });

  it('sahiplik kuralı ihlali canlı hata gösterir ve düğmeyi kapatır', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri()]) });
    await eksiklerAc(kopru);
    const satir = (await screen.findByText(/Alan adı yenileme · ornek\.com/)).closest('fieldset') as HTMLElement;
    fireEvent.change(within(satir).getByLabelText('Ödeyen'), { target: { value: 'musteri' } });
    fireEvent.change(within(satir).getByLabelText('Yansıtma'), { target: { value: 'ayri' } });
    expect(within(satir).getByText('Müşteri ödüyorsa yansıtma "yok" olmalı')).toBeTruthy();
    expect(within(satir).getByLabelText('Ödeyen').getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByRole('button', { name: 'Bu müşteri için onay kartı aç' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('müşteri başına tek kart: ilişki + hizmet düzenlemeleri + yeni hizmet tek RPC ile gider', async () => {
    const kopru = sahteKopru({
      'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri({ hizmetler: [hizmet(), hizmet({ hizmetId: H2, tanimlayici: 'diger.com', eksikler: ['tutar'], yansitma: 'ayri', hesapSahibi: 'biz', odeyen: 'biz' })] })]),
      'musteri.eksikKartAc': () => ({ oneriId: 12 }),
    });
    await eksiklerAc(kopru);
    const buton = (await screen.findByRole('button', { name: 'Bu müşteri için onay kartı aç' })) as HTMLButtonElement;
    expect(buton.disabled).toBe(true);
    const a = (await screen.findByText(/Alan adı yenileme · ornek\.com/)).closest('fieldset') as HTMLElement;
    fireEvent.change(within(a.closest('section') as HTMLElement).getByLabelText('İlişki'), { target: { value: 'dogrudan' } });
    fireEvent.click(within(a).getByRole('button', { name: 'Hepsi bende' }));
    fireEvent.change(within(a).getByLabelText('Sağlayıcı'), { target: { value: 'GoDaddy' } });
    const b = screen.getByText(/Alan adı yenileme · diger\.com/).closest('fieldset') as HTMLElement;
    fireEvent.change(within(b).getByLabelText('Tutar'), { target: { value: '1.250,00' } });
    fireEvent.click(within(b).getByLabelText('Pasife al'));
    expect(buton.disabled).toBe(false);
    fireEvent.click(buton);
    await waitFor(() => expect(kartCagrilari(kopru)).toHaveLength(1));
    expect(kartCagrilari(kopru)[0]?.params).toEqual({
      musteri: { mod: 'mevcut', musteriId: M1, iliski: 'dogrudan' },
      guncellemeler: [
        { hizmetId: H1, set: { saglayici: 'GoDaddy', hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri' } },
        { hizmetId: H2, set: { tutarKurus: 125000, paraBirimi: 'TRY', aktif: false } },
      ],
      yeniHizmetler: [],
    });
    expect(await screen.findByText('Onay kartı açıldı.')).toBeTruthy();
  });

  it('Yeni hizmet ekle: alan adı zorunlu, küçük harfe çevrilir', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri({ hizmetler: [] })]), 'musteri.eksikKartAc': () => ({ oneriId: 3 }) });
    await eksiklerAc(kopru);
    const blok = (await screen.findByRole('region', { name: 'Örnek Ltd' })) as HTMLElement;
    fireEvent.click(within(blok).getByRole('button', { name: 'Yeni hizmet ekle' }));
    const buton = within(blok).getByRole('button', { name: 'Bu müşteri için onay kartı aç' }) as HTMLButtonElement;
    expect(buton.disabled).toBe(true);
    expect(within(blok).getByText(/Alan adı hizmetinde tanımlayıcı/)).toBeTruthy();
    fireEvent.change(within(blok).getByLabelText('Alan adı (zorunlu)'), { target: { value: 'YENI.com' } });
    fireEvent.change(within(blok).getByLabelText('Dönem bitişi (zorunlu)'), { target: { value: '2027-05-01' } });
    fireEvent.click(within(blok).getByRole('button', { name: 'Hepsi bende' }));
    expect(buton.disabled).toBe(false);
    fireEvent.click(buton);
    await waitFor(() => expect(kartCagrilari(kopru)).toHaveLength(1));
    const p = kartCagrilari(kopru)[0]?.params as { yeniHizmetler: { tanimlayici: string; yansitma: string; donemYil: number }[] };
    expect(p.yeniHizmetler[0]).toMatchObject({ tanimlayici: 'yeni.com', yansitma: 'ayri', donemYil: 1 });
  });

  it('host hatası blokta gösterilir, ana ekran bozulmaz', async () => {
    const kopru = sahteKopru({
      'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri({ iliski: 'dogrudan' })]),
      'musteri.eksikKartAc': () => { throw new SahteHata('girdi_gecersiz', 'Satır geçersiz'); },
    });
    await eksiklerAc(kopru);
    const a = (await screen.findByText(/Alan adı yenileme · ornek\.com/)).closest('fieldset') as HTMLElement;
    fireEvent.click(within(a).getByRole('button', { name: 'Hepsi bende' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bu müşteri için onay kartı aç' }));
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  });

  it('açık kartı olan müşteride rozet ve "Onay kutusunda aç" onayAc çağırır', async () => {
    const onayAc = vi.fn();
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri({ acikKartId: 41 })]) });
    await eksiklerAc(kopru, { onayAc });
    expect(await screen.findByText('Onay kartı açık')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Onay kutusunda aç' }));
    expect(onayAc).toHaveBeenCalledExactlyOnceWith(41);
  });

  it('Ofis\'ten yazılamayanlar bölümü yok; teklif ve ödeme eksikleri blokta işlem satırı olur', async () => {
    const m = musteri({
      iliski: 'dogrudan', eksikler: [],
      hizmetler: [hizmet({ hizmetId: H2, tanimlayici: 'pasif.com', aktif: false, eksikler: ['pasif_acik_odeme'], acikOdemeAdedi: 1 })],
      teklifler: [teklif()],
    });
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([m]) });
    await eksiklerAc(kopru);
    expect(await screen.findByText(/Teklif · Web sitesi/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: "Ofis'ten yazılamayanlar" })).toBeNull();
  });

  it('ödeme Sil: sebep zorunlu (3+ karakter), kart musteri.eksikIslemAc ile açılır', async () => {
    const m = musteri({ iliski: 'dogrudan', eksikler: [], hizmetler: [hizmet({ hizmetId: H2, tanimlayici: 'pasif.com', aktif: false, eksikler: ['pasif_acik_odeme'], acikOdemeAdedi: 1, acikOdemeler: [odeme()] })] });
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([m]), 'musteri.eksikIslemAc': () => ({ oneriId: 9 }) });
    await eksiklerAc(kopru);
    fireEvent.click(await screen.findByRole('button', { name: 'Sil' }));
    const ac = screen.getByRole('button', { name: 'Silme kartı aç' }) as HTMLButtonElement;
    expect(ac.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Silme sebebi (zorunlu)'), { target: { value: 'ab' } });
    expect(screen.getByText('Sebep en az 3 karakter olmalı.')).toBeTruthy();
    expect(ac.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Silme sebebi (zorunlu)'), { target: { value: ' Hizmet kapandı ' } });
    fireEvent.click(ac);
    await waitFor(() => expect(islemCagrilari(kopru)).toHaveLength(1));
    expect(islemCagrilari(kopru)[0]?.params).toEqual({ tur: 'odeme_silme', odemeId: P1, sebep: 'Hizmet kapandı' });
    expect(await screen.findByText('Onay kartı açıldı.')).toBeTruthy();
  });

  it('faturalı ödeme silinemez: Sil kapalı ve neden yazılı', async () => {
    const m = musteri({ iliski: 'dogrudan', eksikler: [], hizmetler: [hizmet({ eksikler: ['pasif_acik_odeme'], acikOdemeAdedi: 1, acikOdemeler: [odeme({ faturali: true, yazilabilir: false })] })] });
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([m]) });
    await eksiklerAc(kopru);
    expect(((await screen.findByRole('button', { name: 'Sil' })) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Faturalı ödeme silinemez.')).toBeTruthy();
  });

  it('teklif düzeltme: yalnız değişen alanlar karta gider; para birimi değişince toplam zorunlu', async () => {
    const m = musteri({ iliski: 'dogrudan', eksikler: [], hizmetler: [], teklifler: [teklif()] });
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([m]), 'musteri.eksikIslemAc': () => ({ oneriId: 10 }) });
    await eksiklerAc(kopru);
    const satir = (await screen.findByText(/Teklif · Web sitesi/)).closest('fieldset') as HTMLElement;
    const buton = within(satir).getByRole('button', { name: 'Teklif düzeltme kartı aç' }) as HTMLButtonElement;
    expect(buton.disabled).toBe(true);
    fireEvent.change(within(satir).getByLabelText('Tutar'), { target: { value: '1.500,50' } });
    fireEvent.change(within(satir).getByLabelText('Geçerlilik'), { target: { value: '2027-02-01' } });
    fireEvent.change(within(satir).getByLabelText('Durum'), { target: { value: 'kabul' } });
    expect(within(satir).getByText('Kabul edilince müşteri aktif olur.')).toBeTruthy();
    fireEvent.click(buton);
    await waitFor(() => expect(islemCagrilari(kopru)).toHaveLength(1));
    expect(islemCagrilari(kopru)[0]?.params).toEqual({ tur: 'teklif_duzeltme', teklifId: T1, set: { toplamKurus: 150050, gecerlilik: '2027-02-01', durum: 'kabul' } });
  });

  it('müşteri durumu seçimi karta girer; pasif seçilince uyarı görünür', async () => {
    const m = musteri({ iliski: 'dogrudan', eksikler: [], durum: 'aktif', hizmetler: [hizmet({ aktif: true })] });
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([m]), 'musteri.eksikKartAc': () => ({ oneriId: 11 }) });
    await eksiklerAc(kopru);
    const durum = (await screen.findByLabelText('Durum')) as HTMLSelectElement;
    expect(Array.from(durum.options).map((o) => o.textContent)).toEqual(['Teklif', 'Aktif', 'Pasif', 'Tamamlandı']);
    fireEvent.change(durum, { target: { value: 'pasif' } });
    expect(screen.getByText(/Müşteri pasife alınınca 1 etkin hizmet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Bu müşteri için onay kartı aç' }));
    await waitFor(() => expect(kartCagrilari(kopru)).toHaveLength(1));
    expect((kartCagrilari(kopru)[0]?.params as { musteri: unknown }).musteri).toEqual({ mod: 'mevcut', musteriId: M1, durum: 'pasif' });
  });

  it('boş durum "Eksik bilgi yok"; yeni müşteri formu yine de açıktır', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([], { sayilar: { musteri: 0, toplam: 0, yazilabilir: 0, saltOkunur: 0 } }) });
    await eksiklerAc(kopru);
    expect(await screen.findByText('Eksik bilgi yok')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Yeni müşteri + hizmet' })).toBeTruthy();
  });

  it('kayıt modunda "Kayıt modunda gizli"; eksikler hiç istenmez', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri()]) });
    await eksiklerAc(kopru, { kayitModu: true });
    expect(await screen.findByText('Kayıt modunda gizli')).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'musteri.eksikler')).toBe(false);
  });

  it('host gizli:true dönerse de gizli metni gösterilir', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([], { gizli: true }) });
    await eksiklerAc(kopru);
    expect(await screen.findByText('Kayıt modunda gizli')).toBeTruthy();
  });

  it('musteri.guncellendi ve oneri.guncellendi olayları listeyi tazeler', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri()]) });
    const { olaylar } = await eksiklerAc(kopru);
    await screen.findByText(/Alan adı yenileme · ornek\.com/);
    const adet = () => kopru.cagrilar.filter((c) => c.method === 'musteri.eksikler').length;
    const once = adet();
    act(() => olaylar.ekle(olay('oneri.guncellendi')));
    await waitFor(() => expect(adet()).toBe(once + 1));
    act(() => olaylar.ekle(olay('musteri.guncellendi', { basarili: true, degisti: true, nesil: 2 })));
    await waitFor(() => expect(adet()).toBe(once + 2));
  });
});

describe('Yeni müşteri + hizmet', () => {
  it('slug addan türer, ≥1 hizmet olmadan gönderilemez, tek kart açar', async () => {
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([]), 'musteri.eksikKartAc': () => ({ oneriId: 5 }) });
    await eksiklerAc(kopru);
    const form = (await screen.findByRole('form', { name: 'Yeni müşteri + hizmet' })) as HTMLElement;
    const buton = within(form).getByRole('button', { name: 'Yeni müşteri için onay kartı aç' }) as HTMLButtonElement;
    fireEvent.change(within(form).getByLabelText('Müşteri adı'), { target: { value: 'Şükrü Çağlayan' } });
    expect((within(form).getByLabelText('Kısa ad (slug)') as HTMLInputElement).value).toBe('sukru-caglayan');
    expect(buton.disabled).toBe(true);
    fireEvent.click(within(form).getByRole('button', { name: 'Yeni hizmet ekle' }));
    fireEvent.change(within(form).getByLabelText('Alan adı (zorunlu)'), { target: { value: 'sukru.com' } });
    fireEvent.change(within(form).getByLabelText('Dönem bitişi (zorunlu)'), { target: { value: '2027-02-01' } });
    fireEvent.change(within(form).getByLabelText('İlişki'), { target: { value: 'ic_marka' } });
    expect(buton.disabled).toBe(false);
    fireEvent.click(buton);
    await waitFor(() => expect(kartCagrilari(kopru)).toHaveLength(1));
    const p = kartCagrilari(kopru)[0]?.params as { musteri: unknown; guncellemeler: unknown[]; yeniHizmetler: unknown[] };
    expect(p.musteri).toEqual({ mod: 'yeni', ad: 'Şükrü Çağlayan', sirket: null, slug: 'sukru-caglayan', iliski: 'ic_marka' });
    expect(p.guncellemeler).toEqual([]);
    expect(p.yeniHizmetler).toHaveLength(1);
  });
});

describe('Eksikler bulgu düzeltmeleri (arayüz)', () => {
  it('R6/R7a: yansıtma ayri seçilince tutar girdisi hizmetin para biriminden açılır', async () => {
    const h = hizmet({ yansitma: 'yok', odeyen: 'biz', hesapSahibi: 'biz', paraBirimi: 'USD', eksikler: ['yansitma'] });
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri({ hizmetler: [h] })]) });
    await eksiklerAc(kopru);
    const satir = (await screen.findByText(/Alan adı yenileme · ornek\.com/)).closest('fieldset') as HTMLElement;
    expect(within(satir).queryByLabelText('Tutar')).toBeNull();
    fireEvent.change(within(satir).getByLabelText('Yansıtma'), { target: { value: 'ayri' } });
    expect(within(satir).getByLabelText('Tutar')).toBeTruthy();
    expect((within(satir).getByLabelText('Para birimi') as HTMLSelectElement).value).toBe('USD');
  });

  it('R7b: yansıtma yok yapılınca tutarın silineceği görünür not olarak yazılır ve kart tutarı null gönderir', async () => {
    const h = hizmet({ yansitma: 'ayri', odeyen: 'biz', hesapSahibi: 'biz', tutar: { kurus: 150000, paraBirimi: 'TRY' }, eksikler: ['yansitma'] });
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri({ hizmetler: [h] })]), 'musteri.eksikKartAc': () => ({ oneriId: 5 }) });
    await eksiklerAc(kopru);
    const satir = (await screen.findByText(/Alan adı yenileme · ornek\.com/)).closest('fieldset') as HTMLElement;
    expect(within(satir).queryByText(/Tutar silinecek/)).toBeNull();
    fireEvent.change(within(satir).getByLabelText('Yansıtma'), { target: { value: 'yok' } });
    expect(within(satir).getByText(/Tutar silinecek/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Bu müşteri için onay kartı aç' }));
    await waitFor(() => expect(kartCagrilari(kopru)).toHaveLength(1));
    expect(kartCagrilari(kopru)[0]?.params).toMatchObject({ guncellemeler: [{ hizmetId: H1, set: { yansitma: 'yok', tutarKurus: null } }] });
  });

  it('tanımlayıcı girdisi: etiketten dolar, küçük harfe çevrilir, geçersizse hata gösterir', async () => {
    const h = hizmet({ tanimlayici: null, etiket: 'Yeni.com', eksikler: ['tanimlayici'], yansitma: 'yok', odeyen: 'biz', hesapSahibi: 'biz' });
    const kopru = sahteKopru({ 'musteri.liste': liste, 'musteri.eksikler': () => sonuc([musteri({ hizmetler: [h] })]) });
    await eksiklerAc(kopru);
    const girdi = (await screen.findByLabelText('Alan adı (tanımlayıcı)')) as HTMLInputElement;
    expect(girdi.value).toBe('yeni.com');
    fireEvent.change(girdi, { target: { value: 'ÖRNEK' } });
    expect(girdi.value).toBe('örnek');
    expect(within(girdi.closest('fieldset') as HTMLElement).getByText(/geçerli alan adı olmalı/)).toBeTruthy();
    fireEvent.change(girdi, { target: { value: 'Ornek.COM' } });
    expect(girdi.value).toBe('ornek.com');
    fireEvent.click(screen.getByRole('button', { name: 'Bu müşteri için onay kartı aç' }));
    await waitFor(() => expect(kartCagrilari(kopru)).toHaveLength(1));
    expect(kartCagrilari(kopru)[0]?.params).toMatchObject({ guncellemeler: [{ hizmetId: H1, set: { tanimlayici: 'ornek.com' } }] });
  });
});
