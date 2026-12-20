// @vitest-environment jsdom
// Görev akışı inceleme düzeltmeleri: sonradan hassaslaşan görev, boş sayfa imleci, geçici hata, mod geçişi karesi.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { uzlastirmaYukle } from '../../src/renderer/durum/uzlastirma.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { akisGecmisiniCek } from '../../src/renderer/sekmeler/gorev/akisGecmisi.js';
import { akisSatirlari } from '../../src/renderer/sekmeler/gorev/akisSatirlari.js';
import { GorevKarti } from '../../src/renderer/sekmeler/gorev/GorevKarti.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { SahteHata, sahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const ofis = (id: number, type: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  ({ id, ts: 1000 + id, type, gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
const kosu = (id: number, type: string, ek: Record<string, unknown> = {}, runId = 'r1'): KayitliOlay =>
  ({ id, ts: 1000 + id, type, provider: 'claude', accountId: 'h1', runId, seq: id, ...ek }) as unknown as KayitliOlay;
const metin = (id: number, text: string, runId = 'r1') => kosu(id, 'text', { text }, runId);

describe('sonradan hassaslaşan görev (1)', () => {
  it('hassas işaretli olay görülünce eski olaylar da içeriksiz çizilir', () => {
    const satirlar = akisSatirlari([
      metin(1, 'ESKİ METİN'),
      kosu(2, 'tool_use', { phase: 'start', kind: 'read', ad: 'Read', ozet: 'ESKİ ÖZET', araId: 't1' }),
      kosu(3, 'done', { rapor: 'ESKİ RAPOR', soru: { sorular: [{ soru: 'ESKİ SORU', coklu: false, secenekler: [{ etiket: 'A' }] }] } }),
      kosu(4, 'started', { hassas: true }, 'r2'),
    ]);
    expect(JSON.stringify(satirlar)).not.toMatch(/ESKİ/);
    expect(satirlar.some((s) => s.tur === 'metin' || s.tur === 'dusunce' || s.tur === 'soru')).toBe(false);
    expect(satirlar.find((s) => s.tur === 'arac')).toMatchObject({ ad: '', ozet: '' });
  });

  it('kartta hassasiyet değişince yüklü geçmiş atılır ve canlı eski metin gizlenir', async () => {
    const kopru = sahteKopru({ 'gorev.akis': () => ({ olaylar: [metin(1, 'ESKİ GEÇMİŞ')], dahaVar: false }) });
    const istemci = new RpcIstemcisi(kopru);
    const depo = new OlayDeposu();
    for (const o of [ofis(1, 'gorev.olustu'), ofis(2, 'adim.basladi', { adimId: 'a1' }), metin(3, 'ESKİ CANLI')]) depo.ekle(o);
    const baglam: OfisBaglami = {
      istemci, olaylar: depo, kayitModu: false, kurum: TUMU, kurumlar: kurumListesi(new Map()),
      secKurum: () => undefined, kurumBildir: () => undefined,
    };
    const ciz = () => createElement(OfisBaglamiNesnesi.Provider, { value: baglam }, createElement(GorevKarti, { g: { ...gorevKayitlari(depo.olaylar)[0]!, hassasiyet: 'is' } }));
    const r = render(ciz());
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster' }));
    expect(await screen.findByText('ESKİ GEÇMİŞ')).toBeTruthy();
    expect(screen.getByText('ESKİ CANLI')).toBeTruthy();
    act(() => {
      depo.ekle(ofis(9, 'adim.basladi', { adimId: 'a2', runId: 'r2' }));
      depo.ekle(kosu(10, 'started', { hassas: true }, 'r2'));
    });
    r.rerender(ciz());
    expect(screen.queryByText('ESKİ GEÇMİŞ')).toBeNull();
    expect(screen.queryByText('ESKİ CANLI')).toBeNull();
  });
});

/** `gorev.liste` kalemi: görevin host'taki güncel hassasiyeti. */
const isGorevi = (gorevId: string, sensitivity = 'is') => ({
  gorevId, calisanId: 'c1', projeId: null, durum: 'bitti', neden: null, ts: 1, sonRunId: 'r1', atifSayisi: 0,
  planOzeti: null, bekleme: null, sensitivity,
});

describe('güncel hassasiyet işaretli olay olmadan (1b)', () => {
  function kur(snapshot: 'is' | 'ozel' | null, liste: () => unknown) {
    const kopru = sahteKopru({
      'gorev.akis': () => ({ olaylar: [metin(1, 'ESKİ GEÇMİŞ')], dahaVar: false }),
      'gorev.liste': liste,
    });
    const istemci = new RpcIstemcisi(kopru);
    const depo = new OlayDeposu();
    for (const o of [ofis(1, 'gorev.olustu'), ofis(2, 'adim.basladi', { adimId: 'a1' }), metin(3, 'ESKİ CANLI'), ofis(4, 'gorev.bitti')]) depo.ekle(o);
    const baglam: OfisBaglami = {
      istemci, olaylar: depo, kayitModu: false, kurum: TUMU, kurumlar: kurumListesi(new Map()),
      secKurum: () => undefined, kurumBildir: () => undefined,
    };
    const ciz = () => createElement(OfisBaglamiNesnesi.Provider, { value: baglam },
      createElement(GorevKarti, { g: { ...gorevKayitlari(depo.olaylar)[0]!, hassasiyet: snapshot } }));
    const r = render(ciz());
    return { depo, kopru, yeniden: () => r.rerender(ciz()) };
  }

  it('ekli yanıtla ozel olan, koşusu henüz başlamamış görevde eski metin ve geçmiş gizlenir', async () => {
    let hassasiyet = 'is';
    const { depo, yeniden } = kur('is', () => ({ gorevler: [isGorevi('g1', hassasiyet)] }));
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster' }));
    expect(await screen.findByText('ESKİ GEÇMİŞ')).toBeTruthy();
    expect(screen.getByText('ESKİ CANLI')).toBeTruthy();
    // Ekli yanıt: host görevi olaysız ozel yapar; yeni koşu kuyrukta, hassas işaretli olay yok.
    hassasiyet = 'ozel';
    act(() => {
      depo.ekle(ofis(9, 'gorev.basladi', { durum: 'suruyor' }));
      depo.ekle(ofis(10, 'adim.kuyrukta', { adimId: 'a1', runId: 'r2', sira: 1 }));
    });
    yeniden();
    await waitFor(() => expect(screen.queryByText('ESKİ CANLI')).toBeNull());
    expect(screen.queryByText('ESKİ GEÇMİŞ')).toBeNull();
  });

  it('görüntüde ozel görünen görev (yeniden açılış) ilk karede içeriksiz', () => {
    const { kopru } = kur('ozel', () => new Promise(() => undefined));
    expect(screen.queryByText('ESKİ CANLI')).toBeNull();
    expect(kopru.cagrilar.some((c) => c.method === 'gorev.liste')).toBe(true);
  });

  it('hassasiyet bilinmiyorsa (liste hatası, görüntüde yok) içerik gösterilmez', async () => {
    const { kopru } = kur(null, () => { throw new SahteHata('ic_hata', 'yok'); });
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'gorev.liste')).toBe(true));
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText('ESKİ CANLI')).toBeNull();
  });

  it('gorev.liste hassasiyeti görüntüden görev kaydına taşınır', async () => {
    const kopru = sahteKopru({ 'gorev.liste': () => ({ gorevler: [isGorevi('g1', 'ozel'), { ...isGorevi('g2'), sensitivity: 'bilinmez' }] }) });
    const uz = await uzlastirmaYukle(new RpcIstemcisi(kopru), 0);
    const kayitlar = gorevKayitlari([], uz);
    expect(kayitlar.find((k) => k.gorevId === 'g1')?.hassasiyet).toBe('ozel');
    expect(kayitlar.find((k) => k.gorevId === 'g2')?.hassasiyet).toBeNull();
  });

  it('host is derse içerik görünür', async () => {
    kur(null, () => ({ gorevler: [isGorevi('g1')] }));
    expect(await screen.findByText('ESKİ CANLI')).toBeTruthy();
  });
});

describe('boş sayfa imleci (2)', () => {
  it('sığmayan olaylarla boş sayfa sonrakiOnceId ile sürer', async () => {
    const kopru = sahteKopru({
      'gorev.akis': (p) => ((p as { onceId?: number }).onceId === undefined
        ? { olaylar: [], dahaVar: true, sonrakiOnceId: 5 }
        : { olaylar: [metin(1, 'a')], dahaVar: false }),
    });
    const s = await akisGecmisiniCek(new RpcIstemcisi(kopru), 'g1');
    expect(s?.ok && s.veri.map((o) => o.id)).toEqual([1]);
    expect(kopru.cagrilar.map((c) => (c.params as { onceId?: number }).onceId)).toEqual([undefined, 5]);
  });

  it('imleç ilerlemiyorsa döngü durur', async () => {
    const kopru = sahteKopru({ 'gorev.akis': () => ({ olaylar: [], dahaVar: true, sonrakiOnceId: 5 }) });
    const s = await akisGecmisiniCek(new RpcIstemcisi(kopru), 'g1');
    expect(s?.ok && s.veri).toEqual([]);
    expect(kopru.cagrilar.length).toBeLessThanOrEqual(2);
  });
});

describe('geçici hata (4)', () => {
  const hata = (id: number, kurtarilabilir: boolean) => kosu(id, 'error', { mesaj: '', kurtarilabilir, kod: 'yeniden_baglaniyor' });

  it('içeriksiz kurtarılabilir hata koşu sonu değil, içeriksiz uyarı', () => {
    const satirlar = akisSatirlari([kosu(1, 'started'), hata(2, true)]);
    expect(satirlar.at(-1)).toMatchObject({ tur: 'not', seviye: 'uyari', metin: '' });
    expect(satirlar.some((s) => s.tur === 'kosu' && s.olay === 'hata')).toBe(false);
  });

  it('kurtarılamaz içeriksiz hata koşu hata satırı; kayıt modu davranışı aynı', () => {
    expect(akisSatirlari([hata(2, false)]).at(-1)).toMatchObject({ tur: 'kosu', olay: 'hata' });
    expect(akisSatirlari([hata(2, true)], { kayitModu: true }).at(-1)).toMatchObject({ tur: 'kosu', olay: 'hata', metin: '' });
  });
});

describe('mod geçişi karesi (5)', () => {
  it('kayıt modu açılınca akış metni doğrulanmamış revizyonla bir kare bile DOM\'a girmez', async () => {
    const durum = { kayitModu: false };
    const kopru = sahteKopru({
      'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: durum.kayitModu }),
      'kurum.eslemeKartlari': () => [],
      'gorev.liste': () => ({ gorevler: [isGorevi('g1')] }),
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    render(createElement(Uygulama));
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    act(() => {
      for (const o of [ofis(1, 'gorev.olustu'), ofis(2, 'adim.basladi', { adimId: 'a1' }), metin(3, 'GİZLİ AKIŞ METNİ')]) kopru.olayGonder(o);
    });
    sekmeyeGit('Görevler');
    const gorevPaneli = document.getElementById('panel-gorevler') as HTMLElement;
    await waitFor(() => expect(gorevPaneli.textContent).toContain('GİZLİ AKIŞ METNİ'));

    // Yalnız Görevler paneline eklenen düğümler (Canlı akış ve rapor gibi diğerleri bu düzeltmenin kapsamı dışında).
    const eklenen: string[] = [];
    const topla = (kayitlar: MutationRecord[]) => {
      for (const k of kayitlar) {
        if (!gorevPaneli.contains(k.target)) continue;
        for (const n of k.addedNodes) eklenen.push(n.textContent ?? '');
      }
    };
    const gozcu = new MutationObserver(topla);
    gozcu.observe(document.body, { childList: true, subtree: true, characterData: true });
    durum.kayitModu = true;
    kopru.modRev += 1;
    act(() => kopru.olayGonder(ofis(4, 'gorev.olustu', { gorevId: 'mod' })));
    await waitFor(() => expect(screen.queryByText('Kayıt modu doğrulanıyor…')).toBeNull());
    topla(gozcu.takeRecords());
    gozcu.disconnect();
    expect(eklenen.some((t) => t.includes('GİZLİ AKIŞ METNİ'))).toBe(false);
  });
});
