// @vitest-environment jsdom
// Canlı tur 5 bulgu 7: abonelik bölümü kapalıyken "Fatura / abonelik ekle" formu her açılışta yeniden görünüyor,
// kapalılık ancak kaydette öğreniliyordu. Host bir kez `abonelik_kapali` dediyse bağlantı boyunca hatırlanır:
// sekme/kurum değişiminde form baştan gizli kalır, ikinci kayıt denemesi gerekmez. Yapılandırma değişince unutulur.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { VadeListeSonucu } from '@ofis/contracts';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi } from '../../src/renderer/ortak/kurumlar.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const bos = () => ({ toplamKurus: 0, adet: 0 });
const toplam = { TRY: bos(), USD: bos(), EUR: bos(), eksikTutarAdedi: 0 };
const yanit = (): VadeListeSonucu => ({
  isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
  toplamlar: { tahsil: toplam, yenile: toplam, ode: toplam }, ipuclari: [],
});

function kur() {
  const kopru = sahteKopru({
    'vade.liste': () => yanit(),
    'abonelik.kaydet': () => { throw new SahteHata('abonelik_kapali', 'Abonelik bölümü kapalı (ofis.yaml)'); },
  });
  const istemci = new RpcIstemcisi(kopru);
  const olaylar = new OlayDeposu();
  const baglam = (kurum: string): OfisBaglami => ({
    istemci, olaylar, kayitModu: false, kurum, kurumlar: kurumListesi(new Map()),
    secKurum: () => undefined, kurumBildir: () => undefined,
  });
  const agac = (kurum: string, acik = true) => createElement(OfisBaglamiNesnesi.Provider, { value: baglam(kurum) },
    acik ? createElement(Vadeler, { aktif: true }) : null);
  return { kopru, olaylar, agac };
}

const kaydetSayisi = (k: { cagrilar: { method: string }[] }) => k.cagrilar.filter((c) => c.method === 'abonelik.kaydet').length;

async function kapaliyiOgret(): Promise<void> {
  const form = await screen.findByRole('form', { name: 'Fatura / abonelik ekle' });
  fireEvent.change(within(form).getByLabelText('Etiket:'), { target: { value: 'Ev interneti' } });
  fireEvent.change(within(form).getByLabelText('Vade:'), { target: { value: '2026-12-01' } });
  fireEvent.submit(form);
  await screen.findByText(/Abonelik bölümü kapalı \(ofis\.yaml\)/);
}

describe('Abonelik bölümü kapalılığı hatırlanır (canlı 5 bulgu 7)', () => {
  it('sekme kapanıp açılınca ve kurum değişince form baştan gizli; yeni kayıt denemesi yok', async () => {
    const { kopru, agac } = kur();
    const r = render(agac('meanval'));
    await kapaliyiOgret();
    expect(kaydetSayisi(kopru)).toBe(1);

    r.rerender(agac('kisisel'));
    await screen.findByText(/Abonelik bölümü kapalı \(ofis\.yaml\)/);
    expect(screen.queryByRole('form', { name: 'Fatura / abonelik ekle' })).toBeNull();

    r.rerender(agac('meanval', false));
    r.rerender(agac('meanval'));
    await screen.findByText(/Abonelik bölümü kapalı \(ofis\.yaml\)/);
    expect(screen.queryByRole('form', { name: 'Fatura / abonelik ekle' })).toBeNull();
    expect(kaydetSayisi(kopru)).toBe(1);
  });

  it('yapılandırma değişince (config.degisti) kapalılık unutulur, form yeniden görünür', async () => {
    const { olaylar, agac } = kur();
    render(agac('meanval'));
    await kapaliyiOgret();
    act(() => olaylar.ekle(olay('config.degisti')));
    expect(await screen.findByRole('form', { name: 'Fatura / abonelik ekle' })).toBeTruthy();
  });

  it('başka bağlantı (yeni istemci) eski kapalılığı devralmaz', async () => {
    const ilk = kur();
    const r = render(ilk.agac('meanval'));
    await kapaliyiOgret();
    r.unmount();
    const ikinci = kur();
    render(ikinci.agac('meanval'));
    expect(await screen.findByRole('form', { name: 'Fatura / abonelik ekle' })).toBeTruthy();
  });
});
