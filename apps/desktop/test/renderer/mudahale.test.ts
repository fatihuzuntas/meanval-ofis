// @vitest-environment jsdom
// Süren göreve müdahale: ara mesaj, durdur ve yönlendir, model/effort seçici, bilgi sayaçları.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { GorevKarti } from '../../src/renderer/sekmeler/gorev/GorevKarti.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { ofisIle, SahteHata, sahteKopru, type Isleyici } from './yardimci.js';

afterEach(cleanup);

const o = (id: number, type: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  ({ id, ts: 1000 + id, type, gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
const suren = (provider = 'claude'): KayitliOlay[] => [
  o(1, 'gorev.olustu'), o(2, 'gorev.basladi'), o(3, 'adim.basladi', { adimId: 'a1', provider }),
];
const bitmis = (): KayitliOlay[] => [...suren(), o(4, 'adim.bitti', { adimId: 'a1' }), o(5, 'gorev.bitti')];
const kadro = () => ({
  calisanlar: [{ id: 'c1', takmaAd: 'c1', saglayici: 'claude', hesapId: 'h1', tur: 'rol' }],
  hesaplar: [{ id: 'h1', takmaAd: 'h1', saglayici: 'claude', modeller: [{ deger: 'm-a', ad: 'A', effortlar: ['low', 'high'] }] }],
});

function kart(liste: KayitliOlay[], isleyiciler: Record<string, Isleyici> = {}, kayitModu = false) {
  const [g] = gorevKayitlari(liste);
  const kopru = sahteKopru(isleyiciler);
  ofisIle(createElement(GorevKarti, { g: g! }), { kopru, ...(kayitModu ? { kayitModu } : {}) });
  return { kopru };
}
const cagri = (k: ReturnType<typeof sahteKopru>, m: string) => k.cagrilar.filter((c) => c.method === m);
const yaz = (v: string) => fireEvent.change(screen.getByLabelText('Süren işe mesaj'), { target: { value: v } });

describe('MudahaleKutusu', () => {
  it('süren Claude koşusunda ara mesaj gorev.mesaj çağırır', async () => {
    const { kopru } = kart(suren(), { 'gorev.mesaj': () => ({ gorevId: 'g1', kosuId: 'r1', iletildi: true }) });
    yaz('  testleri de çalıştır ');
    fireEvent.click(screen.getByRole('button', { name: 'Ara mesaj gönder' }));
    expect(await screen.findByText('Ara mesaj iletildi; iş durmadan sürüyor.')).toBeTruthy();
    expect(cagri(kopru, 'gorev.mesaj')[0]?.params).toEqual({ gorevId: 'g1', kosuId: 'r1', mesaj: 'testleri de çalıştır' });
    expect((screen.getByLabelText('Süren işe mesaj') as HTMLTextAreaElement).value).toBe('');
  });

  it('Codex koşusunda ve kayıt modunda ara mesaj düğmesi yok; yönlendir var', () => {
    kart(suren('codex'));
    expect(screen.queryByRole('button', { name: 'Ara mesaj gönder' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Durdur ve yönlendir' })).toBeTruthy();
    cleanup();
    kart(suren(), {}, true);
    expect(screen.queryByRole('button', { name: 'Ara mesaj gönder' })).toBeNull();
  });

  it('Durdur ve yönlendir seçimsiz model/effort göndermez', async () => {
    const { kopru } = kart(suren('agy'), {
      'gorev.yonlendir': () => ({ gorevId: 'g1', kosuId: 'r2', oncekiKosuId: 'r1', durum: 'kuyrukta', yol: 'yeni_kosu' }),
    });
    yaz('yön değiştir');
    fireEvent.click(screen.getByRole('button', { name: 'Durdur ve yönlendir' }));
    expect(await screen.findByText('Koşu durduruldu; mesajınla aynı konuşmadan sürüyor.')).toBeTruthy();
    expect(cagri(kopru, 'gorev.yonlendir')[0]?.params).toEqual({ gorevId: 'g1', kosuId: 'r1', mesaj: 'yön değiştir' });
    expect(cagri(kopru, 'calisan.liste')).toHaveLength(0);
  });

  it('ofis_dur yanıtında onay kutusu çıkar, onayda yineDeCalistir gider', async () => {
    let n = 0;
    const { kopru } = kart(suren(), {
      'gorev.yonlendir': () => {
        n += 1;
        if (n === 1) throw new SahteHata('ofis_dur', 'Eşik üstünde');
        return { gorevId: 'g1', kosuId: 'r1', oncekiKosuId: null, durum: 'calisiyor', yol: 'canli' };
      },
    });
    yaz('devam');
    fireEvent.click(screen.getByRole('button', { name: 'Durdur ve yönlendir' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yine de çalıştır' }));
    expect(await screen.findByText('Tur kesildi; yönlendirme aynı oturuma iletildi.')).toBeTruthy();
    expect(cagri(kopru, 'gorev.yonlendir')[1]?.params).toMatchObject({ yineDeCalistir: true });
  });

  it.each([
    ['mesaj_desteklenmiyor', /Durdur ve yönlendir"i kullan/],
    ['kosu_aktif_degil', /Koşu bitti; aşağıdan yanıt yaz/],
    ['kosu_mesgul', /birazdan yeniden dene/],
  ])('%s yönlendirici metinle role=alert', async (kod, desen) => {
    kart(suren(), { 'gorev.mesaj': () => { throw new SahteHata(kod, 'host'); } });
    yaz('x');
    fireEvent.click(screen.getByRole('button', { name: 'Ara mesaj gönder' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(desen);
  });

  it('mesaj_desteklenmiyor sonrası bu koşuda ara mesaj düğmesi gizlenir', async () => {
    kart(suren(), { 'gorev.mesaj': () => { throw new SahteHata('mesaj_desteklenmiyor', 'host'); } });
    yaz('x');
    fireEvent.click(screen.getByRole('button', { name: 'Ara mesaj gönder' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Ara mesaj gönder' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Durdur ve yönlendir' })).toBeTruthy();
  });

  it('bitmiş görevde müdahale yok, süren görevde yanıt kutusu yok', () => {
    kart(bitmis());
    expect(screen.queryByLabelText('Süren işe mesaj')).toBeNull();
    expect(screen.getByLabelText(/Yanıt yaz/)).toBeTruthy();
    cleanup();
    kart(suren());
    expect(screen.queryByLabelText(/Yanıt yaz/)).toBeNull();
  });
});

describe('ModelEffortSecimi', () => {
  it('kapalıyken RPC yok; açılınca calisan.liste bir kez, desteklenmeyen effort pasif', async () => {
    const { kopru } = kart(suren(), { 'calisan.liste': kadro });
    expect(cagri(kopru, 'calisan.liste')).toHaveLength(0);
    const ozet = screen.getByText('Model / düşünme değiştir');
    const ayrinti = ozet.closest('details')!;
    ayrinti.open = true;
    fireEvent(ayrinti, new Event('toggle'));
    ayrinti.open = false;
    fireEvent(ayrinti, new Event('toggle'));
    ayrinti.open = true;
    fireEvent(ayrinti, new Event('toggle'));
    await waitFor(() => expect(document.querySelector('datalist option')).not.toBeNull());
    expect(cagri(kopru, 'calisan.liste')).toHaveLength(1);
    fireEvent.change(screen.getByPlaceholderText('boş = değişmez'), { target: { value: 'm-a' } });
    expect((screen.getByRole('option', { name: 'Orta' }) as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByRole('option', { name: 'Yüksek' }) as HTMLOptionElement).disabled).toBe(false);
  });

  it('yanıtta seçim yokken params değişmez, seçim varsa model/effort girer', async () => {
    const { kopru } = kart(bitmis(), { 'gorev.yanitla': () => ({ ok: true }) });
    const alan = screen.getByLabelText(/Yanıt yaz/);
    fireEvent.change(alan, { target: { value: 'devam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gönder, devam etsin' }));
    await waitFor(() => expect(cagri(kopru, 'gorev.yanitla')).toHaveLength(1));
    expect(cagri(kopru, 'gorev.yanitla')[0]?.params).toEqual({ gorevId: 'g1', mesaj: 'devam' });
    fireEvent.change(alan, { target: { value: 'devam 2' } });
    fireEvent.change(screen.getByPlaceholderText('boş = değişmez'), { target: { value: 'm-b' } });
    fireEvent.change(screen.getByLabelText('Düşünme'), { target: { value: 'high' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gönder, devam etsin' }));
    await waitFor(() => expect(cagri(kopru, 'gorev.yanitla')).toHaveLength(2));
    expect(cagri(kopru, 'gorev.yanitla')[1]?.params).toEqual({ gorevId: 'g1', mesaj: 'devam 2', model: 'm-b', effort: 'high' });
  });
});

describe('bilgi olayları', () => {
  it('mesaj ve kesildi olayları sayıyla görünür', () => {
    kart([...suren(), o(4, 'bilgi', { tur: 'mesaj' }), o(5, 'bilgi', { tur: 'mesaj' }), o(6, 'bilgi', { tur: 'kesildi' })]);
    expect(screen.getByText('Ara mesaj iletildi (2)')).toBeTruthy();
    expect(screen.getByText('Tur kesildi (1)')).toBeTruthy();
  });
});
