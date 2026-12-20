// @vitest-environment jsdom
// Müşteriler sekmesi tablo testleri: ilişki/durum rozetleri, kayıt modu gizli durumu, eski veri, erişim yok + son kesit.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MusteriListeSatiri, MusteriListeSonucu } from '@ofis/contracts';
import { paraMetni, zamanMetni } from '../../src/renderer/ortak/bicim.js';
import { Musteriler } from '../../src/renderer/sekmeler/Musteriler.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const ID3 = '33333333-3333-4333-8333-333333333333';

const bosPara = () => ({ toplamKurus: 0, adet: 0 });

function satir(ek: Partial<MusteriListeSatiri> = {}): MusteriListeSatiri {
  return {
    id: ID1,
    ad: 'Örnek Müşteri',
    sirket: 'Örnek AŞ',
    crmDurumu: 'aktif',
    iliski: 'dogrudan',
    arsivli: false,
    kaynaktaSilindi: false,
    hizmetAdedi: 2,
    sahiplikBelirsizAdedi: 0,
    sonrakiYenileme: { hizmetId: ID3, tur: 'alan_adi', bitisGun: '2027-03-01', kalanGun: 96, odeyen: 'biz' },
    acikAlacak: { TRY: { toplamKurus: 1500050, adet: 1 }, USD: { toplamKurus: 25000, adet: 1 }, EUR: bosPara(), eksikTutarAdedi: 0 },
    gecikmisOdemeAdedi: 0,
    ...ek,
  };
}

function liste(ek: Partial<MusteriListeSonucu> = {}): MusteriListeSonucu {
  return {
    gizli: false,
    durum: 'guncel',
    kesitAt: Date.UTC(2026, 10, 25, 9, 0),
    cekildiAt: Date.UTC(2026, 10, 25, 9, 5),
    nesil: 1,
    esitleniyor: false,
    sonHata: null,
    musteriler: [satir()],
    ...ek,
  };
}

describe('Müşteriler tablosu', () => {
  it('ilişki rozetleri (null → Belirlenmedi), para birimi bazlı alacak, gecikmiş ve belirsiz sahiplik sayıları', async () => {
    const m1 = satir({ id: ID1, ad: 'Alfa Ltd', iliski: 'dogrudan', gecikmisOdemeAdedi: 2, sahiplikBelirsizAdedi: 1 });
    const m2 = satir({
      id: ID2, ad: 'Beta Ajans', sirket: null, iliski: null, gecikmisOdemeAdedi: 0, sahiplikBelirsizAdedi: 0,
      sonrakiYenileme: { hizmetId: ID3, tur: 'hosting', bitisGun: '2027-01-10', kalanGun: 46, odeyen: 'musteri' },
      acikAlacak: { TRY: bosPara(), USD: bosPara(), EUR: bosPara(), eksikTutarAdedi: 0 },
    });
    const kopru = sahteKopru({ 'musteri.liste': () => liste({ musteriler: [m1, m2] }) });
    ofisIle(createElement(Musteriler, { aktif: true }), { kopru });

    const tablo = await screen.findByRole('table', { name: 'Müşteriler' });
    expect(screen.getByText('Güncel')).toBeTruthy();
    expect(screen.getByText(`Son kesit: ${zamanMetni(Date.UTC(2026, 10, 25, 9, 0))}`)).toBeTruthy();

    const satirlar = within(tablo).getAllByRole('row');
    expect(within(satirlar[1]!).getByText('Doğrudan').closest('[data-ton]')?.getAttribute('data-ton')).toBe('iyi');
    expect(within(satirlar[1]!).getByText(paraMetni(1500050, 'TRY'))).toBeTruthy();
    expect(within(satirlar[1]!).getByText(paraMetni(25000, 'USD'))).toBeTruthy();
    expect(within(satirlar[1]!).getByText('2 gecikmiş').closest('[data-ton]')?.getAttribute('data-ton')).toBe('hata');
    expect(within(satirlar[1]!).getByText('1 belirsiz').closest('[data-ton]')?.getAttribute('data-ton')).toBe('uyari');

    expect(within(satirlar[2]!).getByText('Belirlenmedi').closest('[data-ton]')?.getAttribute('data-ton')).toBe('bilinmiyor');
    expect(within(satirlar[2]!).getByText('Müşteri öder')).toBeTruthy();
    expect(kopru.cagrilar[0]).toEqual({ method: 'musteri.liste', params: { kapsam: 'etkin' } });
    // Ekran salt okunur: düzenle/sil/ekle düğmesi yok
    expect(screen.queryByRole('button', { name: /Ekle|Sil|Düzenle|Kaydet/i })).toBeNull();
  });

  it('yıllık ücret rozeti bakim.durum ile eşlenir; veri yoksa "—" kalır', async () => {
    const kopru = sahteKopru({
      'musteri.liste': () => liste({ musteriler: [satir({ id: ID1 }), satir({ id: ID2, ad: 'Beta' })] }),
      'bakim.durum': () => ({ gizli: false, sonTaramaGunu: null, kacanGun: 0, enAcilOneriId: null, musteriler: [{ musteriId: ID1, rozet: 'ihlal' }], hizmetler: [] }),
    });
    ofisIle(createElement(Musteriler, { aktif: true }), { kopru });
    const tablo = await screen.findByRole('table', { name: 'Müşteriler' });
    expect(within(tablo).getByRole('columnheader', { name: 'Yıllık ücret' })).toBeTruthy();
    const satirlar = within(tablo).getAllByRole('row');
    expect((await within(satirlar[1]!).findByText('Yıllık ücret ihlali')).closest('[data-ton]')?.getAttribute('data-ton')).toBe('hata');
    expect(within(satirlar[2]!).queryByText(/Yıllık ücret/)).toBeNull();
  });

  it('kayıt modunda (gizli:true) liste ve müşteri adı gizlenir', async () => {
    const kopru = sahteKopru({
      'musteri.liste': () => liste({ gizli: true, durum: 'erisim_yok', kesitAt: null, cekildiAt: null, nesil: 0, musteriler: [] }),
    });
    ofisIle(createElement(Musteriler, { aktif: true }), { kopru });
    expect(await screen.findByText('Kayıt modunda gizli')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect((screen.getByRole('button', { name: 'Yenile' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('eski veri etiketi ve son hata Türkçe metnini gösterir', async () => {
    const kopru = sahteKopru({
      'musteri.liste': () => liste({
        durum: 'eski',
        sonHata: { kod: 'zaman_asimi', zamanMs: Date.UTC(2026, 10, 25, 10, 0) },
      }),
    });
    ofisIle(createElement(Musteriler, { aktif: true }), { kopru });
    expect(await screen.findByText(/Eski veri gösteriliyor.*zaman aşımına uğradı/)).toBeTruthy();
    expect(screen.queryByText('Eski veri', { selector: 'span' })).toBeNull();
    expect(document.body.textContent).not.toContain('zaman_asimi');
  });

  it('erişim yokken son kesit zamanını (varsa tarih, yoksa henüz çekilmedi) gösterir', async () => {
    const kesitAt = Date.UTC(2026, 10, 24, 14, 30);
    const kopru = sahteKopru({
      'musteri.liste': () => liste({ durum: 'erisim_yok', kesitAt, cekildiAt: kesitAt, musteriler: [] }),
    });
    ofisIle(createElement(Musteriler, { aktif: true }), { kopru });
    expect(await screen.findByText(/Showcase defter erişimi yok/)).toBeTruthy();
    expect(screen.queryByText('Erişim yok', { selector: 'span' })).toBeNull();
    expect(screen.getByText(`Son kesit: ${zamanMetni(kesitAt)}`)).toBeTruthy();

    cleanup();
    const kopru2 = sahteKopru({
      'musteri.liste': () => liste({ durum: 'erisim_yok', kesitAt: null, cekildiAt: null, nesil: 0, musteriler: [] }),
    });
    ofisIle(createElement(Musteriler, { aktif: true }), { kopru: kopru2 });
    expect(await screen.findByText('Son kesit: Henüz çekilmedi')).toBeTruthy();
  });

  it('arşivliler ve silinenler anahtarı, arama, Yenile ve musteri.guncellendi olayı', async () => {
    const kopru = sahteKopru({
      'musteri.liste': (p) => {
        const kapsam = (p as { kapsam?: string }).kapsam;
        if (kapsam === 'tumu') {
          return liste({
            musteriler: [
              satir({ id: ID1, ad: 'Etkin Müşteri' }),
              satir({ id: ID2, ad: 'Silinmiş Müşteri', arsivli: true, kaynaktaSilindi: true }),
            ],
          });
        }
        return liste({ musteriler: [satir({ id: ID1, ad: 'Etkin Müşteri' })] });
      },
      'musteri.esitle': () => ({
        durum: 'guncel', kesitAt: Date.UTC(2026, 10, 25, 11, 0), cekildiAt: Date.UTC(2026, 10, 25, 11, 0),
        nesil: 2, degisti: true, sonHata: null,
      }),
    });
    const { olaylar } = ofisIle(createElement(Musteriler, { aktif: true }), { kopru });
    await screen.findByText('Etkin Müşteri');

    // Arşivliler ve silinenler anahtarı
    fireEvent.click(screen.getByLabelText('Arşivliler ve silinenler'));
    const silinenBtn = await screen.findByRole('button', { name: 'Silinmiş Müşteri' });
    const silinenTr = silinenBtn.closest('tr');
    expect(silinenTr?.className).toContain('musteri-silindi');
    expect(silinenTr?.getAttribute('data-silindi')).toBe('true');
    expect(within(silinenTr as HTMLElement).getByText('Arşivli')).toBeTruthy();
    expect(within(silinenTr as HTMLElement).getByText('Kaynakta silindi')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'musteri.liste', params: { kapsam: 'tumu' } });

    // Arama
    fireEvent.change(screen.getByRole('searchbox', { name: 'Müşterilerde ara' }), { target: { value: 'silinmis' } });
    expect(screen.queryByRole('button', { name: 'Etkin Müşteri' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Silinmiş Müşteri' })).toBeTruthy();

    // Yenile → musteri.esitle + yeniden liste
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await waitFor(() => expect(kopru.cagrilar).toContainEqual({ method: 'musteri.esitle', params: {} }));

    // musteri.guncellendi olayı listeyi yeniler
    const once = kopru.cagrilar.filter((c) => c.method === 'musteri.liste').length;
    act(() => olaylar.ekle(olay('musteri.guncellendi', { basarili: true, degisti: true, nesil: 2 })));
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'musteri.liste').length).toBeGreaterThan(once));
  });
});
