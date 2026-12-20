// @vitest-environment jsdom
// Açık sahne senaryoları (docs/senaryolar.md): SIR-01 renderer parçası, PLT-10, PLT-11; kusur 4 ve 36.
// Host yok: sahte köprü `sahne.yerlesim` yanıtını adım adım değiştirir, olaylar OlayDeposu'na elle düşer. Ağ yok.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { KayitliOlay, Olay } from '@ofis/contracts';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import type { LayoutGirdisi } from '@ofis/yerlesim';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { sahneYenile, useSahneAnligi } from '../../src/renderer/durum/sahneGirdisi.js';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';

afterEach(cleanup);

const ARK_RENK = '#27AE60';
const yanit = (girdi: LayoutGirdisi, kayitModu = false) => ({ girdi, kayitModu, calisiyor: [], observedAt: 1 });
const kosu = (type: string, runId: string): Olay => ({ type, ts: 1, provider: 'claude', accountId: 'a', runId, seq: 0 } as Olay);
let olayNo = 0;
const olay = (type: string, ek: Record<string, unknown> = {}): KayitliOlay => {
  olayNo += 1;
  return { id: olayNo, ts: 1_700_000_000_000 + olayNo, type, ...ek } as unknown as KayitliOlay;
};

/** Hook'u sahte host'la kurar; `girdi` değişkeni host'un o anki yanıtıdır. */
function kur(ilk: LayoutGirdisi) {
  const durum = { girdi: ilk, cagri: 0 };
  // Sahte köprü: yalnız `sahne.yerlesim` (RpcIstemcisi köprüden yalnız `cagir` kullanır).
  const kopru = {
    cagir: async (method: string) => {
      if (method !== 'sahne.yerlesim') return { ok: false as const, hata: { kod: 'bilinmeyen_metod', mesaj: method }, modRev: 0 };
      durum.cagri += 1;
      return { ok: true as const, result: yanit(durum.girdi), modRev: 0 };
    },
  };
  const olaylar = new OlayDeposu();
  const istemci = new RpcIstemcisi(kopru);
  const hook = renderHook(() => useSahneAnligi(istemci, true, 0, false, olaylar));
  return { durum, olaylar, hook };
}

describe('kusur 4 · sahne girdisi yalnız modRev ile yenilenmiyor', () => {
  it('config.onayBekliyor (kalkan kabulü) sonrası girdi yeniden çekilir; eski anlık bu sırada düşmez', async () => {
    const { durum, olaylar, hook } = kur(onerilenOfis());
    await waitFor(() => expect(hook.result.current).not.toBeNull());
    const ilk = hook.result.current;
    const yeni = onerilenOfis();
    yeni.calisanlar.push({ id: 'yeni-rol', oda: 'beyin', tur: 'rol' });
    durum.girdi = yeni;
    act(() => olaylar.ekle(olay('config.onayBekliyor', { bekliyor: false })));
    expect(hook.result.current).toBe(ilk);
    await waitFor(() => expect(hook.result.current?.girdi.calisanlar.some((c) => c.id === 'yeni-rol')).toBe(true));
  });

  it('içerik aynıysa aynı nesne kalır (sahne gereksiz yeniden kurulmaz, süren yürüyüş bozulmaz)', async () => {
    const { durum, olaylar, hook } = kur(onerilenOfis());
    await waitFor(() => expect(hook.result.current).not.toBeNull());
    const ilk = hook.result.current;
    act(() => olaylar.ekle(olay('inventory.sync', { durum: 'tamam', sayi: 1 })));
    await waitFor(() => expect(durum.cagri).toBeGreaterThanOrEqual(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(hook.result.current).toBe(ilk);
  });

  it('olaysız YAML yazımı (kurum eşleme) için sahneYenile() sinyali; ilgisiz olay yeniden çekmez', async () => {
    const { durum, olaylar, hook } = kur(onerilenOfis());
    await waitFor(() => expect(durum.cagri).toBe(1));
    act(() => olaylar.ekle(olay('gorev.olustu', { gorevId: 'g1' })));
    await new Promise((r) => setTimeout(r, 400));
    expect(durum.cagri).toBe(1);
    act(() => sahneYenile());
    await waitFor(() => expect(durum.cagri).toBeGreaterThanOrEqual(2));
    hook.unmount();
  });
});

describe('SIR-01 (renderer) · İş Kabul yeni projeyi poda teslim eder', () => {
  it('intake.teslim projesiz sahneye düşer; girdi yenilenince pod kurulur ve İş Kabul poda yürüyüp döner', async () => {
    const { durum, olaylar, hook } = kur(onerilenOfis());
    await waitFor(() => expect(hook.result.current).not.toBeNull());
    const d = new SahneDenetcisi({ kayitModu: false });
    d.girdiAyarla(hook.result.current?.girdi ?? null);
    const yeni = onerilenOfis();
    yeni.projeler.push({ id: 'yeni-musteri', kurum: 'meanval', durum: 'gecici' });
    durum.girdi = yeni;
    const teslim = olay('intake.teslim', { calisanId: 'is-kabul', hedefCalisanId: 'yeni-musteri', projeId: 'yeni-musteri' });
    olaylar.dinle((o) => d.olayGonder(o as unknown as Olay));
    act(() => olaylar.ekle(teslim));
    expect(d.yerlesim.yerler.some((r) => r.projeId === 'yeni-musteri')).toBe(false);
    await waitFor(() => expect(hook.result.current?.girdi.projeler.some((p) => p.id === 'yeni-musteri')).toBe(true));
    d.girdiAyarla(hook.result.current?.girdi ?? null);
    expect(d.yerlesim.yerler.some((r) => r.projeId === 'yeni-musteri')).toBe(true);
    let yurudu = false;
    for (let t = 0; t < 300; t += 50) {
      d.adim(50);
      yurudu ||= d.karakterDurumlari().some((k) => k.id === 'is-kabul' && k.yolda && k.gosterim.durum === 'dosya_teslim');
    }
    expect(yurudu).toBe(true);
    for (let t = 0; t < 15_000; t += 50) d.adim(50);
    expect(d.karakterDurumlari().find((k) => k.id === 'is-kabul')?.yolda).toBe(false);
    d.birak();
  });
});

describe('PLT-10 · açık sahne yapılandırma değişikliğine ve ölçeğe yanıt verir', () => {
  it('yeni prestijli kurum + rol çalışanı galeride; 10 depo ARK rengine geçer; çift karakter yok; plan kareye yakın', async () => {
    const tohum = onerilenOfis();
    for (let i = 0; i < 120; i++) tohum.projeler.push({ id: `uzak-${i}`, kurum: 'meanval', durum: i % 3 === 0 ? 'beklemede' : 'arsiv', uzak: true });
    const { durum, olaylar, hook } = kur(tohum);
    await waitFor(() => expect(hook.result.current).not.toBeNull());
    const d = new SahneDenetcisi({ kayitModu: false });
    d.girdiAyarla(hook.result.current?.girdi ?? null);

    const yeni: LayoutGirdisi = { ...tohum, kurumlar: [...tohum.kurumlar, { id: 'yildiz', ad: 'Yıldız', renk: '#EB5757', prestijli: true }] };
    durum.girdi = { ...yeni, odalar: [...yeni.odalar, { id: 'yildiz-ofis', ad: 'Yıldız', kurum: 'yildiz' }], calisanlar: [...yeni.calisanlar, { id: 'yildiz-rol', oda: 'yildiz-ofis', tur: 'rol' }] };
    act(() => olaylar.ekle(olay('config.onayBekliyor', { bekliyor: false })));
    await waitFor(() => expect(hook.result.current?.girdi.kurumlar.some((k) => k.id === 'yildiz')).toBe(true));
    d.girdiAyarla(hook.result.current?.girdi ?? null);
    expect(d.yerlesim.odalar.some((o) => o.kurumId === 'yildiz' && o.prestijli)).toBe(true);
    expect(d.basNoktasi('yildiz-rol')).toBeDefined();

    const eslenen = new Set(Array.from({ length: 10 }, (_, i) => `uzak-${i * 3 + 1}`));
    durum.girdi = { ...durum.girdi, projeler: durum.girdi.projeler.map((p) => (eslenen.has(p.id) ? { ...p, kurum: 'ark' } : p)) };
    act(() => olaylar.ekle(olay('inventory.sync', { durum: 'tamam', sayi: 120 })));
    await waitFor(() => expect(hook.result.current?.girdi.projeler.filter((p) => p.kurum === 'ark' && p.uzak === true)).toHaveLength(10));
    d.girdiAyarla(hook.result.current?.girdi ?? null);
    const kartlar = d.yerlesim.yerler.filter((r) => r.projeId !== null && eslenen.has(r.projeId));
    expect(kartlar.length).toBeGreaterThan(0);
    for (const k of kartlar) expect(k.renk).toBe(ARK_RENK);

    const idler = d.karakterDurumlari().map((k) => k.id);
    expect(new Set(idler).size).toBe(idler.length);
    const a = d.yerlesim.sinirlar.ana;
    const oran = (a.x1 - a.x0) / (a.z1 - a.z0);
    expect(oran).toBeGreaterThanOrEqual(0.6);
    expect(oran).toBeLessThanOrEqual(1.6);
    d.birak();
  });
});

describe('PLT-11 / kusur 36 · prestijsiz kurumun rol çalışanı', () => {
  const girdi = (): LayoutGirdisi => {
    const g = onerilenOfis();
    g.kurumlar.push({ id: 'musteri-x', ad: 'Müşteri X', renk: '#888888' });
    g.odalar.push({ id: 'mx-oda', ad: 'MX Ekibi', kurum: 'musteri-x' });
    g.calisanlar.push({ id: 'mx-rol', oda: 'mx-oda', tur: 'rol' });
    return g;
  };

  it('gizlenmez: çekirdekte oturur, uyarı yerleşimde kalır; görev alınca iki modda da görünür ve çalışır', () => {
    const g = girdi();
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
    expect(y.yerler.some((r) => r.sahip === 'mx-rol')).toBe(true);
    expect(y.uyarilar).toContain('Oda "mx-oda" prestijsiz kurumda; kanat açılmadı');
    for (const kayitModu of [false, true]) {
      const d = new SahneDenetcisi({ kayitModu, girdi });
      d.olayGonder({ type: 'adim.basladi', ts: 1, gorevId: 'g1', runId: 'r1', calisanId: 'mx-rol' } as Olay);
      d.olayGonder(kosu('started', 'r1'));
      for (let t = 0; t < 2000; t += 50) d.adim(50);
      expect(d.basNoktasi('mx-rol'), String(kayitModu)).toBeDefined();
      expect(d.karakterDurumlari().find((k) => k.id === 'mx-rol')?.gosterim.konum).not.toBe('gizli');
      d.birak();
    }
  });
});
