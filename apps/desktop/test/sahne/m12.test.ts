// M12 kabulü (plan §16): tanıtım turu tüm durakları dolaşır ve Esc ile kesilir; biten koşunun x8 yeniden
// oynatımı yeni olay yazmaz; 3B sürükle-bırak → `proje.durumDegistir` ve yürüyüş; limitte kahve köşesine yürüme.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CameraControlsImpl } from '@react-three/drei/core/CameraControls.js';
import type { KayitliOlay, Olay } from '@ofis/contracts';
import { demoBetigiCoz } from '@ofis/sahne-model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { onerilenOfis } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { useSahneDeposu } from '../../src/renderer/sahne/depo.js';
import { KameraKipleri } from '../../src/renderer/sahne/kameraKipleri.js';
import { bitenKosular, oynatimBetigi, OYNATIM_HIZI } from '../../src/renderer/sahne/mantik/oynatim.js';
import { birakmaDurumu, birakmaIstegi, karakterSec } from '../../src/renderer/sahne/mantik/surukle.js';
import type { DurumIstegi } from '../../src/renderer/sahne/mantik/surukle.js';
import { DURAK_MS, TurOynatici, turDuraklari } from '../../src/renderer/sahne/mantik/tur.js';
import { kahveNoktasi } from '../../src/renderer/sahne/mantik/yol.js';

const demo = readFileSync(fileURLToPath(new URL('../../../../fixtures/demo/tanitim.jsonl', import.meta.url)), 'utf8');

/** CameraControls ve kamera bağlamı yerine sayan sahteler: yalnız kipin kullandığı yöntemler. */
function sahteKontrol() {
  const c = { setTarget: vi.fn(() => Promise.resolve()), rotate: vi.fn(() => Promise.resolve()) };
  const k = { odakla: vi.fn(), geriDon: vi.fn(), sinemaGir: vi.fn() };
  return { c, k, impl: c as unknown as CameraControlsImpl };
}

function kosuOlayi(type: string, runId: string, ek: Record<string, unknown> = {}): Olay {
  return { type, ts: 1, provider: 'demo', accountId: 'demo', runId, seq: 0, ...ek } as Olay;
}

beforeEach(() => {
  useSahneDeposu.setState({ tur: null, sinema: false });
});

describe('M12 · tanıtım turu (kabul 1)', () => {
  it('duraklar sırayla: GM → odalar → ortak koridor → Geçici Ofis → Bekleme Salonu → Arşiv; kayıt modunda ad yok', () => {
    const d = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    const duraklar = turDuraklari(d.yerlesim, d.adlar);
    const idler = duraklar.map((r) => r.id);
    expect(idler[0]).toBe('gm');
    expect(idler.slice(-4)).toEqual(['ortak-koridor', 'bolge:gecici', 'bolge:salon', 'bolge:arsiv']);
    expect(idler.filter((i) => i.startsWith('oda:')).length).toBeGreaterThan(0);
    for (const r of duraklar) for (const s of ['Meanval', 'ARK', 'Selvi', 'acmeSite']) expect(`${r.baslik} ${r.cumle}`).not.toContain(s);
    d.birak();
  });

  it('kamera tüm durakları dolaşır, tur bitince ön ayara döner', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const { k, impl } = sahteKontrol();
    const kip = new KameraKipleri();
    useSahneDeposu.getState().turBaslat();
    const gorulen = new Set<number>();
    let t = 0;
    // Tur tüm odaları dolaşır (bulgu d8): önerilen ofiste ~16 durak × 4,5 sn.
    for (; t < 120_000; t += 100) {
      kip.kare(100, d, impl, k);
      const kart = useSahneDeposu.getState().tur;
      if (kart) gorulen.add(kart.indeks);
      if (!kip.turSuruyor) break;
    }
    const toplam = turDuraklari(d.yerlesim, d.adlar).length;
    expect(gorulen.size).toBe(toplam);
    expect(k.odakla).toHaveBeenCalledTimes(toplam);
    expect(k.odakla.mock.calls.map((a) => a[0])).toEqual(turDuraklari(d.yerlesim, d.adlar).map((r) => r.sinir));
    expect(t).toBeGreaterThanOrEqual((toplam - 1) * DURAK_MS);
    expect(useSahneDeposu.getState().tur).toBeNull();
    expect(k.geriDon).toHaveBeenCalledTimes(1);
    d.birak();
  });

  it('Esc turu yerinde keser: kalan duraklara gidilmez', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const { k, impl } = sahteKontrol();
    const kip = new KameraKipleri();
    useSahneDeposu.getState().turBaslat();
    for (let t = 0; t < DURAK_MS * 1.5; t += 100) kip.kare(100, d, impl, k);
    expect(k.odakla).toHaveBeenCalledTimes(2);
    expect(useSahneDeposu.getState().kacis()).toBe(true);
    for (let t = 0; t < DURAK_MS * 5; t += 100) kip.kare(100, d, impl, k);
    expect(kip.turSuruyor).toBe(false);
    expect(k.odakla).toHaveBeenCalledTimes(2);
    expect(k.geriDon).toHaveBeenCalledTimes(1);
    d.birak();
  });

  it('TurOynatici: kes() sonrası durak yok', () => {
    const t = new TurOynatici([{ id: 'a', baslik: 'A', cumle: '', sinir: { x0: 0, z0: 0, x1: 1, z1: 1 } }, { id: 'b', baslik: 'B', cumle: '', sinir: { x0: 0, z0: 0, x1: 1, z1: 1 } }], 1000);
    expect(t.ilerlet(1000)).toBe(1);
    t.kes();
    expect(t.bitti && t.kesildi).toBe(true);
    expect(t.durak).toBeUndefined();
  });
});

describe('M12 · sinema (kabul 2)', () => {
  it('sinemada chrome tamamen gizlenir: üst bar, sekmeler ve panel görünmez ve tıklanmaz', () => {
    const css = readFileSync(fileURLToPath(new URL('../../src/renderer/sahne/sahne.css', import.meta.url)), 'utf8');
    const kural = /html\.sahne-sinema \.uygulama \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(kural).toContain('visibility: hidden');
    expect(kural).toContain('pointer-events: none');
    // `.uygulama` üst barı, sekme çubuğunu ve paneli kapsar; sahne araçları dışında kalır.
    expect(/html\.sahne-sinema \.uygulama > \* \{[^}]*pointer-events: none/.test(css)).toBe(true);
  });
});

describe('M12 · sinema odağı', () => {
  it('sinema aktif çalışanın çevresinde döner; yeni koşu başlayınca odak ona kayar; Esc sinemadan çıkar', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const { c, k, impl } = sahteKontrol();
    const kip = new KameraKipleri();
    d.olayGonder({ type: 'adim.basladi', ts: 1, gorevId: 'g', runId: 'r1', calisanId: 'seo-geo' } as Olay);
    d.olayGonder(kosuOlayi('started', 'r1'));
    d.adim(16);
    useSahneDeposu.getState().sinemaDegistir(true);
    kip.kare(16, d, impl, k);
    expect(k.sinemaGir).toHaveBeenCalledTimes(1);
    const seo = d.basNoktasi('seo-geo');
    expect(c.setTarget).toHaveBeenLastCalledWith(seo?.x, 0.8, seo?.z, true);
    d.olayGonder({ type: 'adim.basladi', ts: 2, gorevId: 'g', runId: 'r2', calisanId: 'ark-sso' } as Olay);
    d.olayGonder(kosuOlayi('started', 'r2'));
    d.adim(16);
    kip.kare(16, d, impl, k);
    const ark = d.basNoktasi('ark-sso');
    expect(c.setTarget).toHaveBeenLastCalledWith(ark?.x, 0.8, ark?.z, true);
    expect(c.rotate).toHaveBeenCalled();
    expect(useSahneDeposu.getState().kacis()).toBe(true);
    kip.kare(16, d, impl, k);
    expect(k.geriDon).toHaveBeenCalledTimes(1);
    d.birak();
  });
});

describe('M12 · biten koşunun x8 yeniden oynatımı (kabul 3)', () => {
  // Demo betiğinin olayları "kayıtlı" tampon gibi: artan kimlik.
  const kayitli: KayitliOlay[] = demoBetigiCoz(demo).map((s, i) => ({ ...s.olay, id: i + 1 }) as KayitliOlay);

  it('tampondan biten koşu bulunur; betik yalnız o koşu ve görevinin plan/devir olayları, usage yok', () => {
    expect(bitenKosular(kayitli)).toEqual(['demo-r2', 'demo-r1']);
    const betik = oynatimBetigi([...kayitli, { type: 'usage', ts: 1, provider: 'demo', accountId: 'demo', runId: 'demo-r2', seq: 9, girdi: 1, cikti: 1 } as unknown as KayitliOlay], 'demo-r2');
    expect(betik.every((s) => s.olay.type !== 'usage')).toBe(true);
    expect(betik.some((s) => s.olay.type === 'plan.hazir')).toBe(true);
    expect(betik.some((s) => s.olay.type === 'done')).toBe(true);
    expect(betik[0]?.t).toBe(0);
    for (let i = 1; i < betik.length; i++) expect(betik[i]?.t ?? 0).toBeGreaterThanOrEqual(betik[i - 1]?.t ?? 0);
  });

  it('yeniden oynatım yeni olay yazmaz: tampon dokunulmaz (denetçinin yazıcısı yok); oynatım x8 hızda biter ve canlıya döner', () => {
    const depo = new OlayDeposu();
    for (const o of kayitli) depo.ekle(o);
    const surum = depo.surum;
    const ekle = vi.spyOn(depo, 'ekle');
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const betik = oynatimBetigi(depo.olaylar, 'demo-r2');
    const anlik = JSON.stringify(depo.olaylar);
    d.oynatimBaslat(betik, OYNATIM_HIZI);
    expect(d.kip).toBe('oynatim');
    let gorulen = false;
    let gercekMs = 0;
    while (d.kip === 'oynatim' && gercekMs < 30_000) {
      d.adim(50);
      gercekMs += 50;
      gorulen ||= d.karakterDurumlari().some((k) => k.id === 'acmeSite' && k.gosterim.durum === 'onay_bekliyor');
      // Canlı olay oynatım sürerken sahneye karışmaz.
      d.olayGonder(kosuOlayi('started', 'baska'));
    }
    expect(gorulen).toBe(true);
    expect(d.kip).toBe('canli');
    // Betik ~23 sn sahne saati: x8'de ~3 sn + son görüntü beklemesi.
    expect(gercekMs).toBeLessThan(10_000);
    expect(ekle).not.toHaveBeenCalled();
    expect(depo.surum).toBe(surum);
    expect(JSON.stringify(depo.olaylar)).toBe(anlik);
    d.birak();
  });
});

describe('M12 · 3B sürükle-bırak (kabul 4)', () => {
  it('bölge zemini → yaşam durumu; aynı bölge ya da rol çalışanı istek üretmez', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const y = d.yerlesim;
    for (const b of y.yanBina.bolgeler) {
      const s = b.sinir;
      expect(birakmaDurumu(y, (s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2)).toBe(b.id === 'salon' ? 'beklemede' : b.id);
    }
    expect(birakmaDurumu(y, (y.sinirlar.ana.x0 + y.sinirlar.ana.x1) / 2, 0)).toBe('aktif');
    expect(birakmaDurumu(y, -500, -500)).toBeNull();
    // Ortak alan omurgası bırakma hedefi değil.
    expect(birakmaDurumu(y, y.sinirlar.yan.x0 + 1.2, 0)).toBeNull();
    expect(birakmaIstegi('ark-sso', 'aktif', 'aktif')).toBeNull();
    expect(birakmaIstegi('seo-geo', d.projeDurumu('seo-geo'), 'arsiv')).toBeNull();
    expect(birakmaIstegi('ark-sso', 'aktif', 'beklemede')).toEqual({ projeId: 'ark-sso', durum: 'beklemede', oncekiDurum: 'aktif' });
    expect(karakterSec([{ id: 'a', x: 100, y: 100 }, { id: 'b', x: 112, y: 104 }], 110, 103)).toBe('b');
    expect(karakterSec([{ id: 'a', x: 100, y: 100 }], 300, 300)).toBeNull();
    d.birak();
  });

  it('bırakma host\'a durumDegistir yazar; host olayı gelince yürüyüş oynar ve karakter yeni bölgede oturur', async () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const yazilan: DurumIstegi[] = [];
    // Sahte host: isteği kaydeder ve `proje.durum` olayını canlı akışa yazar.
    const durumDegistir = async (i: DurumIstegi): Promise<boolean> => {
      yazilan.push(i);
      d.olayGonder({ type: 'proje.durum', ts: 5, projeId: i.projeId, oncekiDurum: i.oncekiDurum, durum: i.durum, kaynak: 'kullanici' } as Olay);
      return true;
    };
    const arsiv = d.yerlesim.yanBina.bolgeler.find((b) => b.id === 'arsiv');
    const s = arsiv?.sinir ?? { x0: 0, z0: 0, x1: 0, z1: 0 };
    const istek = birakmaIstegi('ark-sso', d.projeDurumu('ark-sso'), birakmaDurumu(d.yerlesim, (s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2));
    expect(istek).not.toBeNull();
    if (istek) await durumDegistir(istek);
    expect(yazilan).toEqual([{ projeId: 'ark-sso', durum: 'arsiv', oncekiDurum: 'aktif' }]);
    d.adim(16);
    expect(d.karakterDurumlari().find((k) => k.id === 'ark-sso')?.yolda).toBe(true);
    for (let t = 0; t < 40_000; t += 50) d.adim(50);
    expect(d.projeDurumu('ark-sso')).toBe('arsiv');
    expect(d.yerlesim.yerler.find((r) => r.projeId === 'ark-sso')?.tur).toBe('raf-kutu');
    d.birak();
  });
});

describe('M12 · limitte kahve köşesine yürüme', () => {
  it('limit: karakter kahve köşesine yürür ve ayakta bekler; sonraki etkinlikte koltuğuna döner', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    d.olayGonder({ type: 'adim.basladi', ts: 1, gorevId: 'g', runId: 'r1', calisanId: 'ark-sso' } as Olay);
    d.olayGonder(kosuOlayi('started', 'r1'));
    for (let t = 0; t < 2000; t += 50) d.adim(50);
    d.olayGonder(kosuOlayi('rate_limit', 'r1', { status: 'rejected', resetsAt: 1_900_000_000 }));
    d.adim(16);
    expect(d.karakterDurumlari().find((k) => k.id === 'ark-sso')?.yolda).toBe(true);
    for (let t = 0; t < 40_000; t += 50) d.adim(50);
    const k = d.karakterDurumlari().find((r) => r.id === 'ark-sso');
    expect(k?.gosterim.konum).toBe('kahve');
    expect(k?.gosterim.poz).toBe('ayakta-kahve');
    expect(k?.gosterim.durum).toBe('limit');
    const hedef = kahveNoktasi(d.yerlesim, 'ark-sso');
    const b = d.basNoktasi('ark-sso');
    expect(b ? Math.hypot(b.x - hedef.x, b.z - hedef.z) : 99).toBeLessThan(0.6);
    d.olayGonder(kosuOlayi('tool_use', 'r1', { phase: 'start', kind: 'read', ad: 'read', ozet: 'x' }));
    for (let t = 0; t < 1500; t += 50) d.adim(50);
    expect(d.karakterDurumlari().find((r) => r.id === 'ark-sso')?.yolda).toBe(true);
    for (let t = 0; t < 40_000; t += 50) d.adim(50);
    const son = d.karakterDurumlari().find((r) => r.id === 'ark-sso');
    expect(son?.gosterim.konum).toBe('masa');
    const yer = d.yerlesim.yerler.find((r) => r.sahip === 'ark-sso');
    const b2 = d.basNoktasi('ark-sso');
    expect(yer && b2 ? Math.hypot(b2.x - yer.x, b2.z - yer.z) : 99).toBeLessThan(0.6);
    d.birak();
  });
});
