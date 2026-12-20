// @vitest-environment jsdom
// Kişisel sekmesi ve kayıt modu geçişi (M1 kabul 19, v4 §28.4): DOM'da kişisel içerik 0.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { TEL_USTU_METNI } from '../../src/renderer/sekmeler/KisiselKart.js';
import { hostModGecisi, ofisIle, sahteKopru, type SahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';

// Telegram askıda; bu dosya açık yüzeyi sınar.
vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => true, ilacAcik: () => true }));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const KANARYA = 'KANARYA-ILAC-7f3a';
const toplam = () => ({
  TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0,
});
const vadeYaniti = (kalemler: unknown[] = []) => ({
  isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler,
  toplamlar: { tahsil: toplam(), yenile: toplam(), ode: toplam() }, ipuclari: [],
});
const kisiselKalem = (ek: Record<string, unknown> = {}) => ({
  kaynak: 'bill', kaynakId: 'b1', kurum: 'kisisel', tur: 'fatura', yon: 'ode', vade: '2026-11-25', kalanGun: 3,
  dilim: 'gun_1_7', tutar: { kurus: 123456, paraBirimi: 'TRY' }, etiket: 'Elektrik faturası', sinif: 'ozel', ...ek,
});
const hatirlatmalar = (ek: Record<string, unknown>[] = []) => ({
  hatirlatmalar: [
    { id: 'h1', dilim: 'sabah', durum: 'planlandi', zaman: Date.UTC(2026, 10, 22, 5, 0), ad: KANARYA, doz: '1 tablet', not: 'Tok karnına' },
    ...ek,
  ],
});

describe('Kişisel sekmesi', () => {
  it('Bugün: hatırlatma (ad panelde görünür), kişisel vade ve iş sınıflı kalem süzgeci', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': () => hatirlatmalar([{ id: 'h2', dilim: 'aksam', durum: 'kacirildi', ad: 'Vitamin' }]),
      'vade.liste': () => vadeYaniti([kisiselKalem(), kisiselKalem({ kaynakId: 'p1', kurum: 'meanval', sinif: 'is', etiket: 'İş taksiti' })]),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    expect(await screen.findByText(KANARYA)).toBeTruthy();
    expect(screen.getByText('Planlandı')).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Kaçırılan hatırlatmalar' }).textContent).toContain('Vitamin');
    expect(await screen.findByText('Elektrik faturası')).toBeTruthy();
    expect(screen.queryByText('İş taksiti')).toBeNull();
    expect(kopru.cagrilar.find((c) => c.method === 'vade.liste')?.params).toEqual({ kurum: 'kisisel' });
  });

  it('etkinleştirme kartı "tel üstünde ne var" metnini aynen gösterir ve oturum açılışını kullanıcıya bırakır', async () => {
    const kopru = sahteKopru({ 'hatirlatma.liste': () => hatirlatmalar(), 'vade.liste': () => vadeYaniti() });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'İlaç hatırlatması etkinleştirme' });
    expect(kart.textContent).toContain(TEL_USTU_METNI);
    expect(TEL_USTU_METNI).toContain('Görmediği: ad, doz, hastalık, plan sayısı dışında hiçbir içerik.');
    expect(kart.textContent).toContain('Oturum açılışında başlat');
    expect(kart.textContent).toContain('kendiliğinden açmaz');
  });

  it('kayıt modunda kilitli: host\'a çağrı gitmez, içerik yok', () => {
    const kopru = sahteKopru({ 'hatirlatma.liste': () => hatirlatmalar(), 'vade.liste': () => vadeYaniti([kisiselKalem()]) });
    const { container } = ofisIle(createElement(Kisisel, { aktif: true }), { kopru, kayitModu: true });
    expect(screen.getByText('Kişisel sekmesi kilitli')).toBeTruthy();
    expect(kopru.cagrilar).toHaveLength(0);
    expect(container.textContent).not.toContain(KANARYA);
  });

  it('desteklenmeyen host yanıtı hata olarak görünür, çökmez', async () => {
    const kopru = sahteKopru({ 'vade.liste': () => vadeYaniti() });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    const metin = (await screen.findAllByRole('alert'))[0]?.textContent ?? '';
    expect(metin).toContain('Host bu işlemi tanımıyor');
    expect(metin).not.toContain('bilinmeyen_metod');
  });
});

describe('kayıt modu geçişi (kabul 19)', () => {
  function ac(): SahteKopru {
    const kopru = sahteKopru({
      'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: false }),
      'kurum.eslemeKartlari': () => [],
      'hatirlatma.liste': () => hatirlatmalar(),
      'vade.liste': () => vadeYaniti([kisiselKalem({ etiket: `${KANARYA} yenileme` })]),
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    render(createElement(Uygulama));
    return kopru;
  }

  it('ad ve tutar ekrandayken mod açılır, pencere yeniden bağlanır (geç yanıt atma istemci testlerinde): DOM\'da kanarya 0', async () => {
    const kopru = ac();
    await screen.findAllByRole('tab');
    sekmeyeGit('Kişisel');
    expect((await screen.findAllByText(new RegExp(KANARYA))).length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain('1.234,56');

    // Mod açılır; kişisel sekme söküldüğü için host'a yeni çağrı gitmez.
    kopru.isleyiciler['hatirlatma.liste'] = () => { throw new Error('kayıt modunda çağrılmamalı'); };
    kopru.isleyiciler['ofis.durum'] = () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: true });
    await hostModGecisi(kopru);
    await screen.findByText('Kişisel sekmesi kilitli');
    expect(document.body.textContent).not.toContain(KANARYA);
    expect(document.body.textContent).not.toContain('1.234,56');

    // Pencere yeniden bağlanır: bağlantı kopup gelir, kayıt modu hâlâ açık (host durumu söyler).
    kopru.modRev = 1;
    kopru.isleyiciler['ofis.durum'] = () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 11, kayitModu: true });
    kopru.baglantiGonder({ durum: 'kopuk', neden: 'soket', sonrakiDenemeMs: 100 });
    kopru.baglantiGonder({ durum: 'bagli', hostVersion: '0.0.0', protocolVersion: 1 });
    await waitFor(() => expect(screen.getByText('Kişisel sekmesi kilitli')).toBeTruthy());
    expect(document.body.textContent).not.toContain(KANARYA);
    expect(document.querySelectorAll('canvas')).toHaveLength(0);
  });
});
