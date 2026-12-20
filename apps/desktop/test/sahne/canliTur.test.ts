// Canlı tur bulguları (sahne): 12 opak takma adın Türkçe görünümü, 18 etikette proje adı, 21 yeniden
// abonelikte geçmiş olay animasyonsuz işlenir. Bulgu 8 (DOM) test/renderer/etiketKatmani.test.ts'te.
import type { Olay } from '@ofis/contracts';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { adlarKur } from '../../src/renderer/sahne/mantik/adlar.js';
import { kayitGirdisi } from '../../src/renderer/sahne/mantik/kayitGirdisi.js';
import { GECMIS_ESIK_MS, GecmisAyirici } from '../../src/renderer/sahne/mantik/gecmisOlay.js';

const tohum = onerilenOfis();
const yerlesim = layout(tohum.kurumlar, tohum.odalar, tohum.calisanlar, tohum.projeler);

describe('bulgu 12 · opak takma ad Türkçe görünür', () => {
  it('kayıt modunda `calisan-2` → "Çalışan 2"', () => {
    const a = adlarKur(yerlesim, [], true);
    expect(a.karakter('calisan-2')).toBe('Çalışan 2');
    expect(a.karakter('kurum-1')).toBe('Kurum 1');
    // Bilinen roller ve diğer kimlikler eskisi gibi.
    expect(a.karakter('genel-mudur')).toBe('Genel Müdür');
    expect(a.karakter('seo-geo')).toBe('SEO/GEO Denetçisi');
  });
});

describe('bulgu 18 · sahne etiketi proje adını kullanır', () => {
  it('normal modda ad (varsa), yoksa kimlik; kayıt modunda takma ad, gerçek ad yok', () => {
    const projeler = [{ id: 'kanarya-proje', ad: 'KanaryaProjeAdi' }, { id: 'adsiz' }];
    expect(adlarKur(yerlesim, projeler, false).karakter('kanarya-proje')).toBe('KanaryaProjeAdi');
    expect(adlarKur(yerlesim, projeler, false).karakter('adsiz')).toBe('adsiz');
    const kayit = adlarKur(yerlesim, projeler, true);
    expect(kayit.karakter('kanarya-proje')).toBe('Proje 2');
    expect(kayit.karakter('adsiz')).toBe('Proje 1');
  });

  it('denetçi host girdisindeki proje adını etikete taşır; kayıt modunda ad girdiden de düşer', () => {
    const g = onerilenOfis();
    const hedef = g.projeler.find((p) => p.durum === 'aktif');
    if (hedef === undefined) throw new Error('tohumda aktif proje yok');
    const girdi = { ...g, projeler: g.projeler.map((p) => (p.id === hedef.id ? { ...p, ad: 'KanaryaProjeAdi' } : p)) };
    const normal = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    normal.girdiAyarla(girdi);
    expect(normal.adlar.karakter(hedef.id)).toBe('KanaryaProjeAdi');
    normal.birak();
    const kayit = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    kayit.girdiAyarla(girdi);
    expect(kayit.adlar.karakter(hedef.id)).toMatch(/^Proje \d+$/);
    expect(JSON.stringify(kayitGirdisi(girdi, true))).not.toContain('KanaryaProjeAdi');
    kayit.birak();
  });
});

describe('bulgu 21 · geçmiş olay animasyonsuz', () => {
  it('ayırıcı: görülmüş kimlik ve eşikten eski damga geçmiştir; taze yeni olay canlıdır', () => {
    const g = new GecmisAyirici();
    const simdi = 1_000_000;
    expect(g.gecmisMi({ id: 5, ts: simdi - 100 }, simdi)).toBe(false);
    // Yeniden abonelik aynı olayı tekrar getirir.
    expect(g.gecmisMi({ id: 5, ts: simdi - 100 }, simdi)).toBe(true);
    expect(g.gecmisMi({ id: 4, ts: simdi - 200 }, simdi)).toBe(true);
    // İlk abonelikte geri okunan eski olay.
    expect(g.gecmisMi({ id: 9, ts: simdi - GECMIS_ESIK_MS - 1 }, simdi)).toBe(true);
    expect(g.gecmisMi({ id: 10, ts: simdi }, simdi)).toBe(false);
  });

  it('denetçi: geçmiş plan.hazir GM yürüyüşü başlatmaz; canlı olan başlatır', () => {
    const plan = { type: 'plan.hazir', ts: 0, gorevId: 'g1', calisanId: 'genel-mudur', hedefCalisanId: 'seo-geo', adimlar: [{ calisanId: 'seo-geo' }] } as unknown as Olay;
    const gecmis = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    gecmis.olayGonder(plan, true);
    gecmis.adim(50);
    expect(gecmis.yuruyus('genel-mudur')).toBeUndefined();
    expect(gecmis.karakterDurumlari().find((k) => k.id === 'genel-mudur')?.gosterim).toMatchObject({ durum: 'bosta', balon: null });
    gecmis.birak();

    const canli = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    canli.olayGonder(plan);
    canli.adim(50);
    expect(canli.yuruyus('genel-mudur')).toBeDefined();
    canli.birak();
  });

  it('mod geçişi: hedefi henüz sahnede olmayan geçmiş teslim, girdi gelince de yürüyüş oynatmaz', () => {
    const yeni = onerilenOfis();
    yeni.projeler.push({ id: 'proje-9', kurum: 'meanval', durum: 'gecici' });
    const teslim = { type: 'intake.teslim', ts: 0, calisanId: 'is-kabul', hedefCalisanId: 'proje-9', projeId: 'proje-9' } as unknown as Olay;
    const yolda = (d: SahneDenetcisi): boolean => {
      let y = false;
      for (let t = 0; t < 300; t += 50) {
        d.adim(50);
        y ||= d.karakterDurumlari().some((k) => k.id === 'is-kabul' && (k.yolda || k.gosterim.durum === 'dosya_teslim'));
      }
      return y;
    };
    const gecmis = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    gecmis.kayitModuAyarla(true);
    gecmis.olayGonder(teslim, true);
    gecmis.girdiAyarla(yeni);
    expect(gecmis.yuruyus('is-kabul')).toBeUndefined();
    expect(yolda(gecmis)).toBe(false);
    gecmis.birak();

    // Canlı teslim (geçmiş değil) girdi gelince eskisi gibi oynar (kusur 4).
    const canli = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    canli.olayGonder(teslim);
    canli.girdiAyarla(yeni);
    expect(yolda(canli)).toBe(true);
    canli.birak();
  });
});
