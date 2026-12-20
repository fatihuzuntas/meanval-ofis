// M7 kabulü (plan §16): navGraph yürüyüşü, GM teslimi (x1/x8), kutuyla taşınma, arşiv kapısından çıkış,
// pod kurulumu/kaldırılması (0,8 sn), oda genişlemesi (0,6 sn), blob gölge, koşu başlangıcının yürüyüşü
// beklememesi ve 5 karakter aynı anda yürürken bütçe. Başsız: three nesneleri kurulur, GPU yok.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InstancedMesh, Matrix4, Vector3 } from 'three';
import type { Olay } from '@ofis/contracts';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import type { LayoutGirdisi, Nokta, Yerlesim } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { sahneOlc } from '../../src/renderer/sahne/kur/olc.js';
import { ODA_GECIS_MS, POD_GECIS_MS, gecisSuresi, yerlesimAra } from '../../src/renderer/sahne/mantik/gecis.js';
import { yuzdelik } from '../../src/renderer/sahne/mantik/olcum.js';
import { BUTCE } from '../../src/renderer/sahne/mantik/sabitler.js';

const demo = readFileSync(fileURLToPath(new URL('../../../../fixtures/demo/tanitim.jsonl', import.meta.url)), 'utf8');

/** Yol noktalarının ardışık her çifti navGraph kenarı mı (koordinatla; ilk nokta yer olabilir). */
function navGraphYoluMu(y: Yerlesim, noktalar: readonly Nokta[]): boolean {
  // Aynı koordinatta birden çok düğüm olabilir (geçit ağzı = koridor ucu): adayların herhangi biri yeter.
  const dugumler = (p: Nokta) => y.navGraph.dugumler.filter((d) => Math.abs(d.x - p.x) < 1e-6 && Math.abs(d.z - p.z) < 1e-6).map((d) => d.id);
  const kenar = new Set(y.navGraph.kenarlar.flatMap((k) => [`${k.a}|${k.b}`, `${k.b}|${k.a}`]));
  for (let i = 1; i < noktalar.length; i++) {
    const a = noktalar[i - 1];
    const b = noktalar[i];
    if (!a || !b) return false;
    const da = dugumler(a);
    const db = dugumler(b);
    if (da.length === 0 || db.length === 0) return false;
    if (a.x === b.x && a.z === b.z) continue;
    if (!da.some((x) => db.some((z) => kenar.has(`${x}|${z}`)))) return false;
  }
  return true;
}

function ofisOlayi(type: string, alan: Record<string, unknown>): Olay {
  return { type, ts: 1, ...alan } as Olay;
}

/** Geçici projesi olmayan tohum: ilk geçici proje pod kurar. */
function geciciSiz(): LayoutGirdisi {
  const g = onerilenOfis();
  return { ...g, projeler: g.projeler.map((p) => (p.durum === 'gecici' ? { ...p, durum: 'aktif' as const } : p)) };
}

function oynat(d: SahneDenetcisi, ms: number, adim = 50, her?: () => void): void {
  for (let t = 0; t < ms; t += adim) {
    d.adim(adim);
    her?.();
  }
}

describe('M7 · GM yürüyüşü ve teslim (kabul 1)', () => {
  for (const hiz of [1, 8]) {
    it(`demo x${hiz}: GM yalnız navGraph kenarlarından yürür, teslim eder ve koltuğuna döner`, () => {
      const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
      d.demoBaslat(demo, hiz);
      const gmYeri = d.yerlesim.yerler.find((r) => r.sahip === 'genel-mudur');
      let yol: readonly Nokta[] | undefined;
      let enUzak = 0;
      let seoBasladi = Infinity;
      oynat(d, 14_000 / hiz, 20, () => {
        yol ??= d.yuruyus('genel-mudur');
        const b = d.basNoktasi('genel-mudur');
        if (b && gmYeri) enUzak = Math.max(enUzak, Math.hypot(b.x - gmYeri.x, b.z - gmYeri.z));
        const seo = d.karakterDurumlari().find((k) => k.id === 'seo-geo');
        if (seo && seo.gosterim.durum !== 'bosta' && seoBasladi === Infinity) seoBasladi = d.sahneSaati;
      });
      expect(yol).toBeDefined();
      expect(navGraphYoluMu(d.yerlesim, (yol ?? []).slice(1))).toBe(true);
      expect(enUzak).toBeGreaterThan(5);
      expect(seoBasladi).toBeLessThan(Infinity);
      // Teslimden sonra GM koltuğunda, yolda değil.
      oynat(d, 10_000 / hiz);
      const gm = d.karakterDurumlari().find((k) => k.id === 'genel-mudur');
      const b = d.basNoktasi('genel-mudur');
      expect(gm?.yolda).toBe(false);
      expect(gmYeri && b ? Math.hypot(b.x - gmYeri.x, b.z - gmYeri.z) : 99).toBeLessThan(0.6);
      d.birak();
    });
  }
});

describe('M7 · taşınma (kabul 2)', () => {
  it('salona gönder: sorumlu kutusuyla salon kapısına, oradan navGraph ile kanepesine yürüyerek oturur', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'ark-sso', oncekiDurum: 'aktif', durum: 'beklemede', kaynak: 'kullanici' }));
    d.adim(16);
    const k = d.karakterDurumlari().find((r) => r.id === 'ark-sso');
    expect(k?.yolda).toBe(true);
    expect(k?.gosterim.poz).toBe('kutu-tasir');
    expect(navGraphYoluMu(d.yerlesim, (d.yuruyus('ark-sso') ?? []).slice(1))).toBe(true);
    // Yeni yerleşim kurulunca 2. aşama: salon kapısından yeni kanepe düğümüne navGraph yürüyüşü.
    let ikinciYol: readonly Nokta[] | undefined;
    let ikinciYerlesim: Yerlesim | undefined;
    const ilkSurum = d.surum;
    oynat(d, 40_000, 50, () => {
      if (ikinciYol === undefined && d.surum > ilkSurum) {
        const y = d.yuruyus('ark-sso');
        if (y) {
          ikinciYol = y;
          ikinciYerlesim = d.yerlesim;
        }
      }
    });
    const kanepe = d.yerlesim.yerler.find((r) => r.sahip === 'ark-sso');
    const salonKapi = d.yerlesim.yanBina.bolgeler.find((b) => b.id === 'salon')?.kapiDugumu;
    const kapiNokta = d.yerlesim.navGraph.dugumler.find((n) => n.id === salonKapi);
    expect(ikinciYol).toBeDefined();
    expect(ikinciYol?.[0]).toEqual({ x: kapiNokta?.x, z: kapiNokta?.z });
    expect(ikinciYol?.at(-1)).toEqual({ x: kanepe?.x, z: kanepe?.z });
    expect(ikinciYerlesim && ikinciYol ? navGraphYoluMu(ikinciYerlesim, ikinciYol) : false).toBe(true);
    expect(kanepe?.tur).toBe('kanepe');
    expect(d.karakterDurumlari().find((r) => r.id === 'ark-sso')?.yolda).toBe(false);
    expect(d.karakterDurumlari().find((r) => r.id === 'ark-sso')?.gosterim.konum).toBe('kanepe');
    const bas = d.basNoktasi('ark-sso');
    expect(bas && kanepe ? Math.hypot(bas.x - kanepe.x, bas.z - kanepe.z) : 99).toBeLessThan(0.6);
    d.birak();
  });

  it('ana ofise dön ve geçici poda git: bölge/kanat girişinden yeni koltuğa navGraph ile yürüyerek oturur', () => {
    for (const vaka of [
      { id: 'kampanya-sistemi', onceki: 'beklemede', hedef: 'aktif', beklenenTur: 'koltuk' },
      { id: 'kuzey-insaat', onceki: 'aktif', hedef: 'gecici', beklenenTur: 'pod-koltuk' },
    ] as const) {
      const d = new SahneDenetcisi({ kayitModu: false, girdi: geciciSiz });
      const ilkSurum = d.surum;
      d.olayGonder(ofisOlayi('proje.durum', { projeId: vaka.id, oncekiDurum: vaka.onceki, durum: vaka.hedef, kaynak: 'kullanici' }));
      let ikinciYol: readonly Nokta[] | undefined;
      let ikinciYerlesim: Yerlesim | undefined;
      oynat(d, 40_000, 50, () => {
        if (ikinciYol === undefined && d.surum > ilkSurum) {
          const y = d.yuruyus(vaka.id);
          if (y) {
            ikinciYol = y;
            ikinciYerlesim = d.yerlesim;
          }
        }
      });
      const koltuk = d.yerlesim.yerler.find((r) => r.sahip === vaka.id);
      expect(koltuk?.tur).toBe(vaka.beklenenTur);
      expect(ikinciYol).toBeDefined();
      expect(ikinciYol?.at(-1)).toEqual({ x: koltuk?.x, z: koltuk?.z });
      expect(ikinciYerlesim && ikinciYol ? navGraphYoluMu(ikinciYerlesim, ikinciYol) : false).toBe(true);
      expect(d.karakterDurumlari().find((r) => r.id === vaka.id)?.yolda).toBe(false);
      d.birak();
    }
  });

  it('arşivden çağır: karakter arşiv kapısından çıkar (kutunun içinden değil)', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const kapi = d.yerlesim.yanBina.bolgeler.find((b) => b.id === 'arsiv')?.kapiDugumu;
    const kapiNoktasi = d.yerlesim.navGraph.dugumler.find((n) => n.id === kapi);
    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'birlift', oncekiDurum: 'arsiv', durum: 'aktif', kaynak: 'kullanici' }));
    d.adim(16);
    const yol = d.yuruyus('birlift');
    expect(yol?.[0]).toEqual({ x: kapiNoktasi?.x, z: kapiNoktasi?.z });
    expect(navGraphYoluMu(d.yerlesim, yol ?? [])).toBe(true);
    expect(d.karakterDurumlari().find((r) => r.id === 'birlift')?.gosterim.durum).toBe('arsivden_cikis');
    d.birak();
  });
});

describe('M7 · pod ve oda geçişi (kabul 3)', () => {
  it('ilk geçici projeyle pod 0,8 sn\'de kurulur, son proje ayrılınca 0,8 sn\'de kaldırılır', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: geciciSiz });
    expect(d.yerlesim.yanBina.podlar).toHaveLength(0);
    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'kuzey-insaat', oncekiDurum: 'aktif', durum: 'gecici', kaynak: 'kullanici' }));
    let gecisAni = -1;
    const olcekler: number[] = [];
    for (let t = 0; t < 40_000 && gecisAni < 0; t += 20) {
      d.adim(20);
      if (d.gecisSuruyor) gecisAni = t;
    }
    expect(gecisAni).toBeGreaterThan(0);
    expect(d.yerlesim.yanBina.podlar.map((p) => p.id)).toEqual(['pod:kuzey-insaat']);
    for (let t = 0; t <= 1000; t += 20) {
      if (d.gecisSuruyor) olcekler.push(d.podOlcegi('pod:kuzey-insaat'));
      d.adim(20);
    }
    expect(d.gecisSuruyor).toBe(false);
    // 0,8 sn ± bir kare; oran tekdüze artar.
    expect(olcekler.length * 20).toBeGreaterThanOrEqual(POD_GECIS_MS - 20);
    expect(olcekler.length * 20).toBeLessThanOrEqual(POD_GECIS_MS + 40);
    expect(olcekler[0]).toBeLessThan(0.05);
    for (let i = 1; i < olcekler.length; i++) expect(olcekler[i] ?? 0).toBeGreaterThanOrEqual(olcekler[i - 1] ?? 0);

    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'kuzey-insaat', oncekiDurum: 'gecici', durum: 'aktif', kaynak: 'kullanici' }));
    const kaldir: number[] = [];
    oynat(d, 40_000, 20, () => {
      if (d.gecisSuruyor) kaldir.push(d.podOlcegi('pod:kuzey-insaat'));
    });
    expect(d.yerlesim.yanBina.podlar).toHaveLength(0);
    expect(kaldir.length).toBeGreaterThan(0);
    expect(kaldir.at(-1)).toBeLessThan(0.1);
    d.birak();
  });

  it('oda 0,6 sn\'de yumuşak genişler: ara değer eski ile yeni arasında, tekdüze', () => {
    const g = onerilenOfis();
    const eski = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
    const projeler = g.projeler.map((p) => (p.durum === 'beklemede' && p.kurum === 'meanval' ? { ...p, durum: 'aktif' as const } : p));
    const yeni = layout(g.kurumlar, g.odalar, g.calisanlar, projeler);
    expect(gecisSuresi(eski, yeni)).toBe(ODA_GECIS_MS);
    const oda = yeni.odalar.find((o) => {
      const e = eski.odalar.find((r) => r.id === o.id);
      return e !== undefined && e.sinir.x1 - e.sinir.x0 !== o.sinir.x1 - o.sinir.x0;
    });
    expect(oda).toBeDefined();
    const gen = (t: number) => {
      const o = yerlesimAra(eski, yeni, t, t).yerlesim.odalar.find((r) => r.id === oda?.id);
      return o ? o.sinir.x1 - o.sinir.x0 : NaN;
    };
    const e0 = eski.odalar.find((r) => r.id === oda?.id);
    expect(gen(0)).toBeCloseTo(e0 ? e0.sinir.x1 - e0.sinir.x0 : NaN, 6);
    expect(gen(1)).toBeCloseTo(oda ? oda.sinir.x1 - oda.sinir.x0 : NaN, 6);
    const ornek = [0, 0.25, 0.5, 0.75, 1].map(gen);
    const artan = (ornek[4] ?? 0) > (ornek[0] ?? 0);
    for (let i = 1; i < ornek.length; i++) expect(artan ? (ornek[i] ?? 0) >= (ornek[i - 1] ?? 0) : (ornek[i] ?? 0) <= (ornek[i - 1] ?? 0)).toBe(true);
  });
});

describe('M7 · sıralama (kabul 4)', () => {
  it('koşunun host başlangıç damgası GM yürüyüşünü beklemez; görsel teslimde başlar', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const plan = ofisOlayi('plan.hazir', { gorevId: 'g1', calisanId: 'genel-mudur', hedefCalisanId: 'seo-geo', adimlar: [{ calisanId: 'seo-geo' }] });
    const adim = ofisOlayi('adim.basladi', { gorevId: 'g1', runId: 'r1', calisanId: 'seo-geo', ozet: 'Denetim' });
    const basladi = { type: 'started', ts: 120, provider: 'demo', accountId: 'demo', runId: 'r1', seq: 0 } as Olay;
    const arac = { type: 'tool_use', ts: 300, provider: 'demo', accountId: 'demo', runId: 'r1', seq: 1, phase: 'start', kind: 'web_search', ad: 'w', ozet: 'x' } as Olay;
    d.olayGonder(plan);
    d.adim(10);
    // Host koşuyu hemen başlatır: olaylar GM yürürken gelir ve kabul edilir (düşmez).
    d.olayGonder(adim);
    d.olayGonder(basladi);
    d.olayGonder(arac);
    const gonderimSaati = d.sahneSaati;
    let varis = Infinity;
    let gorselBas = Infinity;
    oynat(d, 9000, 20, () => {
      const gm = d.karakterDurumlari().find((k) => k.id === 'genel-mudur');
      const seo = d.karakterDurumlari().find((k) => k.id === 'seo-geo');
      if (varis === Infinity && gm && !gm.yolda && d.sahneSaati > 100) varis = d.sahneSaati;
      if (gorselBas === Infinity && seo?.gosterim.durum === 'ariyor') gorselBas = d.sahneSaati;
    });
    expect(basladi.ts).toBeLessThan(varis);
    expect(gonderimSaati).toBeLessThan(500);
    // Görsel en erken GM'in teslim noktasına varışında (gidiş = yolun yarısı), en geç 6 sn'de başlar.
    expect(gorselBas).toBeGreaterThan(gonderimSaati);
    expect(gorselBas).toBeLessThanOrEqual(6000 + 1300);
    d.birak();
  });
});

describe('M7 · blob gölge ve kare bütçesi (kabul 5)', () => {
  it('5 karakter aynı anda yürürken ≤ 80 çizim, ≤ 150 bin üçgen; kare işi p95 bütçede; blob yürüyenin altında', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const ids = ['ark-sso', 'Selvi', 'atlas', 'kampanya-sistemi', 'kuzey-insaat'];
    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'ark-sso', oncekiDurum: 'aktif', durum: 'beklemede', kaynak: 'k' }));
    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'Selvi', oncekiDurum: 'aktif', durum: 'gecici', kaynak: 'k' }));
    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'atlas', oncekiDurum: 'aktif', durum: 'beklemede', kaynak: 'k' }));
    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'kampanya-sistemi', oncekiDurum: 'beklemede', durum: 'aktif', kaynak: 'k' }));
    d.olayGonder(ofisOlayi('proje.durum', { projeId: 'kuzey-insaat', oncekiDurum: 'gecici', durum: 'beklemede', kaynak: 'k' }));
    d.adim(16);
    const sureler: number[] = [];
    let enCokYuruyen = 0;
    let tepe = { cizim: 0, ucgen: 0 };
    // Kare işi iş parçacığı CPU süresiyle ölçülür: paralel test yükünde duvar saati askıya alınma
    // süresini de sayıp p95'i bütçe dışına itebiliyordu; GPU'suz başsız ölçümde bütçe kare işine aittir.
    const cpuMs = (): number => {
      const k = process.threadCpuUsage();
      return (k.user + k.system) / 1000;
    };
    for (let t = 0; t < 4000; t += 16) {
      const bas = cpuMs();
      d.adim(16);
      sureler.push(cpuMs() - bas);
      const yuruyen = d.karakterDurumlari().filter((k) => k.yolda).length;
      enCokYuruyen = Math.max(enCokYuruyen, yuruyen);
      if (t % 320 === 0) {
        const o = sahneOlc(d.kok);
        tepe = { cizim: Math.max(tepe.cizim, o.cizim), ucgen: Math.max(tepe.ucgen, o.ucgen) };
      }
    }
    expect(enCokYuruyen).toBe(5);
    expect(tepe.cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(tepe.ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    expect(yuzdelik(sureler, 95)).toBeLessThan(BUTCE.p95Ms);
    // Blob gölge: yürüyen karakterin blob örneği ayaklarının altında (zemin üstü 1-2 cm).
    let blob: InstancedMesh | undefined;
    d.kok.traverse((n) => {
      if (n instanceof InstancedMesh && n.name === 'k:blob') blob = n;
    });
    expect(blob).toBeDefined();
    const ids2 = d.nesneler.karakterler.idler;
    for (const id of ids) {
      const i = ids2.indexOf(id);
      const b = d.basNoktasi(id);
      if (!blob || i < 0 || !b) continue;
      const m = new Matrix4();
      blob.getMatrixAt(i, m);
      const p = new Vector3().setFromMatrixPosition(m);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(0.03);
      expect(Math.hypot(p.x - b.x, p.z - b.z)).toBeLessThan(0.5);
    }
    d.birak();
  });
});
