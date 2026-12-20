// @vitest-environment jsdom
// Dalga 5b renderer: toplu "fatura gerekmez" kartı (gövde, gerekçe, girdi), fatura varsayılanı ve alacak işareti,
// bakım kartında backend sorusu, bakım satırında para birimi, birim değişiminde iki taraflı biçim, ödeyecek etiketi.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { FaturaTopluMuafVerisi, OneriKarti, OneriOnizleme } from '@ofis/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { paraMetni } from '../../src/renderer/ortak/bicim.js';
import { FaturaKuyrugu } from '../../src/renderer/sekmeler/finans/FaturaKuyrugu.js';
import { YerelBilgi } from '../../src/renderer/sekmeler/musteriler/YerelBilgi.js';
import { BackendSorusu } from '../../src/renderer/sekmeler/onay/BackendSorusu.js';
import { FaturaFormu } from '../../src/renderer/sekmeler/onay/FaturaFormu.js';
import { FaturaTaslakMetni } from '../../src/renderer/sekmeler/onay/FaturaTaslakMetni.js';
import { BOS_FORM, girdiOlustur, kartEylemleri } from '../../src/renderer/sekmeler/onay/onayMantik.js';
import { onizlemeSatirlari } from '../../src/renderer/sekmeler/onay/onizlemeGosterim.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);

const M = '11111111-1111-4111-8111-111111111111';
const H = '22222222-2222-4222-8222-222222222222';
const O = '55555555-5555-4555-8555-555555555555';
const bos = { toplamKurus: 0, adet: 0 };
const toplu: FaturaTopluMuafVerisi = {
  tur: 'fatura_toplu_muaf', eylem: 'showcase_fatura_toplu_gerekmez', eylemler: ['showcase_fatura_toplu_gerekmez'], adet: 3,
  odemeIdleri: [O], toplam: { TRY: { toplamKurus: 1_500_000, adet: 3 }, USD: bos, EUR: bos, eksikTutarAdedi: 0 },
  ilkOdemeTarihi: '2025-01-10', sonOdemeTarihi: '2026-10-01', kalanAdet: 4,
};

it('toplu kart: adet, toplam, kalan; önerilen gerekçeyle tek girdi', () => {
  render(createElement(FaturaTaslakMetni, { veri: toplu }));
  expect(screen.getByText('Geçmiş 3 ödemeyi "fatura gerekmez" işaretle')).toBeTruthy();
  expect(screen.getByText(`Toplam: ${paraMetni(1_500_000, 'TRY')}`)).toBeTruthy();
  expect(screen.getByText('Sonraki karta kalan: 4')).toBeTruthy();
  cleanup();
  const gonder = vi.fn();
  render(createElement(FaturaFormu, { veri: toplu, mesgul: false, gonder }));
  fireEvent.click(screen.getByRole('button', { name: 'Hepsini "fatura gerekmez" işaretle' }));
  expect(gonder).toHaveBeenCalledWith({ eylem: 'showcase_fatura_toplu_gerekmez', gerekce: 'Geçmiş ödeme; fatura kesilmedi.' });
  const kart = { veri: toplu } as unknown as OneriKarti;
  expect(kartEylemleri(kart)).toEqual([]);
});

it('fatura kuyruğu: varsayılan seçici ve "Fatura gerekli" işareti yerel RPC\'ye gider', async () => {
  const satir = {
    odemeId: O, musteriId: M, musteriAdi: 'Ornek', hizmetId: null, aciklama: 'Eski iş', odemeDurumu: 'odendi',
    tutar: { kurus: 500_000, paraBirimi: 'TRY' }, vade: '2025-01-05', odemeTarihi: '2025-01-10', sinif: 'fatura_gerekmez', neden: null,
    muafGerekce: null, kartAcilabilir: true, fatura: null, varsayilanMuaf: true, gerekli: false,
  };
  const kopru = sahteKopru({
    'fatura.kuyruk': () => ({ gizli: false, hazir: true, kesitAt: null, cekildiAt: null, ozet: [], satirlar: [satir], varsayilan: 'gerekmez' }),
    'fatura.ayarKaydet': () => ({ gizli: false, varsayilan: 'gerekli' }),
    'fatura.gerekli': () => ({ odemeId: O, gerekli: true }),
  });
  ofisIle(createElement(FaturaKuyrugu, { aktif: true, onayAc: () => undefined }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'Fatura gerekli' }));
  await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'fatura.gerekli')?.params).toEqual({ odemeId: O, gerekli: true }));
  expect(screen.getByText('Varsayılan')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Fatura varsayılanı'), { target: { value: 'gerekli' } });
  await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'fatura.ayarKaydet')?.params).toEqual({ varsayilan: 'gerekli' }));
});

it('bakım kartı: backend bilinmiyorsa 100 $ / 200 $ seçenekleri yerel işarete gider; uyumsuz birim notu', async () => {
  const kopru = sahteKopru({ 'musteri.yerelKaydet': () => ({ gizli: false, backend: 'yok', backendKaynagi: 'elle', odeyecekler: [] }) });
  const tarife = { paraBirimi: 'USD', backendsizKurus: 10_000, backendliKurus: 20_000, backend: 'bilinmiyor' as const, backendKaynagi: 'yok' as const, uyumlu: false };
  ofisIle(createElement(BackendSorusu, { musteriId: M, tarife, satirPara: 'TRY' }), { kopru });
  expect(screen.getByRole('button', { name: `Var: ${paraMetni(20_000, 'USD')}` })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: `Yok: ${paraMetni(10_000, 'USD')}` }));
  await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'musteri.yerelKaydet')?.params).toEqual({ musteriId: M, backend: 'yok' }));
  expect(screen.getByRole('status').textContent).toContain('Satır TL, tarife USD');
});

it('bakım satırı birimle gider; düzeltmede birim değişimi yeni tutar ister; erteleme hatırlatma dilinde', () => {
  expect(girdiOlustur('showcase_bakim_satiri', { ...BOS_FORM, kok: '2026-01-05', tutar: '100', paraBirimi: 'USD' }, null))
    .toEqual({ ok: true, girdi: { eylem: 'showcase_bakim_satiri', kok: '2026-01-05', tutar: 10_000, dahilBitis: null, paraBirimi: 'USD' } });
  expect(girdiOlustur('showcase_bakim_duzelt', { ...BOS_FORM, paraBirimi: 'USD' }, null)).toEqual({ ok: false, hata: 'Para birimi değişince yeni tutarı da gir.' });
  expect(girdiOlustur('showcase_bakim_duzelt', { ...BOS_FORM, paraBirimi: 'USD', tutar: '200' }, null))
    .toEqual({ ok: true, girdi: { eylem: 'showcase_bakim_duzelt', tutar: 20_000, paraBirimi: 'USD' } });
  expect(girdiOlustur('showcase_erteleme', BOS_FORM, null)).toEqual({ ok: false, hata: 'Hatırlatma tarihi gerekli.' });
});

it('birim değişiminde eski tutar eski, yeni tutar yeni birimle gösterilir', () => {
  const o: OneriOnizleme = { onayId: null, hash: null, beklenenRevizyon: 3, degisiklik: { eylem: 'showcase_bakim_duzelt', hizmetId: H, alanlar: [
    { alan: 'amount_minor', onceki: '1500000', yeni: '10000' }, { alan: 'currency', onceki: 'TRY', yeni: 'USD' },
  ] } };
  expect(onizlemeSatirlari(o, 'TRY')[0]).toEqual({ etiket: 'Tutar', onceki: paraMetni(1_500_000, 'TRY'), yeni: paraMetni(10_000, 'USD') });
});

it('ödeyecek etiketi hizmet başına yerelde kaydedilir (üçüncü kişi hatırlatması)', async () => {
  const kopru = sahteKopru({
    'musteri.yerel': () => ({ gizli: false, backend: 'bilinmiyor', backendKaynagi: 'yok', odeyecekler: [] }),
    'musteri.yerelKaydet': () => ({ gizli: false, backend: 'bilinmiyor', backendKaynagi: 'yok', odeyecekler: [{ hizmetId: H, etiket: 'Ahmet Usta' }] }),
  });
  const hizmet = {
    id: H, tur: 'alan_adi', etiket: 'ornek.com', saglayici: null, donemBaslangic: null, donemBitis: '2026-12-18', kalanGun: 23, donemYil: 1,
    tutar: null, hesapSahibi: 'biz', odeyen: 'musteri', yansitma: 'yok', aktif: true, kaynaktaSilindi: false,
  } as const;
  ofisIle(createElement(YerelBilgi, { musteriId: M, hizmetler: [hizmet], aktif: true }), { kopru });
  fireEvent.change(await screen.findByLabelText(/Ödeyecek/), { target: { value: ' Ahmet Usta ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'musteri.yerelKaydet')?.params)
    .toEqual({ musteriId: M, hizmetId: H, odeyecek: 'Ahmet Usta' }));
});
