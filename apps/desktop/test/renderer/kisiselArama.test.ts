// @vitest-environment jsdom
// C: Kişisel Notlar ve Finans araması — alanlar, "N kayıt gösteriliyor", toplamların tümüne göre kalması, boş durum.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { NotOgesi } from '@ofis/contracts';
import { Notlar } from '../../src/renderer/sekmeler/Kisisel/Notlar.js';
import { KisiselFinans } from '../../src/renderer/sekmeler/Kisisel/KisiselFinans.js';
import {
  donemSatirlari, finansAlanlari, finansSuz, notSuz, paraBirimleriOf, SECIM_YOK, secimGecerli, secimToplami,
} from '../../src/renderer/sekmeler/Kisisel/kisiselArama.js';
import { simdikiAy, type FinansSatiri } from '../../src/renderer/sekmeler/Kisisel/kfinansVeri.js';
import { aramaEslesir } from '../../src/renderer/ortak/arama.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const oge = (id: string, baslik: string, ek: Record<string, unknown> = {}): NotOgesi => ({
  id, kaynak: 'yerel', tur: 'yapilacak', sinif: 'ozel', durum: 'acik', revizyon: 1, vade: null, vadeSaati: null,
  atandi: false, atanabilir: true, baslik: { sinif: 'ozel', deger: baslik }, govde: { sinif: 'ozel', deger: '' }, ...ek,
}) as NotOgesi;

const satir = (id: string, ek: Partial<FinansSatiri> = {}): FinansSatiri => ({
  id, tarih: '2026-11-03', yon: 'gider', tutarKurus: 10000, paraBirimi: 'TRY', odeyenKurum: null, kategori: 'Market',
  karsiTaraf: null, not: null, billId: null, ...ek,
});

const yaz = (ad: string, deger: string) => fireEvent.change(screen.getByRole('searchbox', { name: ad }), { target: { value: deger } });

describe('kisiselArama (saf)', () => {
  it('notlar başlık, gövde ve etiket metnine göre süzülür (aksansız)', () => {
    const l = [
      oge('a', 'Diş randevusu', { govde: { sinif: 'ozel', deger: 'Cuma sabahı' } }),
      oge('b', 'Rapor', { sinif: 'saglik' }),
      oge('c', 'Takvim', { kaynak: 'harici' }),
      oge('d', 'Aranacak', { atandi: true, durum: 'tamam' }),
    ];
    expect(notSuz(l, 'cuma').map((o) => o.id)).toEqual(['a']);
    expect(notSuz(l, 'saglik').map((o) => o.id)).toEqual(['b']);
    expect(notSuz(l, 'harici').map((o) => o.id)).toEqual(['c']);
    expect(notSuz(l, 'calisana tamam').map((o) => o.id)).toEqual(['d']);
    expect(notSuz(l, '')).toBe(l);
  });
  it('finans satırı kategori, karşı taraf, kurum, not ve gelir/gider etiketine göre süzülür', () => {
    const l = [
      satir('1', { karsiTaraf: 'Şok Market', not: 'haftalık' }),
      satir('2', { yon: 'gelir', kategori: 'Maaş', odeyenKurum: 'Meanval' }),
    ];
    expect(finansSuz(l, 'sok').map((s) => s.id)).toEqual(['1']);
    expect(finansSuz(l, 'haftalik').map((s) => s.id)).toEqual(['1']);
    expect(finansSuz(l, 'meanval').map((s) => s.id)).toEqual(['2']);
    expect(finansSuz(l, 'gelir').map((s) => s.id)).toEqual(['2']);
    expect(aramaEslesir('gider market', finansAlanlari(l[0]!))).toBe(true);
  });
});

describe('finans seçimleri (saf)', () => {
  const l = [
    satir('1', { karsiTaraf: 'Şok', tutarKurus: 10050 }),
    satir('2', { kategori: 'Kira', tutarKurus: 20000 }),
    satir('3', { yon: 'gelir', kategori: 'Market', tutarKurus: 5000, paraBirimi: 'USD' }),
    satir('4', { yon: 'gelir', kategori: 'Maaş', tutarKurus: 70000 }),
    satir('5', { kategori: 'Market', paraBirimi: 'USD', tutarKurus: 333 }),
  ];
  it('arama, yön ve kategori kesişir; eski iki argüman aynı kalır', () => {
    expect(finansSuz(l, '')).toBe(l);
    expect(finansSuz(l, '', { yon: 'gider', kategori: 'Market', paraBirimi: '' }).map((s) => s.id)).toEqual(['1', '5']);
    expect(finansSuz(l, 'sok', { yon: 'gider', kategori: 'Market', paraBirimi: '' }).map((s) => s.id)).toEqual(['1']);
    expect(finansSuz(l, 'sok', { yon: 'gelir', kategori: '', paraBirimi: '' })).toEqual([]);
  });
  it('toplam her para birimi için kuruş üzerinden ayrı hesaplanır', () => {
    expect(secimToplami(l)).toEqual([
      { paraBirimi: 'TRY', gelirKurus: 70000, giderKurus: 30050, netKurus: 39950 },
      { paraBirimi: 'USD', gelirKurus: 5000, giderKurus: 333, netKurus: 4667 },
    ]);
    expect(secimToplami([])).toEqual([]);
  });
  it('USD + gider + kategori kesişimi doğru satır ve kuruş toplamı verir; para birimi seçeneği satırlardan gelir', () => {
    expect(paraBirimleriOf(l)).toEqual(['TRY', 'USD']);
    const sec = { yon: 'gider' as const, kategori: 'Market', paraBirimi: 'USD' };
    const g = finansSuz(l, '', sec);
    expect(g.map((s) => s.id)).toEqual(['5']);
    expect(secimToplami(g)).toEqual([{ paraBirimi: 'USD', gelirKurus: 0, giderKurus: 333, netKurus: -333 }]);
    expect(finansSuz(l, 'sok', sec)).toEqual([]);
    expect(secimGecerli(sec, ['Market'], ['TRY'])).toEqual({ yon: 'gider', kategori: 'Market', paraBirimi: '' });
    // 'Tümü' (paraBirimi '') iki birimi ayrı toplar
    expect(secimToplami(finansSuz(l, '', { ...sec, paraBirimi: '' })).map((t) => t.paraBirimi)).toEqual(['TRY', 'USD']);
  });
  it('güvenli tamsayıyı aşan toplam yuvarlanmış gösterilmez', () => {
    const buyuk = [satir('a', { yon: 'gelir', tutarKurus: Number.MAX_SAFE_INTEGER }), satir('b', { yon: 'gelir', tutarKurus: 2 })];
    expect(secimToplami([...buyuk, satir('c', { paraBirimi: 'USD' })]).map((t) => t.paraBirimi)).toEqual(['USD']);
  });
  it('listede olmayan kategori seçimi düşer; dönem dışı satır sayılmaz', () => {
    expect(secimGecerli({ yon: 'gider', kategori: 'Market', paraBirimi: '' }, ['Kira'])).toEqual({ yon: 'gider', kategori: '', paraBirimi: '' });
    expect(secimGecerli({ yon: 'hepsi', kategori: 'Kira', paraBirimi: '' }, ['Kira'])).toEqual({ yon: 'hepsi', kategori: 'Kira', paraBirimi: '' });
    expect(secimGecerli(SECIM_YOK, [])).toBe(SECIM_YOK);
    expect(donemSatirlari([satir('k', { tarih: '2026-11-30' }), satir('a', { tarih: '2026-12-01' })], '2026-12').map((x) => x.id)).toEqual(['a']);
  });
});

describe('Notlar ekranı', () => {
  it('arama açıkken "N kayıt gösteriliyor"; eşleşme yoksa "Eşleşen yok."', async () => {
    const kopru = sahteKopru({ 'not.liste': () => ({ ogeler: [oge('a', 'Süt al'), oge('b', 'Fatura öde')] }) });
    ofisIle(createElement(Notlar, { aktif: true }), { kopru });
    await screen.findByText('Süt al');
    expect(screen.queryByText(/kayıt gösteriliyor/)).toBeNull();
    yaz('Notlarda ara', 'fatura');
    expect(screen.queryByText('Süt al')).toBeNull();
    expect(screen.getByText('1 kayıt gösteriliyor')).toBeTruthy();
    yaz('Notlarda ara', 'zzz');
    expect(screen.getByText('Eşleşen yok.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Aramayı temizle' }));
    expect(screen.getByText('Süt al')).toBeTruthy();
  });
});

/** Sahte liste satırı istenen dönemin ilk gününe düşer; test gerçek takvim ayından bağımsız kalır. */
const donemli = (params: unknown, s: Partial<FinansSatiri> & { id: string }): FinansSatiri =>
  ({ ...satir(s.id), tarih: (params as { baslangic: string }).baslangic, ...s });
const finansKopru = (liste: (params: unknown) => unknown) => sahteKopru({
  'kfinans.liste': liste,
  'kfinans.sil': () => ({ sinif: 'finans', deger: true }),
  'kfinans.toplam': () => ({ sinif: 'finans', deger: [] }),
  'kfinans.rapor': () => ({ sinif: 'finans', deger: { ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 0, paraBirimleri: [] } }),
});

describe('Kişisel Finans ekranı', () => {
  it('seçili kategorinin son hareketi silinince görünmez süzgeç kalmaz', async () => {
    let satirlar = [{ id: 'm1', kategori: 'Market' }, { id: 'r1', kategori: 'Kira' }];
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru: finansKopru((p) => ({ sinif: 'finans', deger: satirlar.map((x) => donemli(p, x)) })) });
    await screen.findByRole('cell', { name: 'Kira' });
    fireEvent.change(screen.getByRole('combobox', { name: /Kategoriye göre/ }), { target: { value: 'Market' } });
    expect(screen.queryByRole('cell', { name: 'Kira' })).toBeNull();
    satirlar = satirlar.filter((x) => x.id !== 'm1');
    fireEvent.click(screen.getByRole('button', { name: 'Market hareketini sil' }));
    fireEvent.click(screen.getByRole('button', { name: 'Silmeyi onayla' }));
    await screen.findByRole('cell', { name: 'Kira' });
    expect(screen.queryByText('Eşleşen yok.')).toBeNull();
    expect((screen.getByRole('combobox', { name: /Kategoriye göre/ }) as HTMLSelectElement).value).toBe('');
  });

  it('dönem değişip liste alınamazsa önceki ayın satırları süzülen toplama girmez', async () => {
    const kopru = finansKopru((p) => {
      if ((p as { baslangic: string }).baslangic.startsWith('2026-12')) throw new SahteHata('ic_hata', 'okunamadı');
      return { sinif: 'finans', deger: [donemli(p, { id: 'k1', karsiTaraf: 'Şok' })] };
    });
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru });
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-11' } });
    await screen.findByRole('cell', { name: 'Şok' });
    yaz('Kişisel finansta ara', 'sok');
    expect(screen.getByText(/1 kayıt gösteriliyor/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-12' } });
    await screen.findByRole('alert');
    expect(screen.queryByRole('cell', { name: 'Şok' })).toBeNull();
    expect(screen.queryByText(/kayıt gösteriliyor/)).toBeNull();
    expect(screen.queryByRole('list', { name: 'Süzülen kayıtların toplamı' })).toBeNull();
  });

  it('geciken ay yanıtı ve hata yeni ayda görünmez; ters sırada biten istek yeni ayı ezmez', async () => {
    let birakKasim: () => void = () => undefined;
    const kasim = new Promise<void>((r) => { birakKasim = r; });
    const kopru = finansKopru(async (p) => {
      const b = (p as { baslangic: string }).baslangic;
      if (b.startsWith('2026-11')) { await kasim; return { sinif: 'finans', deger: [donemli(p, { id: 'e1', kategori: 'EskiAy' })] }; }
      return { sinif: 'finans', deger: [donemli(p, { id: 'y1', kategori: 'YeniAy' })] };
    });
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru });
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-11' } });
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-12' } });
    await screen.findByRole('cell', { name: 'YeniAy' });
    birakKasim();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('cell', { name: 'EskiAy' })).toBeNull();
    expect(screen.getByRole('cell', { name: 'YeniAy' })).toBeTruthy();
  });

  it('yeni ayın ilk çiziminde önceki ayın hatası kalmaz', async () => {
    const kopru = finansKopru((p) => {
      if ((p as { baslangic: string }).baslangic.startsWith('2026-11')) throw new SahteHata('ic_hata', 'okunamadı');
      return new Promise(() => undefined);
    });
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru });
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-11' } });
    await screen.findByRole('alert');
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-12' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('çoklu para biriminde seçenek çıkar, USD+gider seçimi süzer, ay değişince seçim temizlenir', async () => {
    const kopru = sahteKopru({
      'kfinans.liste': (p) => ({ sinif: 'finans', deger: [
        donemli(p, { id: 't1', paraBirimi: 'TRY', tutarKurus: 10000 }),
        donemli(p, { id: 'u1', paraBirimi: 'USD', tutarKurus: 333, kategori: 'Market', karsiTaraf: 'Amazon' }),
      ] }),
      'kfinans.toplam': () => ({ sinif: 'finans', deger: [{ paraBirimi: 'TRY', gelir: 0, gider: 10000 }, { paraBirimi: 'USD', gelir: 0, gider: 333 }] }),
      'kfinans.rapor': () => ({ sinif: 'finans', deger: { ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 0, paraBirimleri: [] } }),
    });
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru });
    // Başlangıç ayı gerçek takvimden gelir; 2026-12'ye geçiş her zaman bir değişiklik olsun.
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-11' } });
    await screen.findByRole('cell', { name: 'Amazon' });
    const toplamMetni = screen.getByRole('region', { name: 'Dönem toplamı' }).textContent;
    const pb = () => screen.getByRole('combobox', { name: /Para birimine göre/ }) as HTMLSelectElement;
    fireEvent.change(pb(), { target: { value: 'USD' } });
    expect(screen.queryByRole('cell', { name: 'Amazon' })).toBeTruthy();
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(screen.getByRole('list', { name: 'Süzülen kayıtların toplamı' }).textContent).toContain('USD');
    expect(screen.getByRole('region', { name: 'Dönem toplamı' }).textContent).toBe(toplamMetni);
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-12' } });
    await screen.findByRole('cell', { name: 'Amazon' });
    expect(pb().value).toBe('');
  });

  it('silinen para biriminin seçimi saklanmaz; aynı birim yeniden gelince süzgeç kendiliğinden dönmez', async () => {
    let satirlar: (Partial<FinansSatiri> & { id: string })[] = [
      { id: 't1', kategori: 'Kira' }, { id: 't2', kategori: 'Fatura' }, { id: 'u1', kategori: 'Yazilim', paraBirimi: 'USD' },
    ];
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru: finansKopru((p) => ({ sinif: 'finans', deger: satirlar.map((x) => donemli(p, x)) })) });
    await screen.findByRole('cell', { name: 'Yazilim' });
    fireEvent.change(screen.getByRole('combobox', { name: /Para birimine göre/ }), { target: { value: 'USD' } });
    expect(screen.queryByRole('cell', { name: 'Kira' })).toBeNull();
    satirlar = satirlar.filter((x) => x.id !== 'u1');
    fireEvent.click(screen.getByRole('button', { name: 'Yazilim hareketini sil' }));
    fireEvent.click(screen.getByRole('button', { name: 'Silmeyi onayla' }));
    await screen.findByRole('cell', { name: 'Kira' });
    satirlar = [{ id: 't1', kategori: 'Kira' }, { id: 'u2', kategori: 'Bulut', paraBirimi: 'USD' }];
    fireEvent.click(screen.getByRole('button', { name: 'Fatura hareketini sil' }));
    fireEvent.click(screen.getByRole('button', { name: 'Silmeyi onayla' }));
    await screen.findByRole('cell', { name: 'Bulut' });
    expect(screen.getByRole('cell', { name: 'Kira' })).toBeTruthy();
    expect((screen.getByRole('combobox', { name: /Para birimine göre/ }) as HTMLSelectElement).value).toBe('');
  });

  it('ay değişince önceki dönem toplamı kalkar; toplam beklenirken ve alınamazken "hareket yok" denmez', async () => {
    let birakAralik: () => void = () => undefined;
    const aralik = new Promise<void>((r) => { birakAralik = r; });
    const kopru = sahteKopru({
      'kfinans.liste': (p) => ({ sinif: 'finans', deger: [donemli(p, { id: 'k1', karsiTaraf: 'Şok' })] }),
      'kfinans.toplam': async (p) => {
        const b = (p as { baslangic: string }).baslangic;
        if (b.startsWith('2026-12')) { await aralik; throw new SahteHata('ic_hata', 'okunamadı'); }
        return { sinif: 'finans', deger: [{ paraBirimi: 'EUR', gelir: 0, gider: 777 }] };
      },
      'kfinans.rapor': () => ({ sinif: 'finans', deger: { ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 0, paraBirimleri: [] } }),
    });
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru });
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-11' } });
    const bolge = () => screen.getByRole('region', { name: 'Dönem toplamı' });
    await screen.findByText(/^EUR:/);
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: '2026-12' } });
    await screen.findByRole('cell', { name: 'Şok' });
    expect(bolge().textContent).not.toContain('EUR');
    expect(bolge().textContent).toContain('Toplam yükleniyor…');
    expect(bolge().textContent).not.toContain('Bu dönemde hareket yok.');
    birakAralik();
    await screen.findByRole('alert');
    expect(bolge().textContent).toContain('Toplam alınamadı');
    expect(bolge().textContent).not.toContain('Bu dönemde hareket yok.');
  });

  it('satırlar süzülür, toplam tümüne göre kalır, sayaç yazılır', async () => {
    const kopru = sahteKopru({
      'kfinans.liste': (p) => ({ sinif: 'finans', deger: [
        { id: 'k1', tarih: (p as { baslangic: string }).baslangic, yon: 'gider', tutarKurus: 10000, paraBirimi: 'TRY', odeyenKurum: null, kategori: 'Market', karsiTaraf: 'Şok', not: null, billId: null },
        { id: 'k2', tarih: (p as { baslangic: string }).baslangic, yon: 'gelir', tutarKurus: 50000, paraBirimi: 'TRY', odeyenKurum: 'Meanval', kategori: 'Maaş', karsiTaraf: null, not: null, billId: null },
      ] }),
      'kfinans.toplam': () => ({ sinif: 'finans', deger: [{ paraBirimi: 'TRY', gelir: 50000, gider: 10000 }] }),
      'kfinans.rapor': () => ({ sinif: 'finans', deger: { ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 0, paraBirimleri: [] } }),
    });
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru });
    await screen.findByRole('cell', { name: 'Maaş' });
    const toplamMetni = screen.getByRole('region', { name: 'Dönem toplamı' }).textContent;
    yaz('Kişisel finansta ara', 'sok');
    expect(screen.queryByRole('cell', { name: 'Maaş' })).toBeNull();
    expect(screen.getByText(/1 kayıt gösteriliyor/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Dönem toplamı' }).textContent).toBe(toplamMetni);
    yaz('Kişisel finansta ara', 'yokyok');
    expect(screen.getByText('Eşleşen yok.')).toBeTruthy();
  });
});

describe('Kişisel Finans silme onayı', () => {
  const M1 = '11111111-1111-4111-8111-111111111111';
  const R1 = '22222222-2222-4222-8222-222222222222';
  // Gerçek kfinans.sil gibi: UUID ister, `{silindi}` döndürür; silinen satır listeden düşer.
  const kur = (sil?: (p: unknown) => unknown, liste?: (p: unknown, silinen: ReadonlySet<string>) => unknown) => {
    const silinen = new Set<string>();
    const kopru = sahteKopru({
      'kfinans.liste': (p) => liste?.(p, silinen) ?? ({ sinif: 'finans', deger: [donemli(p, { id: M1, kategori: 'Market' }), donemli(p, { id: R1, kategori: 'Kira' })].filter((x) => !silinen.has(x.id)) }),
      'kfinans.sil': async (p) => {
        const { id } = p as { id: string };
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id)) throw new SahteHata('gecersiz_istek', 'kimlik geçersiz');
        if (sil !== undefined) await sil(p);
        silinen.add(id);
        return { sinif: 'finans', deger: { silindi: true } };
      },
      'kfinans.toplam': () => ({ sinif: 'finans', deger: [] }),
      'kfinans.rapor': () => ({ sinif: 'finans', deger: { ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 0, paraBirimleri: [] } }),
    });
    ofisIle(createElement(KisiselFinans, { aktif: true }), { kopru });
    return kopru;
  };
  const silCagrilari = (k: { cagrilar: { method: string; params: unknown }[] }) => k.cagrilar.filter((c) => c.method === 'kfinans.sil');
  // Başlangıç dönemi gerçek takvim ayı: geçiş her ay farklı bir döneme yapılır.
  const baskaAy = () => (simdikiAy() === '2026-12' ? '2027-01' : '2026-12');

  it('ilk tık ve vazgeç host çağırmaz; onay düğmeleri açılıp kapanır', async () => {
    const k = kur();
    await screen.findByRole('cell', { name: 'Market' });
    fireEvent.click(screen.getByRole('button', { name: 'Market hareketini sil' }));
    expect(screen.getAllByRole('button', { name: 'Silmeyi onayla' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(screen.queryByRole('button', { name: 'Silmeyi onayla' })).toBeNull();
    expect(silCagrilari(k)).toHaveLength(0);
  });

  it('çift onay yalnız seçilen id ile tek çağrı yapar; satır listeden düşer', async () => {
    const k = kur();
    await screen.findByRole('cell', { name: 'Kira' });
    fireEvent.click(screen.getByRole('button', { name: 'Kira hareketini sil' }));
    const onay = screen.getByRole('button', { name: 'Silmeyi onayla' });
    fireEvent.click(onay);
    fireEvent.click(onay);
    await waitFor(() => expect(screen.queryByRole('cell', { name: 'Kira' })).toBeNull());
    expect(screen.getByRole('cell', { name: 'Market' })).toBeTruthy();
    expect(silCagrilari(k)).toEqual([{ method: 'kfinans.sil', params: { id: R1 } }]);
  });

  it('başarılı silmeden sonra liste yenilemesi hata verse de silinen satır yeniden işlenemez', async () => {
    let sonra = false;
    const k = kur(() => { sonra = true; }, (p) => {
      if (sonra) throw new SahteHata('ic_hata', 'liste alınamadı');
      return { sinif: 'finans', deger: [donemli(p, { id: M1, kategori: 'Market' }), donemli(p, { id: R1, kategori: 'Kira' })] };
    });
    await screen.findByRole('cell', { name: 'Kira' });
    fireEvent.click(screen.getByRole('button', { name: 'Kira hareketini sil' }));
    fireEvent.click(screen.getByRole('button', { name: 'Silmeyi onayla' }));
    await waitFor(() => expect(screen.queryByRole('cell', { name: 'Kira' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Kira hareketini düzenle' })).toBeNull();
    expect(silCagrilari(k)).toHaveLength(1);
  });

  it('dönem değişince bekleyen onay kapanır', async () => {
    const k = kur();
    await screen.findByRole('cell', { name: 'Market' });
    fireEvent.click(screen.getByRole('button', { name: 'Market hareketini sil' }));
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: baskaAy() } });
    expect((screen.getByLabelText(/^Dönem:/) as HTMLInputElement).value).toBe(baskaAy());
    await screen.findByRole('cell', { name: 'Market' });
    expect(screen.queryByRole('button', { name: 'Silmeyi onayla' })).toBeNull();
    expect(silCagrilari(k)).toHaveLength(0);
  });

  it('dönem değiştikten sonra gelen silme hatası yeni dönemde gösterilmez', async () => {
    let reddet: (e: Error) => void = () => undefined;
    kur(() => new Promise<void>((_, r) => { reddet = r; }));
    await screen.findByRole('cell', { name: 'Market' });
    fireEvent.click(screen.getByRole('button', { name: 'Market hareketini sil' }));
    fireEvent.click(screen.getByRole('button', { name: 'Silmeyi onayla' }));
    fireEvent.change(screen.getByLabelText(/^Dönem:/), { target: { value: baskaAy() } });
    reddet(new SahteHata('ic_hata', 'yazılamadı'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Market hareketini sil' }).hasAttribute('disabled')).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('RPC hatasında alert gösterilir ve yeniden denenebilir', async () => {
    let deneme = 0;
    const k = kur(() => { deneme += 1; if (deneme === 1) throw new SahteHata('ic_hata', 'yazılamadı'); });
    await screen.findByRole('cell', { name: 'Market' });
    fireEvent.click(screen.getByRole('button', { name: 'Market hareketini sil' }));
    fireEvent.click(screen.getByRole('button', { name: 'Silmeyi onayla' }));
    const uyari = await screen.findByRole('alert');
    expect(uyari.textContent).toContain('yazılamadı');
    fireEvent.click(await screen.findByRole('button', { name: 'Silmeyi onayla' }));
    await waitFor(() => expect(screen.queryByRole('cell', { name: 'Market' })).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(silCagrilari(k)).toHaveLength(2);
  });
});
