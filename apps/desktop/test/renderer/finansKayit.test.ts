// @vitest-environment jsdom
// Fable F5 + kapı raporu (Finans.tsx:112): kayıt modunda Finans sekmesi kurum adını DOM'a koymaz;
// kurum karşılaştırması sabit kimlikle değil sözleşmedeki finans kurumuyla, kayıt modunda seçimden bağımsız.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FinansGorunumuSemasi, MUSTERI_FINANSI_KURUMU } from '@ofis/contracts';
import { Finans } from '../../src/renderer/sekmeler/Finans.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const para = () => ({
  TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0,
});
const dilim = (d: string) => ({ dilim: d, taksitAdedi: 0, hizmetAdedi: 0, tahsilat: para(), yenileme: para() });

// Host'un kayıt modu görünümü (finansKayitGorunumu çıktısının biçimi).
const kayitGorunumu = () => FinansGorunumuSemasi.parse({
  kurum: MUSTERI_FINANSI_KURUMU, durum: 'guncel', elleYenileGerekli: false, eskiVeriEtiketi: null,
  isGunu: '2026-11-22', sonBasariliYenilemeMs: Date.UTC(2026, 10, 22, 9, 0), sunucuZamani: null,
  taksitler: [{
    id: 'o1', kaynak: 'payment', kurum: MUSTERI_FINANSI_KURUMU, musteriId: 'o2', musteriAd: 'Müşteri 1', etiket: 'Taksit #1',
    vadeTarihi: '2026-11-25', kalanGun: 3, dilim: 'gun_1_7', saklananDurum: 'bekliyor', etkinDurum: 'bekliyor',
    tutarKurus: null, paraBirimi: 'TRY', hizmetId: null,
  }],
  hizmetler: [{
    id: 'o3', kaynak: 'customer_service', kurum: MUSTERI_FINANSI_KURUMU, musteriId: 'o2', musteriAd: 'Müşteri 1',
    hizmetTuru: 'alan_adi', etiket: 'Alan adı yenileme', saglayici: null, vadeTarihi: '2026-12-01', kalanGun: 9,
    dilim: 'gun_8_30', tarihEksik: false, vadeDurumEtiketi: null, tutarKurus: null, paraBirimi: 'TRY', alanAdi: null,
    domainSahibi: null, domainBitisTarihi: null, domainUyusmazligi: null, eslestirmeGerekli: false, bagliTaksitIdleri: [],
  }],
  dilimler: Object.fromEntries(['gecikmis', 'bugun', 'gun_1_7', 'gun_8_30', 'ileri', 'tarih_eksik'].map((d) => [d, dilim(d)])),
  tahsilatToplami: para(), yenilemeToplami: para(), uyarilar: [], hatalar: [],
});

describe('Finans kayıt modu (F5, Finans.tsx:112)', () => {
  it('kayıt modunda başka kurum seçili kalsa da kurum adı DOM\'a girmez; anonim finans görünür', async () => {
    const kopru = sahteKopru({ 'finans.yenile': () => kayitGorunumu() });
    const { container } = ofisIle(createElement(Finans, { aktif: true }), { kopru, kurum: 'ark', kayitModu: true });
    await screen.findByText('Alan adı yenileme');
    expect(screen.getByText('Taksit #1')).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/meanval/i);
    expect(container.textContent).not.toMatch(/alan_adi|taksit\b/);
  });

  it('kayıt modu kapalıyken başka kurumda yönlendirme kartı finans kurumuna geçirir', async () => {
    const secKurum = vi.fn<(id: string) => void>();
    const kopru = sahteKopru({ 'finans.yenile': () => kayitGorunumu() });
    ofisIle(createElement(Finans, { aktif: true }), { kopru, kurum: 'ark', kayitModu: false, secKurum });
    fireEvent.click(await screen.findByRole('button', { name: "Meanval'e geç" }));
    expect(secKurum).toHaveBeenCalledWith(MUSTERI_FINANSI_KURUMU);
    await new Promise((r) => setTimeout(r, 20));
    expect(kopru.cagrilar).toHaveLength(0);
  });

  it('finans kurumu seçiliyken (kayıt modu kapalı) veri yüklenir', async () => {
    const kopru = sahteKopru({ 'finans.yenile': () => kayitGorunumu() });
    ofisIle(createElement(Finans, { aktif: true }), { kopru, kurum: MUSTERI_FINANSI_KURUMU, kayitModu: false });
    await screen.findByText('Alan adı yenileme');
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'finans.yenile')).toBe(true));
  });
});

describe('Vadeler kalem etiketi (canlı tur 11c)', () => {
  it('etiketsiz kalemde ham tür değil Türkçe etiket görünür', async () => {
    const kopru = sahteKopru({
      'vade.liste': () => ({
        isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null,
        kalemler: [
          { kaynak: 'customer_service', kaynakId: 'o1', kurum: 'Kurum 1', tur: 'alan_adi', yon: 'yenile', vade: '2026-12-01', kalanGun: 9, dilim: 'gun_8_30', sinif: 'is' },
          { kaynak: 'payment', kaynakId: 'o2', kurum: 'Kurum 1', tur: 'taksit', yon: 'tahsil', vade: '2026-11-25', kalanGun: 3, dilim: 'gun_1_7', sinif: 'is' },
        ],
        toplamlar: { tahsil: para(), yenile: para(), ode: para() }, ipuclari: [],
      }),
    });
    const { container } = ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByText('Alan adı yenileme');
    expect(screen.getByText('Taksit')).toBeTruthy();
    expect(container.textContent).not.toMatch(/alan_adi|taksit\b/);
  });
});

// Tur 3 bulguları: host'un gerçek "veri yok" bileşimi ve Vadeler'de kaynağı yenile geri bildirimi.
const veriYokGorunumu = () => FinansGorunumuSemasi.parse({
  ...kayitGorunumu(), durum: 'erisim_yok', elleYenileGerekli: true, sonBasariliYenilemeMs: null,
  eskiVeriEtiketi: 'finans verisi henüz alınmadı (elle yenile gerekli)', taksitler: [], hizmetler: [],
});

describe('Finans veri yokken (Tur 3)', () => {
  it('tek durum şeridi çıkar; arama ve Taksitler/Hizmetler bölümleri gizli', async () => {
    const kopru = sahteKopru({ 'finans.yenile': () => veriYokGorunumu() });
    ofisIle(createElement(Finans, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByText(/henüz alınmadı/);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Taksitler' })).toBeNull();
    expect(screen.queryByLabelText('Hizmet yenilemeleri')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});

describe('Vadeler kaynağı yenile (Tur 3)', () => {
  const vadeListe = () => ({
    isGunu: '2026-11-22', durum: 'eski', eskiVeriEtiketi: 'Veri eski',
    kalemler: [], toplamlar: { tahsil: para(), yenile: para(), ode: para() }, ipuclari: [],
  });
  const hataliGorunum = () => FinansGorunumuSemasi.parse({
    ...kayitGorunumu(), durum: 'eski', hatalar: [{ zamanMs: 1, kod: 'ag_hatasi', mesaj: 'SSH tüneli kapalı' }],
  });

  it('ok yanıtı ama durum eski kalırsa hata mesajı gösterilir', async () => {
    const kopru = sahteKopru({ 'vade.liste': vadeListe, 'finans.yenile': () => hataliGorunum() });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kayitModu: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Kaynağı yenile' }));
    await screen.findByText(/SSH tüneli kapalı/);
  });

  it('güncel yanıtta bilgi gösterilir', async () => {
    const kopru = sahteKopru({ 'vade.liste': vadeListe, 'finans.yenile': () => kayitGorunumu() });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kayitModu: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Kaynağı yenile' }));
    await screen.findByText('Kaynak yenilendi.');
  });
});
