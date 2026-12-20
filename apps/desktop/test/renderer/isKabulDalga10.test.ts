// @vitest-environment jsdom
// Dalga 10: yetenek beklenirken kayıt modu değişirse metin geri yazılmaz ve gönderilmez (astra 5); "Yeni iş"
// etkin oturum kaydından önce gelirse eski oturum geri kaydedilmez (üretim yarışı); taksit para birimi formda
// görünür ve fiyatın para birimiyle başlar (astra 8).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import { degerCoz } from '../../src/renderer/sekmeler/formCoz.js';
import { YENI_HOST_YETENEKLERI, sahteKopru } from './isKabulKopru.js';
import { doluTaslak, durumYaniti, ofisIle, onizlemeYaniti, type SahteKopru } from './yardimci.js';

afterEach(cleanup);

function baglamKur(kopru: SahteKopru): OfisBaglami {
  return {
    istemci: new RpcIstemcisi(kopru), olaylar: new OlayDeposu(), kayitModu: false, kurum: TUMU,
    kurumlar: kurumListesi(new Map()), secKurum: () => undefined, kurumBildir: () => undefined,
  };
}

function ciz(b: OfisBaglami) {
  return render(createElement(OfisBaglamiNesnesi.Provider, { value: b }, createElement(IsKabul)));
}

describe('astra 5: yetenek beklenirken kayıt modu değişir', () => {
  it('eski revizyonun yanıtı metni kutuya geri yazmaz, mesaj göstermez, RPC göndermez', async () => {
    let coz: (v: unknown) => void = () => undefined;
    let ilk = true;
    const kopru = sahteKopru({
      'ofis.yetenekler': () => {
        if (!ilk) return YENI_HOST_YETENEKLERI;
        ilk = false;
        return new Promise((r) => { coz = r; });
      },
      'intake.baslat': () => durumYaniti('o-10'),
    });
    const { istemci } = ofisIle(createElement(IsKabul), { kopru });
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'ofis.yetenekler')).toBe(true));
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Gerçek Müşteri 45000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    // Kayıt modu açıldı: revizyon 1 görülür; bekleyen yetenek yanıtı revizyon 0'dan gelir ve atılır.
    kopru.modRev = 1;
    await istemci.cagir('olmayan', {}, { safeParse: () => ({ success: true, data: 0 }) });
    await screen.findByText(/Kayıt modu değişti/);
    coz(YENI_HOST_YETENEKLERI);
    await new Promise((r) => setTimeout(r, 20));
    expect((screen.getByLabelText('Mesajınız') as HTMLTextAreaElement).value).toBe('');
    expect(kopru.cagrilar.some((c) => c.method === 'intake.baslat')).toBe(false);
    expect(document.body.textContent).not.toContain('Gerçek Müşteri');
  });
});

describe('üretim yarışı: "Yeni iş" etkin oturum kaydından önce', () => {
  it('commit ile pasif efekt arasında basılan "Yeni iş" sonrası yeniden takılan panel eski oturumu yüklemez', async () => {
    const kopru = sahteKopru({
      'intake.baslat': () => durumYaniti('oturum-1', doluTaslak()),
      'intake.onizle': () => onizlemeYaniti(),
      'intake.durum': () => ({ oturumlar: [] }),
    });
    const baglam = baglamKur(kopru);
    const ilk = ciz(baglam);
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'ofis.yetenekler')).toBe(true));
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'iş' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Başlat' }) as HTMLButtonElement).disabled).toBe(false));
    // DOM commit'i mikro görevde görülür; pasif efekt henüz koşmadan "Yeni iş" tıklanır.
    const basildi = new Promise<void>((tamam) => {
      const gozcu = new MutationObserver(() => {
        const dugme = screen.queryByRole('button', { name: 'Yeni iş' });
        if (dugme === null) return;
        gozcu.disconnect();
        fireEvent.click(dugme);
        tamam();
      });
      gozcu.observe(document.body, { subtree: true, childList: true });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    await basildi;
    await new Promise((r) => setTimeout(r, 20));
    ilk.unmount();
    const onceki = kopru.cagrilar.length;
    ciz(baglam);
    await new Promise((r) => setTimeout(r, 20));
    expect(kopru.cagrilar.slice(onceki).some((c) => c.method === 'intake.onizle'
      || (c.method === 'intake.durum' && (c.params as { oturumId?: string }).oturumId === 'oturum-1'))).toBe(false);
    expect(screen.getByRole('button', { name: 'Başlat' })).toBeTruthy();
  });
});

describe('astra 8: taksit para birimi', () => {
  const ODEME = { alan: 'odemePlani', soru: 'Ödeme planı nasıl?' };
  const FIYAT = { alan: 'fiyat', soru: 'Fiyat ne?' };

  function eurKopru(sorular: readonly { alan: string; soru: string }[]) {
    const t = doluTaslak() as unknown as Record<string, unknown>;
    t['fiyat'] = { deger: { tutarKurus: 100_000, paraBirimi: 'EUR' }, kaynak: 'kullanici', durum: 'dolu' };
    return sahteKopru({
      'intake.baslat': () => ({ ...durumYaniti('o-8', t as never), sorular }),
      'intake.yanitla': () => ({ ...durumYaniti('o-8', t as never), sorular: [] }),
    });
  }

  it('çözücü taksite verilen para birimini yazar', () => {
    const c = degerCoz('odemePlani', '500 ; 2026-12-01', 'EUR');
    expect(c.ok && (c.deger as { paraBirimi: string }[])[0]?.paraBirimi).toBe('EUR');
  });

  it('taslaktaki fiyat EUR ise taksit seçicisi EUR ile başlar; taksitler EUR gider; seçici değiştirilebilir', async () => {
    const kopru = eurKopru([ODEME]);
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Formla başla' }));
    const form = await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    const secici = within(form).getByLabelText('Taksit para birimi') as HTMLSelectElement;
    expect(secici.value).toBe('EUR');
    fireEvent.change(within(form).getByLabelText(ODEME.soru), { target: { value: '500 ; 2026-12-01\n500 ; 2027-01-01' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Alanları gönder' }));
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.yanitla')).toBe(true));
    const gonderilen = (kopru.cagrilar.find((c) => c.method === 'intake.yanitla')?.params as { alanlar: { odemePlani: { paraBirimi: string }[] } });
    expect(gonderilen.alanlar.odemePlani.map((o) => o.paraBirimi)).toEqual(['EUR', 'EUR']);
  });

  it('fiyat ve taksit aynı formda: taksit, formda seçilen fiyat para birimini izler; ayrıca değiştirilebilir', async () => {
    const kopru = eurKopru([FIYAT, ODEME]);
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Formla başla' }));
    const form = await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    const fiyatKutusu = within(form).getByLabelText(FIYAT.soru).closest('fieldset') as HTMLElement;
    fireEvent.change(within(fiyatKutusu).getByLabelText('Para birimi'), { target: { value: 'USD' } });
    const secici = within(form).getByLabelText('Taksit para birimi') as HTMLSelectElement;
    expect(secici.value).toBe('USD');
    fireEvent.change(secici, { target: { value: 'EUR' } });
    expect(secici.value).toBe('EUR');
  });
});
