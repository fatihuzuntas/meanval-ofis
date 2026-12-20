// @vitest-environment jsdom
// Canlı 6 madde 7: abonelik bölümü kapalıyken fatura formu ilk açılışta yine görünüyordu; kapalılık ancak
// kaydette öğreniliyordu. Arayüz host'tan salt okuma `abonelik.durum` ile baştan öğrenir. Eski host metodu
// tanımazsa form eski davranışla görünür (kaydette öğrenilir).
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { VadeListeSonucu } from '@ofis/contracts';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi } from '../../src/renderer/ortak/kurumlar.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const bos = () => ({ toplamKurus: 0, adet: 0 });
const toplam = { TRY: bos(), USD: bos(), EUR: bos(), eksikTutarAdedi: 0 };
const yanit = (): VadeListeSonucu => ({
  isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
  toplamlar: { tahsil: toplam, yenile: toplam, ode: toplam }, ipuclari: [],
});

function kur(durum?: () => unknown) {
  const kopru = sahteKopru({
    'vade.liste': () => yanit(),
    ...(durum !== undefined ? { 'abonelik.durum': durum } : {}),
  });
  const istemci = new RpcIstemcisi(kopru);
  const olaylar = new OlayDeposu();
  const baglam: OfisBaglami = {
    istemci, olaylar, kayitModu: false, kurum: 'meanval', kurumlar: kurumListesi(new Map()),
    secKurum: () => undefined, kurumBildir: () => undefined,
  };
  const agac = createElement(OfisBaglamiNesnesi.Provider, { value: baglam }, createElement(Vadeler, { aktif: true }));
  return { kopru, olaylar, agac };
}

const KAPALI = /Abonelik bölümü kapalı \(ofis\.yaml\)/;

describe('Abonelik kapalılığı ilk açılışta öğrenilir (canlı 6 madde 7)', () => {
  it('host etkin:false derse form hiç görünmez, açıklama görünür; kayıt denemesi yok', async () => {
    const { kopru, agac } = kur(() => ({ etkin: false }));
    render(agac);
    await screen.findByText(KAPALI);
    expect(screen.queryByRole('form', { name: 'Fatura / abonelik ekle' })).toBeNull();
    expect(kopru.cagrilar.some((c) => c.method === 'abonelik.kaydet')).toBe(false);
  });

  it('host etkin:true derse form görünür', async () => {
    const { agac } = kur(() => ({ etkin: true }));
    render(agac);
    expect(await screen.findByRole('form', { name: 'Fatura / abonelik ekle' })).toBeTruthy();
    expect(screen.queryByText(KAPALI)).toBeNull();
  });

  it('eski host metodu tanımazsa form görünür (eski davranış)', async () => {
    const { agac } = kur();
    render(agac);
    expect(await screen.findByRole('form', { name: 'Fatura / abonelik ekle' })).toBeTruthy();
  });

  it('yapılandırma değişince yeniden yoklanır: bölüm açıldıysa form geri gelir', async () => {
    let etkin = false;
    const { olaylar, agac } = kur(() => ({ etkin }));
    render(agac);
    await screen.findByText(KAPALI);
    etkin = true;
    act(() => olaylar.ekle(olay('config.degisti')));
    expect(await screen.findByRole('form', { name: 'Fatura / abonelik ekle' })).toBeTruthy();
  });
});
