// @vitest-environment jsdom
// Öneri 7: sahnede planlama odası → Kişisel · Bugün; Bugün tek ekranda sıradaki etkinlik, tüm-gün kayıtları,
// vadesi gelen görevler ve takvim tazeliği (yalnız önbellek: `takvim.liste`, izin/yenileme çağrısı yok).
// Sentetik takvim; tuval three'siz sahteyle değiştirilir (WebGL yok), oda tıklaması `odaSecildi` ile verilir.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import type { TakvimListeSonucu } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SahneKatmaniOzellikleri } from '../../src/renderer/sahne/SahneKatmani.js';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { bugunTakvimOzeti } from '../../src/renderer/sekmeler/Kisisel/takvimGosterim.js';
import { hostModGecisi, sahteKopru, SahteHata, type SahteKopru } from './yardimci.js';

// İlaç askıda (ILAC_ACIK=false); bu dosya ilaç arayüzünü dener.
vi.mock('../../src/renderer/ozellikler.js', async (orijinal) => ({ ...(await orijinal<typeof import('../../src/renderer/ozellikler.js')>()), ilacAcik: () => true }));

vi.mock('../../src/renderer/sahne/SahneTuvali.js', () => ({
  SahneTuvali: (p: SahneKatmaniOzellikleri) => createElement('button', {
    type: 'button', onClick: () => p.odaSecildi?.('kisisel-bugun'),
  }, 'sahte planlama odası'),
}));

const K1 = '11111111-1111-4111-8111-111111111111';
const SIRADAKI = 'SIRADAKI-KANARYA-7a1';
const GECMIS = 'GECMIS-KANARYA-7a1';
const TUMGUN = 'TUMGUN-KANARYA-7a1';
const DUNKU = 'DUNKU-TUMGUN-KANARYA';
const GOREV = 'GOREV-KANARYA-7a1';
const YARIN_GOREV = 'YARIN-GOREV-KANARYA';
// 23 Kasım 2026, 09:00 İstanbul (UTC+3).
const SIMDI = Date.UTC(2026, 10, 23, 6, 0);
const saat = (s: number, d = 0) => Date.UTC(2026, 10, 23, s - 3, d);

function takvim(ek: Partial<TakvimListeSonucu> = {}): TakvimListeSonucu {
  const metin = (deger: string) => ({ sinif: 'ozel' as const, deger });
  return {
    kaynaklar: [{ id: K1, tur: 'eventkit', icerik: 'takvim', sinif: 'ozel', telegramGorunumu: 'saat', mantiksalId: null, durum: 'tamam', sonBasari: SIMDI, kullaniliyor: true, ad: metin('iCloud') }],
    olaylar: [
      { kaynakId: K1, baslangic: saat(8), bitis: saat(8, 30), tumGun: false, baslangicGun: null, bitisGun: null, rozet: 'mac', baslik: metin(GECMIS) },
      { kaynakId: K1, baslangic: saat(14), bitis: saat(15), tumGun: false, baslangicGun: null, bitisGun: null, rozet: 'mac', baslik: metin('Öğleden sonra') },
      { kaynakId: K1, baslangic: saat(10), bitis: saat(11), tumGun: false, baslangicGun: null, bitisGun: null, rozet: 'mac', baslik: metin(SIRADAKI) },
      { kaynakId: K1, baslangic: saat(0), bitis: saat(24), tumGun: true, baslangicGun: '2026-11-23', bitisGun: '2026-11-24', rozet: 'mac', baslik: metin(TUMGUN) },
      { kaynakId: K1, baslangic: saat(-24), bitis: saat(0), tumGun: true, baslangicGun: '2026-11-22', bitisGun: '2026-11-23', rozet: 'mac', baslik: metin(DUNKU) },
    ],
    gorevler: [
      { kaynakId: K1, gorevId: 'g1', tamamlandi: false, not: null, vadeGun: '2026-11-23', vadeAni: null, rozet: 'mac', baslik: metin(GOREV) },
      { kaynakId: K1, gorevId: 'g2', tamamlandi: false, not: null, vadeGun: '2026-11-24', vadeAni: null, rozet: 'mac', baslik: metin(YARIN_GOREV) },
    ],
    eski: false, sonYenileme: saat(8, 45), mac: { takvim: 'tamam', animsatici: 'tamam' },
    google: { istemci: 'yok', akis: 'yok', baglantilar: [] }, ...ek,
  };
}

const bosVade = () => ({
  isGunu: '2026-11-23', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
  toplamlar: Object.fromEntries(['tahsil', 'yenile', 'ode'].map((a) => [a, {
    TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 }])),
  ipuclari: [],
});

function ac(kayitModu = false, ek: Record<string, () => unknown> = {}): SahteKopru {
  const kopru = sahteKopru({
    'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu }),
    'kurum.eslemeKartlari': () => [],
    'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
    'vade.liste': bosVade,
    'takvim.liste': () => takvim(),
    ...ek,
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(Uygulama));
  return kopru;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SIMDI);
  Object.defineProperty(window, 'WebGL2RenderingContext', { value: function WebGL2() { /* sahte */ }, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'ofis');
  Reflect.deleteProperty(window, 'WebGL2RenderingContext');
});

const sekmeSecili = (ad: string) => screen.getByRole('tab', { name: ad }).getAttribute('aria-selected') === 'true';

describe('Bugün takvim özeti (saf)', () => {
  it('geçmiş etkinlik atlanır, sıradaki saate göre seçilir; dünkü tüm-gün ve yarınki görev girmez', () => {
    const v = takvim();
    const o = bugunTakvimOzeti(v.olaylar, v.gorevler, SIMDI);
    expect(o.gun).toBe('2026-11-23');
    expect(o.siradaki?.baslik.deger).toBe(SIRADAKI);
    expect(o.suruyor).toBe(false);
    expect(o.kalan).toBe(2);
    expect(o.tumGun.map((t) => t.baslik.deger)).toEqual([TUMGUN]);
    expect(o.gorevler.map((g) => g.baslik.deger)).toEqual([GOREV]);
    const surerken = bugunTakvimOzeti(v.olaylar, v.gorevler, saat(10, 30));
    expect([surerken.siradaki?.baslik.deger, surerken.suruyor]).toEqual([SIRADAKI, true]);
    expect(bugunTakvimOzeti(v.olaylar, v.gorevler, saat(16)).siradaki).toBeNull();
  });
});

describe('planlama odası → Kişisel · Bugün', () => {
  it('oda tıklaması Kişisel · Bugün açar; tek ekranda sıradaki, tüm gün, görev ve tazelik; yalnız önbellek okunur', async () => {
    const kopru = ac();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    expect(sekmeSecili('İş Kabul')).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'sahte planlama odası' }));
    expect(sekmeSecili('Kişisel')).toBe(true);
    expect(sekmeSecili('Bugün')).toBe(true);
    const kart = await screen.findByRole('region', { name: 'Bugünkü takvim' });
    const siradaki = await within(kart).findByLabelText('Sıradaki etkinlik');
    expect(siradaki.textContent).toContain(SIRADAKI);
    expect(siradaki.textContent).toContain('Sıradaki');
    expect(siradaki.textContent).toContain('bugün 1 etkinlik daha');
    expect(within(kart).getByRole('list', { name: 'Tüm gün kayıtları' }).textContent).toContain(TUMGUN);
    expect(within(kart).getByRole('list', { name: 'Vadesi gelen görevler' }).textContent).toContain(GOREV);
    expect(within(kart).getByRole('status', { name: 'Takvim verisinin tazeliği' }).textContent).toMatch(/Son yenileme/);
    for (const yok of [GECMIS, DUNKU, YARIN_GOREV]) expect(document.body.textContent).not.toContain(yok);
    // İlaç hatırlatmaları ve vadeler aynı ekranda (başlık kapsamı doğru söyler).
    expect(screen.getByRole('region', { name: 'İlaç hatırlatmaları' })).toBeTruthy();
    expect(kopru.cagrilar.find((c) => c.method === 'takvim.liste')?.params).toEqual({ gun: 2 });
    expect(kopru.cagrilar.some((c) => c.method === 'takvim.yenile' || c.method === 'takvim.izinIste')).toBe(false);
  });

  it('Takvim alt bölümündeyken oda tıklaması Bugün’e geri getirir', async () => {
    ac();
    fireEvent.click(await screen.findByRole('button', { name: 'sahte planlama odası' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Takvimi aç' }));
    expect(sekmeSecili('Takvim')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'sahte planlama odası' }));
    expect(sekmeSecili('Bugün')).toBe(true);
  });

  it('eski önbellek, okunmamış takvim ve izin eksikliği ekranda; izin düğmesi bu ekranda yok', async () => {
    ac(false, { 'takvim.liste': () => takvim({ eski: true, sonYenileme: null, mac: { takvim: 'izin_yok', animsatici: 'tamam' }, olaylar: [], gorevler: [] }) });
    fireEvent.click(await screen.findByRole('button', { name: 'sahte planlama odası' }));
    const tazelik = await screen.findByRole('status', { name: 'Takvim verisinin tazeliği' });
    expect(tazelik.textContent).toContain('Eski');
    expect(tazelik.textContent).toContain('Takvim henüz okunmadı.');
    expect(tazelik.textContent).toContain('Mac Takvim izni gerekli');
    expect(screen.getByText('Bugün başka saatli etkinlik yok.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'İzin iste' })).toBeNull();
  });

  it('takvim kapalıysa Bugün yine açılır; kapalı notu hata değildir', async () => {
    ac(false, { 'takvim.liste': () => { throw new SahteHata('takvim_kapali', 'Takvim kullanılamıyor'); } });
    fireEvent.click(await screen.findByRole('button', { name: 'sahte planlama odası' }));
    const kart = await screen.findByRole('region', { name: 'Bugünkü takvim' });
    expect((await within(kart).findByRole('status')).textContent).toContain('Takvim kapalı');
    expect(within(kart).queryByRole('alert')).toBeNull();
  });

  it('kayıt modunda oda tıklaması yok sayılır: sekme değişmez, takvim okunmaz', async () => {
    const kopru = ac(true);
    await waitFor(() => expect(screen.queryByText('Kayıt modu doğrulanıyor…')).toBeNull());
    await screen.findByRole('tabpanel');
    fireEvent.click(await screen.findByRole('button', { name: 'sahte planlama odası' }));
    expect(sekmeSecili('İş Kabul')).toBe(true);
    expect(kopru.cagrilar.some((c) => c.method === 'takvim.liste')).toBe(false);
    expect(document.body.textContent).not.toContain(SIRADAKI);
  });

  it('Bugün açıkken kayıt moduna geçilince kişisel görünüm kapanır, başlık DOM’dan çıkar', async () => {
    const kopru = ac();
    fireEvent.click(await screen.findByRole('button', { name: 'sahte planlama odası' }));
    expect(await screen.findByText(SIRADAKI)).toBeTruthy();
    kopru.isleyiciler['ofis.durum'] = () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: true });
    await hostModGecisi(kopru);
    await waitFor(() => expect(screen.getByRole('status', { name: 'Kişisel içerik kilitli' })).toBeTruthy());
    for (const k of [SIRADAKI, TUMGUN, GOREV]) expect(document.body.innerHTML).not.toContain(k);
  });
});
