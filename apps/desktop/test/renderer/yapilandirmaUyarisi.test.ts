// @vitest-environment jsdom
// Bozuk ofis.yaml arayüzde sessiz kalmaz: son geçerli korunurken satır/alan uyarısı görünür; kayıt modunda yalnız satır.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { YapilandirmaOnayi } from '../../src/renderer/ortak/YapilandirmaOnayi.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const OZET = Array(4).fill('b'.repeat(16)).join('-');
const bozuk = () => ({
  durum: 'gecersiz_son_korundu', ozet: OZET, bekleyenOzet: null, degisiklikler: [], toplam: 0,
  hatalar: [{ satir: 52, yol: 'projeler.ark-sso.kurum', mesaj: 'Tanımsız kurum referansı: "yok-kurum"' }],
});

describe('YapilandirmaOnayi: geçersiz ofis.yaml uyarısı', () => {
  it('son geçerli korunurken satır, alan ve mesaj görünür', async () => {
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru: sahteKopru({ 'config.yenidenYukle': bozuk }) });
    const uyari = await screen.findByRole('alert', { name: 'Yapılandırma dosyası hatası' });
    expect(uyari.textContent).toContain('ofis.yaml geçersiz');
    expect(uyari.textContent).toContain('Son geçerli yapılandırma kullanılmaya devam ediyor');
    expect(uyari.textContent).toContain('Satır 52');
    expect(uyari.textContent).toContain('projeler › ark-sso › kurum');
    expect(uyari.textContent).toContain('Tanımsız kurum referansı');
  });

  it('kayıt modunda alan ve mesaj gizlenir, satır kalır', async () => {
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), {
      kopru: sahteKopru({ 'config.yenidenYukle': bozuk }), kayitModu: true,
    });
    const uyari = await screen.findByRole('alert', { name: 'Yapılandırma dosyası hatası' });
    expect(uyari.textContent).toContain('Satır 52');
    expect(uyari.textContent).not.toContain('ark-sso');
    expect(uyari.textContent).not.toContain('yok-kurum');
  });

  it('geçerli dosyada uyarı yok', async () => {
    const kopru = sahteKopru({ 'config.yenidenYukle': () => ({ ...bozuk(), durum: 'hazir', hatalar: [] }) });
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru });
    await new Promise((c) => setTimeout(c, 50));
    expect(screen.queryByRole('alert', { name: 'Yapılandırma dosyası hatası' })).toBeNull();
  });
});

describe('YapilandirmaOnayi: ret sonrası yeniden inceleme', () => {
  it('reddedilmiş değişiklik notu görünür; yeniden incele kararı özetle gider', async () => {
    let reddedildi = true;
    const kopru = sahteKopru({
      'config.yenidenYukle': () => reddedildi
        ? { ...bozuk(), durum: 'reddedildi_diskte_degisiklik', hatalar: [], reddedilenOzet: OZET }
        : { ...bozuk(), durum: 'onay_bekliyor', hatalar: [], bekleyenOzet: OZET, toplam: 1,
          degisiklikler: [{ yol: 'kalkan.varsayilan', kategori: 'kalkan_gevsetme', aciklama: 'Dış eylem kalkanı kapatıldı', hedef: 'kapali' }] },
      'config.kalkanOnayla': () => { reddedildi = false; return { uygulandi: true }; },
    });
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru });
    const not = await screen.findByRole('status', { name: 'Reddedilmiş yapılandırma değişikliği' });
    expect(not.textContent).toContain('önceki onaylı yapılandırma sürüyor');
    fireEvent.click(within(not).getByRole('button', { name: 'Yeniden incele' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'config.kalkanOnayla')?.params).toEqual({
      ozet: OZET, karar: 'yeniden',
    }));
    expect(await screen.findByRole('region', { name: 'Yapılandırma onayı' })).toBeTruthy();
  });
});
