// @vitest-environment jsdom
// Canlı tur bulguları 3, 4, 9: kayıt modu geçişinde kabuk paneli sökmez, başlık nötrleşir, kurum ekleri sıfırlanır.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { PENCERE_BASLIGI } from '../../src/main/sabitler.js';
import HTML from '../../src/renderer/index.html?raw';
import { doluTaslak, durumYaniti, hostModGecisi, kayitYaniti, onizlemeYaniti, sahteKopru, type SahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const KAYDET = "Onayla ve CRM'e yaz";
const toplam = () => ({
  TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0,
});
const kalem = (kurum: string) => ({
  kaynak: 'payment', kaynakId: 'p1', kurum, tur: 'taksit', yon: 'tahsil', vade: '2026-11-25', kalanGun: 3,
  dilim: 'gun_1_7', tutar: { kurus: 250000, paraBirimi: 'TRY' }, etiket: 'Örnek taksit', sinif: 'is',
});

/** Sahte host'un kayıt modu; geçiş host tarafında olur (arayüzde düğme yok, K1). */
let acik = false;

/** Sahte host: kayıt modu durumu tutar; mod değişince revizyon artar (gerçek host gibi). */
function ac(ek: Record<string, (p: unknown) => unknown> = {}): SahteKopru {
  acik = false;
  const kopru = sahteKopru({
    'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: acik }),
    'ofis.yetenekler': () => ({ intakeFinansYerel: true }),
    'kurum.eslemeKartlari': () => [],
    'vade.liste': () => ({
      isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: acik ? [kalem('Kurum 1')] : [],
      toplamlar: { tahsil: toplam(), yenile: toplam(), ode: toplam() }, ipuclari: [],
    }),
    ...ek,
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(Uygulama));
  return kopru;
}

async function modDegistir(kopru: SahteKopru, beklenen: boolean) {
  acik = beklenen;
  await hostModGecisi(kopru);
  await waitFor(() => expect(document.title).toBe(beklenen ? 'Ofis' : 'Meanval Ofis'));
  await screen.findByRole('tabpanel');
}

describe('kayıt modu geçişi kabuğu (canlı tur 3)', () => {
  it('İş Kabul sökülmez: onay bekleyen kart mod geçişinden sonra host durumundan geri gelir', async () => {
    const kopru = ac({
      'intake.baslat': () => durumYaniti('oturum-1', doluTaslak()),
      'intake.onizle': () => onizlemeYaniti(),
      'intake.onayHazirla': () => kayitYaniti(),
      'intake.durum': () => kayitYaniti(),
    });
    fireEvent.change(await screen.findByLabelText('Mesajınız'), { target: { value: 'Yeni iş' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Önizlemeyi yenile' }));
    await screen.findByText('Önizleme satırları');
    fireEvent.click(screen.getByRole('button', { name: 'Kayda hazırla' }));
    await screen.findByRole('button', { name: KAYDET });

    await modDegistir(kopru, true);
    expect(await screen.findByText(/Kayıt modu değişti; önceki mesajlar temizlendi/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: KAYDET })).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'intake.durum')).toBe(true);
  });
});

describe('pencere başlığı (canlı tur 4)', () => {
  it('normal modda "Meanval Ofis"; kayıt modunda ve doğrulanmadan önce nötr "Ofis"', async () => {
    document.title = 'Meanval Ofis';
    ac({ 'ofis.durum': () => new Promise(() => undefined) });
    await screen.findByText('Kayıt modu doğrulanıyor…');
    expect(document.title).toBe('Ofis');
    cleanup();
    Reflect.deleteProperty(window, 'ofis');

    const kopru = ac();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    expect(document.title).toBe('Meanval Ofis');
    await modDegistir(kopru, true);
    expect(document.title).toBe('Ofis');
  });

  it('HTML ve BrowserWindow ilk başlığı nötrdür (mod bilinmeden ad sızmaz)', () => {
    const html = HTML;
    expect(html).toContain('<title>Ofis</title>');
    expect(html).not.toContain('Meanval');
    expect(PENCERE_BASLIGI).toBe('Ofis');
  });
});

describe('kurum ekleri mod geçişinde (canlı tur 9)', () => {
  it('kayıt modunda bildirilen takma kurum normal moda dönünce seçicide kalmaz', async () => {
    const kopru = ac();
    sekmeyeGit('Vadeler');
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    await modDegistir(kopru, true);
    await screen.findByText('Örnek taksit');
    await modDegistir(kopru, false);
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    await screen.findByText('Bu süzgeçte vade yok.');
    expect(screen.queryByRole('radio', { name: 'Kurum 1' })).toBeNull();
  });
});

describe('YAML kurum çipleri mod geçişinde (canlı tur küçük gözlem)', () => {
  it('ofis.yaml kurumu Projeler açılmadan çipte; kayıt modunda DOM\'da yok, normale dönünce geri gelir', async () => {
    const kopru = ac({
      'sahne.yerlesim': () => {
        const kurum = acik ? { id: 'Kurum 1', ad: 'Kurum 1' } : { id: 'kanarya-kurum', ad: 'KanaryaKurumAdi' };
        return { kayitModu: acik, calisiyor: [], observedAt: 1, girdi: { kurumlar: [kurum], odalar: [], calisanlar: [], projeler: [] } };
      },
    });
    expect(await screen.findByRole('radio', { name: 'KanaryaKurumAdi' })).toBeTruthy();
    await modDegistir(kopru, true);
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'sahne.yerlesim').length).toBeGreaterThan(1));
    expect(document.body.innerHTML).not.toContain('KanaryaKurumAdi');
    await modDegistir(kopru, false);
    expect(await screen.findByRole('radio', { name: 'KanaryaKurumAdi' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Kurum 1' })).toBeNull();
  });
});
