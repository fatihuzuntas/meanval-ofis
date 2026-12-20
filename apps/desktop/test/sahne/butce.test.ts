// Başsız ölçüm betiği (plan §12.9, M4 kabul 1-3, v4 §26.5): gerçek sahne ağacı three ile kurulur,
// demo 0 token oynatılır; her adımda çizim çağrısı ve üçgen üst sınırı ile etiket sayısı ölçülür.
// Gerçek GPU değeri (renderer.info) Electron'da ölçülür: docs/spike/m4-performans.md.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { onerilenOfis } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { sahneOlc } from '../../src/renderer/sahne/kur/olc.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import type { Etiket } from '../../src/renderer/sahne/mantik/etiket.js';
import { BUTCE } from '../../src/renderer/sahne/mantik/sabitler.js';
import { genisFixture } from './yardimci.js';

const demo = readFileSync(fileURLToPath(new URL('../../../../fixtures/demo/tanitim.jsonl', import.meta.url)), 'utf8');

function plan(d: SahneDenetcisi, odakKurum: string | null = null): Etiket[] {
  const a = d.yerlesim.sinirlar.ana;
  return etiketPlani({
    yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(), odakKurum,
    kameraHedef: { x: (a.x0 + a.x1) / 2, z: 0 }, kameraMesafe: 60, kisaEtiket: false,
  });
}

interface Tepe {
  cizim: number;
  ucgen: number;
  etiket: number;
}

/** Demoyu 50 ms adımlarla sonuna dek oynatır; tepe değerleri döner. */
function oynat(d: SahneDenetcisi, saniye: number, her?: (t: number) => void): Tepe {
  const tepe: Tepe = { cizim: 0, ucgen: 0, etiket: 0 };
  for (let t = 0; t <= saniye * 1000; t += 50) {
    d.adim(50);
    if (t % 500 === 0) {
      const o = sahneOlc(d.kok);
      tepe.cizim = Math.max(tepe.cizim, o.cizim);
      tepe.ucgen = Math.max(tepe.ucgen, o.ucgen);
      tepe.etiket = Math.max(tepe.etiket, plan(d).length, plan(d, 'meanval').length);
      her?.(t);
    }
  }
  return tepe;
}

describe('performans bütçesi (başsız)', () => {
  it('önerilen ofiste demo boyunca ≤ 80 çizim, ≤ 150 bin üçgen, ≤ 40 etiket', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    d.demoBaslat(demo);
    const tepe = oynat(d, 45);
    expect(tepe.cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(tepe.ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    expect(tepe.etiket).toBeLessThanOrEqual(BUTCE.domEtiket);
    d.birak();
  });

  it('30 yerel + 120 envanter + beş kurum fixture ve demo: bütçe içinde', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: genisFixture });
    const o = sahneOlc(d.kok);
    expect(o.kirilim.get('cam')).toBe(1);
    d.demoBaslat(demo);
    const tepe = oynat(d, 45);
    expect(tepe.cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(tepe.ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    expect(tepe.etiket).toBeLessThanOrEqual(BUTCE.domEtiket);
    d.birak();
  });

  it('karakterler kendi koltuklarında; baş noktası koltuğun üstünde', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    d.adim(16);
    for (const id of ['genel-mudur', 'seo-geo', 'ark-sso', 'kampanya-sistemi']) {
      const yer = d.yerlesim.yerler.find((r) => r.sahip === id);
      const bas = d.basNoktasi(id);
      expect(yer && bas).toBeTruthy();
      if (!yer || !bas) continue;
      expect(Math.hypot(bas.x - yer.x, bas.z - yer.z)).toBeLessThan(0.6);
      expect(bas.y).toBeGreaterThan(1.2);
    }
    d.birak();
  });

  it('cam tek InstancedMesh; karakter parçaları tür başına tek InstancedMesh', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const adlar: string[] = [];
    d.kok.traverse((n) => adlar.push(n.name));
    expect(adlar.filter((a) => a === 'cam')).toHaveLength(1);
    for (const parca of ['k:govde', 'k:bas', 'k:kol', 'k:uyluk', 'k:baldir', 'k:blob']) expect(adlar.filter((a) => a === parca)).toHaveLength(1);
    expect(adlar.filter((a) => a.startsWith('k:sac:'))).toHaveLength(4);
    expect(adlar.filter((a) => a.startsWith('k:sapka:'))).toHaveLength(2);
    d.birak();
  });
});

describe('demo akışı (0 token, plan §12.10)', () => {
  it('GM yürür ve teslim kapısını açar; yaşam döngüsünde yerleşim yenilenir, pod kurulur, arşiv kutusunun LED\'i yanar', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    d.demoBaslat(demo);
    const ilkSurum = d.surum;
    const podlar = d.yerlesim.yanBina.podlar.length;
    let gmYurudu = false;
    let seoCalisti = false;
    let enCokPod = podlar;
    let kurbanMasada = false;
    let port = false;
    // Taşınma yürüyüşleri (bölge kapısı + yeni koltuğa/kanepesine navGraph yürüyüşü) ~46 sn'de biter.
    oynat(d, 52, () => {
      gmYurudu ||= d.karakterDurumlari().some((k) => k.id === 'genel-mudur' && k.yolda);
      seoCalisti ||= d.karakterDurumlari().some((k) => k.id === 'seo-geo' && k.gosterim.durum === 'ariyor');
      if (d.kip !== 'demo') return;
      enCokPod = Math.max(enCokPod, d.yerlesim.yanBina.podlar.length);
      kurbanMasada ||= d.yerlesim.yerler.find((r) => r.sahip === 'kampanya-sistemi')?.tur === 'koltuk';
      port ||= d.ekler().some((e) => e.metin === ':4310');
    });
    expect(gmYurudu).toBe(true);
    expect(seoCalisti).toBe(true);
    expect(d.surum).toBeGreaterThan(ilkSurum);
    expect(enCokPod).toBe(podlar + 1);
    expect(kurbanMasada).toBe(true);
    expect(port).toBe(true);
    expect(d.demoCalisiyor).toBe(false);
    // Bulgu d8: betik bitip sahne durulunca denetçi canlı kipe döner; canlı olay yeniden işlenir.
    expect(d.kip).toBe('canli');
    expect(d.yerlesim.yanBina.podlar.length).toBe(podlar);
    d.birak();
  });

  it('kayıt modunda Kişisel kanadı sahnede yok ve hiçbir hap gerçek ad taşımaz', () => {
    const d = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    expect(d.yerlesim.kanatlar.some((k) => k.kurumId === 'kisisel')).toBe(false);
    d.demoBaslat(demo);
    const yasak = ['acmeSite', 'kampanya-sistemi', 'kuzey-insaat', 'birlift', 'ARK', 'Selvi', 'Meanval', 'sss.md', 'pnpm build', 'Acme Site'];
    oynat(d, 40, () => {
      for (const e of plan(d)) {
        for (const m of [e.ana, e.ikinci ?? '']) for (const s of yasak) expect(m.includes(s), `"${m}"`).toBe(false);
      }
    });
    d.birak();
  });

  it('kayıt modunda ozel/finans koşu karakteri çalışıyor göstermez; calisiyor yalnız is görevlerini yansıtır', () => {
    const d = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    d.olayGonder({ type: 'gorev.basladi', ts: 1, gorevId: 'g-ozel', calisanId: 'seo-geo', sensitivity: 'ozel' } as never);
    d.olayGonder({ type: 'adim.basladi', ts: 2, gorevId: 'g-ozel', runId: 'r-ozel', calisanId: 'seo-geo', ozet: 'İlaç' } as never);
    d.olayGonder({ type: 'started', ts: 3, provider: 'demo', accountId: 'demo', runId: 'r-ozel', seq: 0 } as never);
    d.olayGonder({ type: 'adim.basladi', ts: 4, gorevId: 'g-fin', runId: 'r-fin', calisanId: 'ark-sso', sensitivity: 'finans', ozet: 'Bütçe' } as never);
    d.olayGonder({ type: 'started', ts: 5, provider: 'demo', accountId: 'demo', runId: 'r-fin', seq: 0 } as never);
    d.adim(50);
    expect(d.ozet().calisan).toBe(0);
    expect(d.karakterDurumlari().find((k) => k.id === 'seo-geo')?.gosterim.durum).toBe('bosta');
    expect(d.karakterDurumlari().find((k) => k.id === 'ark-sso')?.gosterim.durum).toBe('bosta');
    expect(plan(d, 'meanval').some((e) => e.ana.includes('koşuyor') || (e.ikinci ?? '').includes('koşuyor'))).toBe(false);
    // Host anlığından gelen `is` çalışanı çalışıyor görünür; mod değişiminde eski liste temizlenir.
    d.girdiAyarla(null, ['seo-geo']);
    d.adim(50);
    expect(d.ozet().calisan).toBe(1);
    d.kayitModuAyarla(false);
    d.adim(50);
    expect(d.ozet().calisan).toBe(0);
    d.birak();
  });
});
