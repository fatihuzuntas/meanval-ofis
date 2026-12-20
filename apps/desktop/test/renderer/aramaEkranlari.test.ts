// @vitest-environment jsdom
// W1c: ekran başı arama — Projeler, Görevler, Vadeler, Finans, Hesaplar, Defter; mevcut süzgeçlerle birlikte çalışır.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { FinansGorunumuSemasi, MUSTERI_FINANSI_KURUMU, type DefterSatiri, type PanoProjesi, type VadeKalemi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { Finans } from '../../src/renderer/sekmeler/Finans.js';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { Hesaplar } from '../../src/renderer/sekmeler/Hesaplar.js';
import { Projeler } from '../../src/renderer/sekmeler/Projeler.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const yaz = (ad: string, deger: string) => fireEvent.change(screen.getByRole('searchbox', { name: ad }), { target: { value: deger } });

describe('Projeler', () => {
  const proje = (id: string, ad: string, ek: Partial<PanoProjesi> = {}): PanoProjesi => ({
    id, ad, kurumId: 'meanval', durum: 'aktif', yerel: true, repo: null, hassas: false, geciciBitis: null, gitYok: true,
    sonCommit: null, yol: null, ...ek,
  });
  const bosEnv = { ogeler: [], toplamSayi: 0, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null,
    kapsamFarki: { hamToplam: 0, tekilToplam: 0, nonForkToplam: 0, forkToplam: 0, ortusmeSayisi: 0, fark: 0, aciklama: 'x' } };

  it('ad/id/repo/yol aksansız aranır, sütun sayacı süzülür, eşleşme yoksa "Eşleşen yok"', async () => {
    const kopru = sahteKopru({
      'proje.pano': () => ({
        gizli: false, kurumlar: [{ id: 'meanval', ad: 'Meanval', renk: null }], ipuclari: [],
        projeler: [proje('lig', 'ŞEKER Lig', { yol: '/Users/x/Projelerim/lig' }), proje('ekin', 'Ekin', { repo: 'org/ekin-web' })],
      }),
      'envanter.liste': () => bosEnv,
    });
    ofisIle(createElement(Projeler, { aktif: true }), { kopru });
    await screen.findByText('Ekin');
    yaz('Projelerde ara', 'seker');
    expect(screen.queryByText('Ekin')).toBeNull();
    expect(screen.getByText('ŞEKER Lig')).toBeTruthy();
    yaz('Projelerde ara', 'ekin-web');
    expect(screen.getByText('Ekin')).toBeTruthy();
    expect(screen.queryByText('ŞEKER Lig')).toBeNull();
    yaz('Projelerde ara', 'yok yok');
    expect((await screen.findAllByText('Eşleşen yok')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Aramayı temizle' }));
    expect(screen.getByText('Ekin')).toBeTruthy();
  });
});

describe('Görevler', () => {
  it('çalışan/durum/özetle süzer; Esc temizler; `/` odaklar', async () => {
    const kopru = sahteKopru({ 'gorev.liste': () => ({ gorevler: [] }) });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => {
      olaylar.ekle(olay('gorev.olustu', { gorevId: 'gorev-aaa1', calisanId: 'yazar', durum: 'suruyor' }));
      olaylar.ekle(olay('gorev.olustu', { gorevId: 'gorev-bbb2', calisanId: 'tasarimci', durum: 'suruyor' }));
    });
    await screen.findByLabelText('Görev gorev-aa');
    const kutu = screen.getByRole('searchbox', { name: 'Görevlerde ara' });
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(kutu);
    yaz('Görevlerde ara', 'TASARIMCI');
    expect(screen.queryByLabelText('Görev gorev-aa')).toBeNull();
    expect(screen.getByLabelText('Görev gorev-bb')).toBeTruthy();
    fireEvent.keyDown(kutu, { key: 'Escape' });
    expect((kutu as HTMLInputElement).value).toBe('');
    expect(screen.getByLabelText('Görev gorev-aa')).toBeTruthy();
    yaz('Görevlerde ara', 'zzz');
    expect(screen.getByText('Eşleşen yok', { selector: 'p' })).toBeTruthy();
    // yazı alanındayken `/` odağı çalmaz
    const baska = document.createElement('input');
    document.body.append(baska);
    baska.focus();
    fireEvent.keyDown(baska, { key: '/' });
    expect(document.activeElement).toBe(baska);
    baska.remove();
  });
});

describe('Vadeler', () => {
  const k = (id: string, etiket: string, dilim: VadeKalemi['dilim'], ek: Partial<VadeKalemi> = {}): VadeKalemi => ({
    kaynak: 'customer_service', kaynakId: id, kurum: 'meanval', tur: 'alan_adi', yon: 'yenile', vade: '2026-12-05', kalanGun: 13,
    dilim, sinif: 'is', etiket, ...ek,
  });
  it('dilim süzgeciyle birlikte çalışır; sayaçlar arama sonucuna göre', async () => {
    const s = { toplamKurus: 0, adet: 0 };
    const t = { TRY: s, USD: s, EUR: s, eksikTutarAdedi: 0 };
    const kopru = sahteKopru({
      'vade.liste': () => ({
        isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, toplamlar: { tahsil: t, yenile: t, ode: t }, ipuclari: [],
        kalemler: [k('1', 'Müşteri alan adı', 'gun_8_30', { alanAdi: 'şeker.com' }), k('2', 'Barındırma', 'gun_8_30'), k('3', 'Bakım', 'ileri')],
      }),
    });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });
    await screen.findByText('Barındırma');
    yaz('Vadelerde ara', 'seker');
    expect(screen.queryByText('Barındırma')).toBeNull();
    expect(screen.getByText('Müşteri alan adı')).toBeTruthy();
    yaz('Vadelerde ara', 'bakim barindirma');
    expect((await screen.findAllByText('Eşleşen yok')).length).toBeGreaterThan(0);
    yaz('Vadelerde ara', 'bakım');
    expect(screen.getByText('Bakım')).toBeTruthy();
  });
});

describe('Finans', () => {
  const para = () => ({ TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 });
  const dilim = (d: string) => ({ dilim: d, taksitAdedi: 0, hizmetAdedi: 0, tahsilat: para(), yenileme: para() });
  const taksit = (id: string, musteri: string, etiket: string) => ({
    id, kaynak: 'payment', kurum: MUSTERI_FINANSI_KURUMU, musteriId: musteri, musteriAd: musteri, etiket, vadeTarihi: '2026-11-25',
    kalanGun: 3, dilim: 'gun_1_7', saklananDurum: 'bekliyor', etkinDurum: 'bekliyor', tutarKurus: null, paraBirimi: 'TRY', hizmetId: null,
  });
  it('taksit/hizmet süzülür; genel toplamlar ayrı etiketli kalır', async () => {
    const g = FinansGorunumuSemasi.parse({
      kurum: MUSTERI_FINANSI_KURUMU, durum: 'guncel', elleYenileGerekli: false, eskiVeriEtiketi: null, isGunu: '2026-11-22',
      sonBasariliYenilemeMs: Date.UTC(2026, 10, 22, 9, 0), sunucuZamani: null, hizmetler: [], uyarilar: [], hatalar: [],
      taksitler: [taksit('a', 'Şükrü Ltd', 'Taksit 1'), taksit('b', 'Ayşe AŞ', 'Taksit 2')],
      dilimler: Object.fromEntries(['gecikmis', 'bugun', 'gun_1_7', 'gun_8_30', 'ileri', 'tarih_eksik'].map((d) => [d, dilim(d)])),
      tahsilatToplami: para(), yenilemeToplami: para(),
    });
    ofisIle(createElement(Finans, { aktif: true }), { kopru: sahteKopru({ 'finans.yenile': () => g }) });
    await screen.findByText('Taksit 2');
    yaz('Finansta ara', 'sukru');
    expect(screen.queryByText('Taksit 2')).toBeNull();
    expect(screen.getByText('Taksit 1')).toBeTruthy();
    expect(screen.getByText('Tahsilat (tüm kayıtlar)')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toMatch(/tüm kayıtlar içindir/);
    yaz('Finansta ara', 'yokyok');
    expect(screen.getByText('Eşleşen yok', { selector: 'p' })).toBeTruthy();
  });
});

describe('Hesaplar', () => {
  const kota = (hesapId: string, saglayici: string, etiket: string | null) => ({
    observedAt: 1_800_000_000_000, confidence: 'verified', stale: false, source: 'yokla', hesapId, hesapEtiketi: etiket, saglayici,
    saglik: 'hazir', limitBitis: null, pencereler: [],
  });
  it('etiket/sağlayıcıya göre süzer ve sağlayıcı sayaçları arama sonucuna göre', async () => {
    const kopru = sahteKopru({
      'simdi.durum': () => ({
        observedAt: 1_800_000_000_000, eventCursor: 0, employees: [], applications: [], sessions: [], deployments: [],
        quotas: [kota('claude-ana', 'claude', null), kota('codex-ana', 'codex', null)], kurumKullanimi: [], bekleyenOnay: 0,
      }),
      'hesap.liste': () => ({ hesaplar: [
        { hesapId: 'claude-ana', saglayici: 'claude', etiket: 'Şirket hesabı', varsayilan: true, yonetilen: false, baglanti: null },
        { hesapId: 'codex-ana', saglayici: 'codex', etiket: null, varsayilan: true, yonetilen: false, baglanti: null },
      ] }),
      'sahne.yerlesim': () => ({ kayitModu: false, observedAt: 1, calisiyor: [], girdi: { kurumlar: [], odalar: [], calisanlar: [], projeler: [] } }),
    });
    ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
    await screen.findByRole('heading', { level: 4, name: /Şirket hesabı/ });
    yaz('Hesaplarda ara', 'sirket');
    expect(screen.queryByRole('heading', { level: 4, name: /codex-ana/ })).toBeNull();
    expect(screen.getByRole('heading', { level: 4, name: /Şirket hesabı/ })).toBeTruthy();
    yaz('Hesaplarda ara', 'codex');
    expect(screen.queryByRole('heading', { level: 4, name: /Şirket hesabı/ })).toBeNull();
    yaz('Hesaplarda ara', 'yok');
    expect(screen.getByText('Eşleşen yok', { selector: 'p' })).toBeTruthy();
  });
});

describe('Defter', () => {
  const satir = (id: string, baslik: string, zaman: number): DefterSatiri => ({
    id, kaynak: 'elle', zaman, baslik, revizyon: 1, icerik: { tur: 'not', metin: baslik },
  });
  it('sorgu sunucuya gider (debounce), imleç (zaman,id) çiftiyle devam eder', async () => {
    const proje: PanoProjesi = { id: 'lig', ad: 'Lig', kurumId: 'meanval', durum: 'aktif', yerel: true, repo: null, hassas: false,
      geciciBitis: null, gitYok: true, sonCommit: null, yol: null, klasorDurumu: 'var' };
    const bosEnv = { ogeler: [], toplamSayi: 0, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null,
      kapsamFarki: { hamToplam: 0, tekilToplam: 0, nonForkToplam: 0, forkToplam: 0, ortusmeSayisi: 0, fark: 0, aciklama: 'x' } };
    const kopru = sahteKopru({
      'proje.pano': () => ({ gizli: false, projeler: [proje], kurumlar: [{ id: 'meanval', ad: 'Meanval', renk: null }], ipuclari: [] }),
      'envanter.liste': () => bosEnv,
      'defter.liste': (p) => {
        const q = p as { sorgu?: string; once?: number };
        if (q.sorgu === 'sunucu') return { gizli: false, satirlar: [], panel: null, sonraki: null };
        if (q.once === undefined) return { gizli: false, satirlar: [satir('b', 'Birinci', 500)], panel: null, sonraki: 500, sonrakiId: 'b' };
        return { gizli: false, satirlar: [satir('a', 'İkinci', 500)], panel: null, sonraki: null };
      },
    });
    ofisIle(createElement(Projeler, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Defter' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Daha fazla' }));
    await screen.findAllByText('İkinci');
    const liste = kopru.cagrilar.filter((c) => c.method === 'defter.liste').map((c) => c.params);
    expect(liste).toEqual([{ projeId: 'lig' }, { projeId: 'lig', once: 500, oncekiId: 'b' }]);
    const bolge = screen.getByRole('region', { name: 'Proje defteri' });
    fireEvent.change(within(bolge).getByRole('searchbox', { name: 'Defterde ara' }), { target: { value: ' sunucu ' } });
    await waitFor(() => expect(kopru.cagrilar.at(-1)?.params).toEqual({ projeId: 'lig', sorgu: 'sunucu' }));
    expect((await within(bolge).findAllByText('Eşleşen yok')).length).toBeGreaterThan(0);
  });
});
