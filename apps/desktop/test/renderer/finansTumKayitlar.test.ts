// @vitest-environment jsdom
// Finans "Tüm kayıtlar" (30 gün sınırı yok): saf mantık + ekran davranışı.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FinansGorunumuSemasi, MusteriFinansDokumuSonucuSemasi, MUSTERI_FINANSI_KURUMU, type MusteriFinansDokumuSonucu } from '@ofis/contracts';
import { OfisBaglamiNesnesi } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi } from '../../src/renderer/ortak/kurumlar.js';
import { Finans } from '../../src/renderer/sekmeler/Finans.js';
import { ayGruplari, dokumSuz, paraToplamlari } from '../../src/renderer/sekmeler/finans/dokumMantik.js';
import { ofisIle, olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const para = () => ({ TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 });
const dilim = (d: string) => ({ dilim: d, taksitAdedi: 0, hizmetAdedi: 0, tahsilat: para(), yenileme: para() });
const bosFinans = () => FinansGorunumuSemasi.parse({
  kurum: MUSTERI_FINANSI_KURUMU, durum: 'guncel', elleYenileGerekli: false, eskiVeriEtiketi: null, isGunu: '2026-11-22',
  sonBasariliYenilemeMs: Date.UTC(2026, 10, 22, 9, 0), sunucuZamani: null, taksitler: [], hizmetler: [], uyarilar: [], hatalar: [],
  dilimler: Object.fromEntries(['gecikmis', 'bugun', 'gun_1_7', 'gun_8_30', 'ileri', 'tarih_eksik'].map((d) => [d, dilim(d)])),
  tahsilatToplami: para(), yenilemeToplami: para(),
});

const uid = (n: string) => `00000000-0000-4000-8000-${[...n].map((c) => c.charCodeAt(0).toString(16)).join('').padStart(12, '0').slice(-12)}`;
const odeme = (id: string, vade: string, ek: Record<string, unknown> = {}) => ({
  id: uid(id), hizmetId: null, aciklama: `Ödeme ${id}`, durum: 'bekliyor', vade, kalanGun: 200, gecikmis: false, odemeTarihi: null,
  tutar: { kurus: 100_000, paraBirimi: 'TRY' }, kaynaktaSilindi: false, musteriId: uid('m1'), musteriAd: 'Şükrü Ltd', musteriArsivli: false, ...ek,
});
const hizmet = (id: string) => ({
  id: uid(id), tur: 'alan_adi', etiket: `Alan ${id}`, saglayici: null, donemBaslangic: '2026-01-01', donemBitis: '2027-01-01', kalanGun: 36, donemYil: 1,
  tutar: { kurus: 50_000, paraBirimi: 'TRY' }, hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'yok', aktif: true, kaynaktaSilindi: false,
  musteriId: uid('m1'), musteriAd: 'Şükrü Ltd', musteriArsivli: false,
});
const dokum = (ek: Record<string, unknown> = {}): MusteriFinansDokumuSonucu => MusteriFinansDokumuSonucuSemasi.parse({
  gizli: false, durum: 'guncel', kesitAt: 1, cekildiAt: 1, nesil: 3, sonHata: null,
  alacaklar: [odeme('g1', '2026-11-01', { gecikmis: true, kalanGun: -21 }), odeme('u1', '2027-06-10')], alacakToplamAdedi: 2, gecikmisAdedi: 1,
  acikToplam: para(), gecikmisToplam: para(), yenilemeler: [hizmet('h1')], yenilemeToplamAdedi: 1,
  tahsilatlar: [odeme('t1', '2026-10-01', {
    durum: 'odendi', odemeTarihi: '2026-10-02', kalanGun: -50, tutar: { kurus: 10_000, paraBirimi: 'USD' },
    tahsilat: { tutarKurus: 506_300, paraBirimi: 'TRY', kurE4: 506_286, kurGunu: '2026-11-24', kaynak: 'tcmb' },
  })], tahsilatToplamAdedi: 1, ...ek,
});
const yaz = (deger: string) => fireEvent.change(screen.getByRole('searchbox', { name: 'Finansta ara' }), { target: { value: deger } });
const ac = (d: unknown, secenek: { kayitModu?: boolean; finans?: () => unknown } = {}) => {
  const kopru = sahteKopru({ 'finans.yenile': secenek.finans ?? (() => bosFinans()), 'musteri.finansDokumu': () => d });
  const r = ofisIle(createElement(Finans, { aktif: true }), { kopru, kurum: MUSTERI_FINANSI_KURUMU, ...secenek });
  return { kopru, ...r };
};
const dokumCagrisi = (k: { cagrilar: { method: string }[] }) => k.cagrilar.filter((c) => c.method === 'musteri.finansDokumu').length;

describe('dokumMantik', () => {
  const d = dokum();
  it('ayGruplari gecikmişi başa alır ve ay başlığı Türkçedir', () => {
    const g = ayGruplari([...d.alacaklar, odeme('u2', '2026-12-05') as never].map((o) => MusteriFinansDokumuSonucuSemasi.shape.alacaklar.element.parse(o)));
    expect(g.map((x) => x.baslik)).toEqual(['Vadesi geçmiş', 'Aralık 2026', 'Haziran 2027']);
  });
  it('paraToplamlari TRY ve USD birimlerini ayrı tutar', () => {
    const s = paraToplamlari([...d.alacaklar, ...d.tahsilatlar]);
    expect(s.kalemler).toEqual([{ paraBirimi: 'TRY', kurus: 200_000, adet: 2 }, { paraBirimi: 'USD', kurus: 10_000, adet: 1 }]);
  });
  it('dokumSuz aksan katlar', () => {
    const s = dokumSuz(d, 'sukru');
    expect(s.alacaklar).toHaveLength(2);
    expect(dokumSuz(d, 'yokyok').yenilemeler).toHaveLength(0);
  });
  it('dokumSuz ekranda görünen tarihi arar: tahsilatta ödeme günü, yenilemede bitiş', () => {
    expect(dokumSuz(d, '2026-10-02').tahsilatlar).toHaveLength(1);
    expect(dokumSuz(d, '2026-10-01').tahsilatlar).toHaveLength(0);
    expect(dokumSuz(d, '2027-01-01').yenilemeler).toHaveLength(1);
  });
});

describe('Finans Tüm kayıtlar', () => {
  it('30 günlük görünüm boşken bile üç bölüm ve uzak vadeli satır görünür; tahsilat TL karşılığı yazılır', async () => {
    ac(dokum());
    await screen.findAllByRole('table', { name: /^Açık alacaklar · / });
    expect(screen.getByText('Ödeme u1')).toBeTruthy();
    expect(screen.getByText('Vadesi geçmiş', { selector: 'h4' })).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Yenileme takvimi' })).toBeTruthy();
    const t = screen.getByRole('table', { name: 'Tahsilat geçmişi' });
    expect(within(t).getByText(/5\.063 TL alındı/)).toBeTruthy();
  });

  it('arama yeni listeleri süzer ve sayaç onları sayar', async () => {
    ac(dokum());
    await screen.findAllByRole('table', { name: /^Açık alacaklar · / });
    yaz('Alan h1');
    expect(screen.queryAllByRole('table', { name: /^Açık alacaklar · / })).toHaveLength(0);
    expect(screen.getByRole('table', { name: 'Yenileme takvimi' })).toBeTruthy();
    yaz('yokyok');
    expect(screen.getByText('Eşleşen yok', { selector: 'p' })).toBeTruthy();
  });

  it('kayıt modunda musteri.finansDokumu çağrılmaz ve bölüm yoktur', async () => {
    const { kopru } = ac(dokum(), { kayitModu: true });
    await new Promise((r) => setTimeout(r, 30));
    expect(dokumCagrisi(kopru)).toBe(0);
    expect(screen.queryByRole('region', { name: 'Tüm kayıtlar' })).toBeNull();
    expect(screen.queryByText('Açık alacaklar')).toBeNull();
  });

  it('nesil 0 yanıtında eşitlenmedi boş durumu görünür', async () => {
    ac(dokum({ durum: 'erisim_yok', nesil: 0, alacaklar: [], tahsilatlar: [], yenilemeler: [], alacakToplamAdedi: 0, gecikmisAdedi: 0, yenilemeToplamAdedi: 0, tahsilatToplamAdedi: 0 }));
    expect(await screen.findByText(/henüz eşitlenmedi/)).toBeTruthy();
  });

  it('etiketsiz hizmette tür adı bir kez yazılır', async () => {
    const h = { ...hizmet('h2'), tur: 'bakim', etiket: null };
    ac(dokum({ yenilemeler: [h], yenilemeToplamAdedi: 1 }));
    const t = await screen.findByRole('table', { name: 'Yenileme takvimi' });
    expect(within(t).getAllByText('Bakım yenileme')).toHaveLength(1);
  });

  it('ödeme tarihi yoksa tarih bilinmiyor yazılır; döviz tutarı yoksa alınan TL görünür', async () => {
    ac(dokum({ tahsilatlar: [odeme('t2', '2026-10-01', {
      durum: 'odendi', kalanGun: -50, tutar: null,
      tahsilat: { tutarKurus: 500_000, paraBirimi: 'TRY', kurE4: 500_000, kurGunu: '2026-11-24', kaynak: 'tcmb' },
    })] }));
    const t = await screen.findByRole('table', { name: 'Tahsilat geçmişi' });
    expect(within(t).getByText('Tarih bilinmiyor')).toBeTruthy();
    expect(within(t).getByText(/5\.000 TL alındı/)).toBeTruthy();
  });

  it('döküm RPC hatası bölümde şerit olarak görünür ve yeniden denenir', async () => {
    let n = 0;
    const kopru = sahteKopru({ 'finans.yenile': () => bosFinans(), 'musteri.finansDokumu': () => {
      n += 1;
      if (n === 1) throw new SahteHata('bilinmeyen_metot', 'Bilinmeyen metot');
      return dokum();
    } });
    ofisIle(createElement(Finans, { aktif: true }), { kopru, kurum: MUSTERI_FINANSI_KURUMU });
    const bolum = await screen.findByRole('region', { name: 'Tüm kayıtlar' });
    fireEvent.click(await within(bolum).findByRole('button', { name: /yeniden dene/i }));
    expect(await screen.findAllByRole('table', { name: /^Açık alacaklar · / })).toHaveLength(2);
  });

  it('30 günlük görünüm alınamasa da döküm çizilir', async () => {
    ac(dokum(), { finans: () => { throw new SahteHata('ag', 'Showcase erişilemedi'); } });
    expect(await screen.findAllByRole('table', { name: /^Açık alacaklar · / })).toHaveLength(2);
    expect(screen.getByRole('searchbox', { name: 'Finansta ara' })).toBeTruthy();
  });

  it('finance.updated olayı dökümü de yeniden yükler', async () => {
    const { kopru, olaylar } = ac(dokum());
    await screen.findAllByRole('table', { name: /^Açık alacaklar · / });
    const once = dokumCagrisi(kopru);
    act(() => olaylar.ekle(olay('finance.updated', {})));
    await waitFor(() => expect(dokumCagrisi(kopru)).toBeGreaterThan(once));
  });

  it('Yenile müşteri yansımasını da eşitler', async () => {
    const { kopru } = ac(dokum());
    await screen.findAllByRole('table', { name: /^Açık alacaklar · / });
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'musteri.esitle')).toBe(true));
  });

  it('veri ekrandayken kayıt modu açılırsa ad ve tutar DOM\'dan kalkar, olay yeniden okumaz', async () => {
    const kopru = sahteKopru({ 'finans.yenile': () => bosFinans(), 'musteri.finansDokumu': () => dokum() });
    const istemci = new RpcIstemcisi(kopru);
    const olaylar = new OlayDeposu();
    const baglam = (kayitModu: boolean) => ({
      istemci, olaylar, kayitModu, kurum: MUSTERI_FINANSI_KURUMU, kurumlar: kurumListesi(new Map()),
      secKurum: () => undefined, kurumBildir: () => undefined,
    });
    const cizim = (kayitModu: boolean) => createElement(OfisBaglamiNesnesi.Provider, { value: baglam(kayitModu) }, createElement(Finans, { aktif: true }));
    const { rerender } = render(cizim(false));
    await screen.findAllByText('Şükrü Ltd');
    rerender(cizim(true));
    expect(screen.queryByText('Şükrü Ltd')).toBeNull();
    expect(screen.queryByText(/5\.063 TL/)).toBeNull();
    const once = dokumCagrisi(kopru);
    act(() => olaylar.ekle(olay('musteri.guncellendi', { basarili: true, degisti: true, nesil: 2 })));
    await new Promise((r) => setTimeout(r, 30));
    expect(dokumCagrisi(kopru)).toBe(once);
    expect(screen.queryByText('Şükrü Ltd')).toBeNull();
  });

  it('musteri.guncellendi olayı dökümü yeniden yükler', async () => {
    const { kopru, olaylar } = ac(dokum());
    await screen.findAllByRole('table', { name: /^Açık alacaklar · / });
    const once = dokumCagrisi(kopru);
    act(() => olaylar.ekle(olay('musteri.guncellendi', { basarili: true, degisti: true, nesil: 2 })));
    await waitFor(() => expect(dokumCagrisi(kopru)).toBeGreaterThan(once));
  });
});
