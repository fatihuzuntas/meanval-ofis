// @vitest-environment jsdom
// Müşteri detay testleri: sahiplik rozetleri, odeyen=musteri için "Müşteri öder", kaynakta silinen satırlar, Geri.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MusteriDetaySonucu, MusteriListeSonucu } from '@ofis/contracts';
import { paraMetni } from '../../src/renderer/ortak/bicim.js';
import { Musteriler } from '../../src/renderer/sekmeler/Musteriler.js';
import { MusteriDetay } from '../../src/renderer/sekmeler/musteriler/MusteriDetay.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const MID = '11111111-1111-4111-8111-111111111111';
const H1 = '33333333-3333-4333-8333-333333333333';
const H2 = '44444444-4444-4444-8444-444444444444';
const O1 = '55555555-5555-4555-8555-555555555555';
const T1 = '66666666-6666-4666-8666-666666666666';

const bosPara = () => ({ toplamKurus: 0, adet: 0 });

const musteriSatiri = {
  id: MID,
  ad: 'Örnek Müşteri',
  sirket: 'Örnek AŞ',
  crmDurumu: 'aktif',
  iliski: 'ortak_uzerinden' as const,
  arsivli: false,
  kaynaktaSilindi: false,
  hizmetAdedi: 2,
  sahiplikBelirsizAdedi: 0,
  sonrakiYenileme: { hizmetId: H2, tur: 'bakim' as const, bitisGun: '2027-01-15', kalanGun: 51, odeyen: 'biz' as const },
  acikAlacak: { TRY: { toplamKurus: 1500050, adet: 1 }, USD: bosPara(), EUR: bosPara(), eksikTutarAdedi: 0 },
  gecikmisOdemeAdedi: 0,
};

function detaySonucu(ek: Partial<MusteriDetaySonucu> = {}): MusteriDetaySonucu {
  return {
    gizli: false,
    kesitAt: Date.UTC(2026, 10, 25, 9, 0),
    cekildiAt: Date.UTC(2026, 10, 25, 9, 5),
    musteri: musteriSatiri,
    hizmetler: [
      {
        id: H1, tur: 'alan_adi', etiket: 'ornek.test', saglayici: 'IHS',
        donemBaslangic: '2026-03-01', donemBitis: '2027-03-01', kalanGun: 96, donemYil: 1,
        tutar: { kurus: 99900, paraBirimi: 'TRY' },
        hesapSahibi: 'musteri', odeyen: 'musteri', yansitma: 'yok', aktif: true, kaynaktaSilindi: false,
      },
      {
        id: H2, tur: 'bakim', etiket: 'Yıllık bakım', saglayici: null,
        donemBaslangic: null, donemBitis: '2027-01-15', kalanGun: 51, donemYil: 1,
        tutar: { kurus: 1500050, paraBirimi: 'TRY' },
        hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri', aktif: true, kaynaktaSilindi: true,
      },
    ],
    odemeler: [
      {
        id: O1, hizmetId: H2, aciklama: 'Bakım yenileme', durum: 'bekliyor',
        vade: '2027-01-15', kalanGun: 51, gecikmis: false, odemeTarihi: null,
        tutar: { kurus: 1500050, paraBirimi: 'TRY' }, kaynaktaSilindi: true,
      },
    ],
    odemeToplamAdedi: 1,
    teklifler: [
      {
        id: T1, baslik: 'Web sitesi', durum: 'kabul',
        toplam: { kurus: 6000000, paraBirimi: 'TRY' }, gecerlilik: '2026-12-31',
        olusturmaAt: Date.UTC(2026, 0, 10, 8, 0), kaynaktaSilindi: true,
      },
    ],
    ...ek,
  };
}

const listeSonucu = (): MusteriListeSonucu => ({
  gizli: false,
  durum: 'guncel',
  kesitAt: Date.UTC(2026, 10, 25, 9, 0),
  cekildiAt: Date.UTC(2026, 10, 25, 9, 5),
  nesil: 1,
  esitleniyor: false,
  sonHata: null,
  musteriler: [musteriSatiri],
});

describe('Müşteri detayı', () => {
  it('listeden seçilince aynı sekmede açılır; sahiplik rozetleri, "Müşteri öder" ve silinmiş satırlar görünür; Geri listeye döner', async () => {
    const kopru = sahteKopru({
      'musteri.liste': () => listeSonucu(),
      'musteri.detay': () => detaySonucu(),
      'musteri.baglar': () => ({ gizli: false, baglar: [] }),
    });
    ofisIle(createElement(Musteriler, { aktif: true }), { kopru });

    fireEvent.click(await screen.findByRole('button', { name: 'Örnek Müşteri' }));
    const varlikTablosu = await screen.findByRole('table', { name: 'Varlıklar' });
    expect(kopru.cagrilar).toContainEqual({ method: 'musteri.detay', params: { musteriId: MID } });

    const vSatirlar = within(varlikTablosu).getAllByRole('row');
    // 1. satır: odeyen=musteri → tutar yerine "Müşteri öder", 999 TL gösterilmez
    expect(within(vSatirlar[1]!).getByText('Müşteri öder')).toBeTruthy();
    expect(within(vSatirlar[1]!).queryByText(paraMetni(99900, 'TRY'))).toBeNull();
    expect(within(vSatirlar[1]!).getAllByText('Müşteri')).toHaveLength(2); // hesap sahibi + ödeyen
    expect(within(vSatirlar[1]!).getByText('Yok')).toBeTruthy();

    // 2. satır: biz / biz / ayrı + kaynakta silindi → soluk + rozetli + tutar görünür
    expect(vSatirlar[2]!.className).toContain('musteri-silindi');
    expect(vSatirlar[2]!.getAttribute('data-silindi')).toBe('true');
    expect(within(vSatirlar[2]!).getByText('Kaynakta silindi')).toBeTruthy();
    expect(within(vSatirlar[2]!).getByText(paraMetni(1500050, 'TRY'))).toBeTruthy();
    expect(within(vSatirlar[2]!).getAllByText('Biz')).toHaveLength(2);
    expect(within(vSatirlar[2]!).getByText('Ayrı')).toBeTruthy();

    // Ödeme ve teklif tablolarında silinmiş satırlar
    const odemeTablosu = screen.getByRole('table', { name: 'Ödemeler' });
    const oSatir = within(odemeTablosu).getAllByRole('row')[1]!;
    expect(oSatir.className).toContain('musteri-silindi');
    expect(within(oSatir).getByText('Kaynakta silindi')).toBeTruthy();
    expect(within(oSatir).getByText('Bekliyor')).toBeTruthy();

    const teklifTablosu = screen.getByRole('table', { name: 'Teklifler' });
    const tSatir = within(teklifTablosu).getAllByRole('row')[1]!;
    expect(tSatir.className).toContain('musteri-silindi');
    expect(within(tSatir).getByText('Kaynakta silindi')).toBeTruthy();
    expect(within(tSatir).getByText('Kabul')).toBeTruthy();

    expect(await screen.findByRole('heading', { name: 'Teknik bağlar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ekle' })).toBeTruthy();

    // Geri düğmesi listeye döner
    fireEvent.click(screen.getByRole('button', { name: 'Geri' }));
    expect(await screen.findByRole('table', { name: 'Müşteriler' })).toBeTruthy();
  });

  it('musteri_yok hatasını Türkçe gösterir; kayıt modunda detay gizlidir', async () => {
    const kopru = sahteKopru({
      'musteri.detay': () => { throw new SahteHata('musteri_yok', 'yok'); },
    });
    ofisIle(createElement(MusteriDetay, { musteriId: MID, onGeri: () => undefined }), { kopru });
    expect(await screen.findByText('Müşteri yansımada bulunamadı.')).toBeTruthy();

    cleanup();
    const kopru2 = sahteKopru({ 'musteri.detay': () => detaySonucu({ gizli: true, musteri: null, hizmetler: [], odemeler: [], teklifler: [] }) });
    ofisIle(createElement(MusteriDetay, { musteriId: MID, onGeri: () => undefined }), { kopru: kopru2 });
    expect(await screen.findByText('Kayıt modunda gizli')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('12 aylık görünüm', () => {
  const ALACAK = '77777777-7777-4777-8777-777777777777';
  const kopruKur = (serit: () => unknown) => sahteKopru({
    'musteri.detay': () => detaySonucu(),
    'musteri.baglar': () => ({ gizli: false, baglar: [] }),
    'bakim.serit': serit,
    'bakim.durum': () => ({ gizli: false, sonTaramaGunu: null, kacanGun: 0, enAcilOneriId: null, musteriler: [{ musteriId: MID, rozet: 'ertelendi' }], hizmetler: [] }),
  });
  it('Özet ile Varlıklar arasında dört satırlı tablo ve bekçi rozeti gösterir', async () => {
    const kopru = kopruKur(() => ({
      gizli: false, baslangicAy: '2026-11', aylar: 12,
      bakim: { hizmetId: H2, kokGun: '2025-01-05', donemler: [{ k: 2, baslangic: '2026-01-05', bitis: '2027-01-05', durum: 'acik' }] },
      alacaklar: [{ odemeId: ALACAK, hizmetId: H2, tutarKurus: 1500050, paraBirimi: 'TRY', vade: '2026-12-01', durum: 'bekliyor', donemBitis: '2027-01-05', bolunenId: null }],
      bitisler: [], odemeler: [], adimlar: [{ hizmetId: H2, kalemTuru: 'bakim', adim: 'taslak', donemBitis: '2027-01-05' }],
    }));
    ofisIle(createElement(MusteriDetay, { musteriId: MID, aktif: true, onGeri: () => undefined }), { kopru });
    const tablo = await screen.findByRole('table', { name: '12 aylık görünüm' });
    for (const ad of ['Bakım dönemi', 'Alacaklar', 'Sicil bitişleri', 'Ödemeler']) expect(within(tablo).getByRole('rowheader', { name: ad })).toBeTruthy();
    expect(within(tablo).getByText(`${paraMetni(1500050, 'TRY')} · bekliyor`)).toBeTruthy();
    expect(await screen.findByText('Hatırlatma kuruldu')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'bakim.serit', params: { musteriId: MID } });
  });
  it('kayıt modunda görünümü istemez; bakim.serit hatasında şerit hata gösterir', async () => {
    const kayit = kopruKur(() => ({}));
    ofisIle(createElement(MusteriDetay, { musteriId: MID, aktif: true, onGeri: () => undefined }), { kopru: kayit, kayitModu: true });
    expect(kayit.cagrilar.some((c) => c.method === 'bakim.serit')).toBe(false);
    cleanup();
    const hatali = kopruKur(() => { throw new SahteHata('yansima_eski', 'Yansıma eski'); });
    ofisIle(createElement(MusteriDetay, { musteriId: MID, aktif: true, onGeri: () => undefined }), { kopru: hatali });
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  });
});
