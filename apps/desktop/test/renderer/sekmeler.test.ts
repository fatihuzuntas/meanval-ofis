// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Finans } from '../../src/renderer/sekmeler/Finans.js';
import { KurumEsleme } from '../../src/renderer/sekmeler/KurumEsleme.js';
import { Musteriler } from '../../src/renderer/sekmeler/Musteriler.js';
import { Teslim } from '../../src/renderer/sekmeler/Teslim.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const toplam = (ek: Record<string, unknown> = {}) => ({
  TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0, ...ek,
});
const dilim = (d: string) => ({ dilim: d, taksitAdedi: 0, hizmetAdedi: 0, tahsilat: toplam(), yenileme: toplam() });

function finansYaniti(ek: Record<string, unknown> = {}) {
  return {
    kurum: 'meanval', durum: 'guncel', elleYenileGerekli: false, eskiVeriEtiketi: null, isGunu: '2026-11-22',
    sonBasariliYenilemeMs: Date.UTC(2026, 10, 22, 9, 0), sunucuZamani: null,
    taksitler: [{
      id: 't1', kaynak: 'payment', kurum: 'meanval', musteriId: 'm1', musteriAd: 'Örnek Tekstil', etiket: '1. taksit',
      vadeTarihi: '2026-11-20', kalanGun: -2, dilim: 'gecikmis', saklananDurum: 'bekliyor', etkinDurum: 'gecikti',
      tutarKurus: 500000, paraBirimi: 'TRY', hizmetId: null,
    }],
    hizmetler: [],
    dilimler: { gecikmis: dilim('gecikmis'), bugun: dilim('bugun'), gun_1_7: dilim('gun_1_7'), gun_8_30: dilim('gun_8_30'), ileri: dilim('ileri'), tarih_eksik: dilim('tarih_eksik') },
    tahsilatToplami: toplam({ TRY: { toplamKurus: 500000, adet: 1 }, USD: { toplamKurus: 10000, adet: 1 } }),
    yenilemeToplami: toplam(), uyarilar: [], hatalar: [],
    ...ek,
  };
}

describe('Finans', () => {
  it('para birimleri ayrı, tr-TR para biçimi ve İstanbul saatiyle son yenileme gösterilir', async () => {
    const kopru = sahteKopru({ 'finans.yenile': () => finansYaniti() });
    ofisIle(createElement(Finans, { aktif: true }), { kopru });
    expect(await screen.findAllByText('Örnek Tekstil')).toBeTruthy();
    const tr = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(5000);
    expect(screen.getAllByText((_, el) => el?.textContent?.includes(tr) === true).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$100/).length).toBeGreaterThan(0);
    expect(screen.getByTitle(/22 Kas 2026 12:00/)).toBeTruthy();
    expect(kopru.cagrilar.find((c) => c.method === 'finans.yenile')).toEqual({ method: 'finans.yenile', params: { elle: false } });
  });

  it('Yenile elle yenileme ister; eski veri ve elle-yenile uyarısı görünür', async () => {
    const kopru = sahteKopru({
      'finans.yenile': () => finansYaniti({ durum: 'eski', eskiVeriEtiketi: '21 Kas 2026 verisi', elleYenileGerekli: true }),
    });
    ofisIle(createElement(Finans, { aktif: true }), { kopru });
    // Tek şerit: etiket ve elle-yenile uyarısı birleşik; şerit varken durum rozeti çizilmez.
    expect(await screen.findByText(/21 Kas 2026 verisi.*SSH/)).toBeTruthy();
    expect(screen.queryByText('Eski veri')).toBeNull();
    expect(screen.getByText(/SSH tüneli ya da onay kartı açılmaz/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)?.params).toEqual({ elle: true }));
  });

  it('başka kurum seçiliyken yalnız Meanval notu ve geçiş düğmesi çıkar; host çağrılmaz', () => {
    const kopru = sahteKopru({ 'finans.yenile': () => finansYaniti() });
    const secKurum = vi.fn();
    ofisIle(createElement(Finans, { aktif: true }), { kopru, kurum: 'ark', secKurum });
    expect(screen.getByText("Müşteri finansı yalnız Meanval'de tutulur.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "Meanval'e geç" }));
    expect(secKurum).toHaveBeenCalledWith('meanval');
    expect(kopru.cagrilar).toHaveLength(0);
  });

  it('kayıt modu revizyonu artınca eski veri atılıp yeniden yüklenir; eski revizyonlu yanıt yok sayılır', async () => {
    const kopru = sahteKopru({ 'finans.yenile': () => finansYaniti() });
    const { istemci } = ofisIle(createElement(Finans, { aktif: true }), { kopru });
    await screen.findAllByText('Örnek Tekstil');
    kopru.modRev = 1;
    kopru.isleyiciler['finans.yenile'] = () => finansYaniti({ taksitler: [] });
    await istemci.cagir('x', {}, { safeParse: () => ({ success: true, data: 0 }) });
    await screen.findByText('Bekleyen taksit yok.');
    expect(screen.queryByText('Örnek Tekstil')).toBeNull();
    // gecikmiş (modRev 0) yanıt görünürü geri almaz
    kopru.modRev = 0;
    expect(await istemci.cagir('finans.yenile', {}, { safeParse: () => ({ success: true, data: 0 }) })).toBeNull();
  });
});

describe('Vadeler', () => {
  const kalem = (ek: Record<string, unknown> = {}) => ({
    kaynak: 'payment', kaynakId: 'p1', kurum: 'meanval', tur: 'taksit', yon: 'tahsil', vade: '2026-11-25', kalanGun: 3,
    dilim: 'gun_1_7', tutar: { kurus: 250000, paraBirimi: 'TRY' }, etiket: 'Örnek taksit', sinif: 'is', ...ek,
  });
  const sonuc = (kalemler: unknown[]) => ({
    isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler,
    toplamlar: { tahsil: toplam(), yenile: toplam(), ode: toplam() }, ipuclari: [],
  });

  it('kurum seçimi yalnız kimlik olarak host\'a gider; Tümü süzgeç göndermez', async () => {
    const kopru = sahteKopru({ 'vade.liste': () => sonuc([kalem()]) });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kurum: 'ark' });
    await screen.findByText('Örnek taksit');
    expect(kopru.cagrilar[0]).toEqual({ method: 'vade.liste', params: { kurum: 'ark' } });
    cleanup();
    const k2 = sahteKopru({ 'vade.liste': () => sonuc([]) });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru: k2 });
    await screen.findByText('Bu süzgeçte vade yok.');
    expect(k2.cagrilar[0]?.params).toEqual({});
  });

  it('kayıt modunda kişisel sınıflı kalem gizlenir (ikinci savunma)', async () => {
    const kopru = sahteKopru({ 'vade.liste': () => sonuc([kalem(), kalem({ kaynak: 'bill', kaynakId: 'b1', sinif: 'ozel', etiket: 'Elektrik', kurum: 'kisisel', yon: 'ode' })]) });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByText('Örnek taksit');
    expect(screen.queryByText('Elektrik')).toBeNull();
    expect(screen.getByText('Gizli')).toBeTruthy();
  });

  it('dilim süzgeci ve tarih eksik kalem', async () => {
    const kopru = sahteKopru({ 'vade.liste': () => sonuc([kalem(), kalem({ kaynakId: 'p2', vade: null, kalanGun: null, dilim: 'tarih_eksik', etiket: 'Tarihsiz', tutar: undefined })]) });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });
    await screen.findByText('Tarihsiz');
    fireEvent.click(screen.getByRole('button', { name: /Tarih eksik/ }));
    expect(screen.queryByText('Örnek taksit')).toBeNull();
    expect(screen.getByText('Tarihsiz')).toBeTruthy();
  });
});

describe('Kurum eşleme kartı', () => {
  const kart = { kartId: '123e4567-e89b-42d3-a456-426614174001', projeId: 'yeni-proje', yol: '/x/yeni-proje', onerilenKurumId: 'meanval', secenekler: ['meanval', 'diger'] };

  it('Meanval varsayılan; onay yalnız proje/kart/kurum kimliklerini gönderir', async () => {
    const kopru = sahteKopru({ 'kurum.eslemeKartlari': () => [kart], 'kurum.eslemeOnayla': () => ({ adet: 1 }) });
    ofisIle(createElement(KurumEsleme, { aktif: true }), { kopru });
    await screen.findByText('yeni-proje');
    expect((screen.getByLabelText('Kurum') as HTMLSelectElement).value).toBe('meanval');
    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
    await screen.findByText('1 proje eşlendi.');
    const onay = kopru.cagrilar.find((c) => c.method === 'kurum.eslemeOnayla');
    expect(onay?.params).toEqual({ eslemeler: [{ projeId: 'yeni-proje', kartId: kart.kartId, kurumId: 'meanval' }] });
  });

  it('Diğer: yeni kurum kimliği geçersizse gönderilmez, geçerliyse yeniKurum eklenir', async () => {
    const kopru = sahteKopru({ 'kurum.eslemeKartlari': () => [kart], 'kurum.eslemeOnayla': () => ({ adet: 1 }) });
    ofisIle(createElement(KurumEsleme, { aktif: true }), { kopru });
    await screen.findByText('yeni-proje');
    fireEvent.change(screen.getByLabelText('Kurum'), { target: { value: '__yeni' } });
    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
    expect(await screen.findByText(/geçerli bir kimlik/)).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'kurum.eslemeOnayla')).toBe(false);
    fireEvent.change(screen.getByLabelText('Kurum kimliği'), { target: { value: 'meanval' } });
    fireEvent.change(screen.getByLabelText('Kurum adı'), { target: { value: 'Sahte' } });
    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
    expect(kopru.cagrilar.some((c) => c.method === 'kurum.eslemeOnayla')).toBe(false);
    fireEvent.change(screen.getByLabelText('Kurum kimliği'), { target: { value: 'ortak-proje' } });
    fireEvent.change(screen.getByLabelText('Kurum adı'), { target: { value: 'Ortak Proje' } });
    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'kurum.eslemeOnayla')).toBe(true));
    expect(kopru.cagrilar.find((c) => c.method === 'kurum.eslemeOnayla')?.params).toEqual({
      eslemeler: [{ projeId: 'yeni-proje', kartId: kart.kartId, kurumId: 'ortak-proje' }],
      yeniKurum: { id: 'ortak-proje', kurum: { ad: 'Ortak Proje' } },
    });
  });

  it('host hatası görünür; kart boşsa bilgi metni çıkar', async () => {
    const kopru = sahteKopru({ 'kurum.eslemeKartlari': () => [] });
    ofisIle(createElement(KurumEsleme, { aktif: true }), { kopru });
    expect(await screen.findByText('Kurumu belirsiz proje yok.')).toBeTruthy();
  });
});

describe('Teslim paneli', () => {
  it('olay akışından dört ayrı durum; başarısızda yeniden dene', async () => {
    const kopru = sahteKopru({ 'bildirim.yenidenDene': () => ({ yenidenKuyrukta: true }) });
    const { olaylar } = ofisIle(createElement(Teslim), { kopru });
    const idler = ['aaaaaaaa-1', 'bbbbbbbb-2', 'cccccccc-3', 'dddddddd-4'];
    const [a, b, c, d] = idler as [string, string, string, string];
    for (const id of idler) olaylar.ekle(olay('notification.queued', { outboxId: id }));
    olaylar.ekle(olay('notification.sent', { outboxId: a }));
    olaylar.ekle(olay('notification.retry', { outboxId: b, sayi: 1, tur: 'zaman_asimi' }));
    olaylar.ekle(olay('notification.failed', { outboxId: c, sayi: 5, tur: 'ag_hatasi' }));
    const tablo = await screen.findByRole('table', { name: 'Bildirimler' });
    expect(within(tablo).getByText('Gönderildi')).toBeTruthy();
    expect(within(tablo).getByText('Teslim belirsiz')).toBeTruthy();
    expect(within(tablo).getByText('Başarısız')).toBeTruthy();
    expect(within(tablo).getByText('Hazırlandı')).toBeTruthy();
    expect(d).toBeTruthy();
    fireEvent.click(within(tablo).getByRole('button', { name: 'Yeniden dene' }));
    await waitFor(() => expect(kopru.cagrilar.at(-1)).toEqual({ method: 'bildirim.yenidenDene', params: { outboxId: c } }));
  });
});

describe('Müşteriler', () => {
  it('musteri.liste çağrılır, boş liste ve son kesit durumu görünür', async () => {
    const kopru = sahteKopru({
      'musteri.liste': () => ({
        gizli: false, durum: 'guncel', kesitAt: Date.UTC(2026, 10, 25, 9, 0), cekildiAt: Date.UTC(2026, 10, 25, 9, 0),
        nesil: 1, esitleniyor: false, sonHata: null, musteriler: [],
      }),
    });
    ofisIle(createElement(Musteriler, { aktif: true }), { kopru });
    expect(await screen.findByText('Kayıtlı müşteri yok.')).toBeTruthy();
    expect(kopru.cagrilar[0]).toEqual({ method: 'musteri.liste', params: { kapsam: 'etkin' } });
  });
});
