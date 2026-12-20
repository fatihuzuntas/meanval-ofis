// Three'siz sahne mantığı: poz, renk/varyant, yol, kamera, kare zamanlaması, ölçüm.
import { GORSEL_DURUMLAR, DURUM_TABLOSU } from '@ofis/sahne-model';
import type { Ekran } from '@ofis/sahne-model';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { enUzakMesafe, hedefKanadi, kadrajHesapla, odakKaydirmasi, onAyarKadraji } from '../../src/renderer/sahne/mantik/kamera.js';
import { KareOlcer, yuzdelik } from '../../src/renderer/sahne/mantik/olcum.js';
import { AYAKTA_KALCA, pozHareketliMi, pozParametreleri } from '../../src/renderer/sahne/mantik/poz.js';
import { ekranRengi, guvenliRenk, karakterVaryanti, kimlikHash } from '../../src/renderer/sahne/mantik/renk.js';
import { OTURMA_YUKSEKLIK } from '../../src/renderer/sahne/mantik/sabitler.js';
import { gidisDonusOrani, karakterYeri, yolNoktasi, yuruyusYolu } from '../../src/renderer/sahne/mantik/yol.js';
import { dprSec, kareKipi } from '../../src/renderer/sahne/mantik/zamanlama.js';

const tohum = onerilenOfis();
const y = layout(tohum.kurumlar, tohum.odalar, tohum.calisanlar, tohum.projeler);

describe('poz', () => {
  it('durum tablosundaki her poz sonlu açılar verir; oturan ve yürüyen kalça yüksekliği doğru', () => {
    for (const durum of GORSEL_DURUMLAR) {
      const poz = DURUM_TABLOSU[durum].poz;
      for (const t of [0, 0.37, 5.2, 91]) {
        const p = pozParametreleri(poz, t, 1.3);
        for (const d of [p.kalcaY, p.govdeEgim, p.basEgim, p.basDonus, p.kolSol, p.kolSag, p.bacakSol, p.bacakSag, p.nefes]) {
          expect(Number.isFinite(d)).toBe(true);
        }
        expect(Math.abs(p.kolSol)).toBeLessThanOrEqual(Math.PI);
        expect(p.nefes).toBeGreaterThan(0.95);
      }
    }
    expect(pozParametreleri('oturur-nefes', 0).kalcaY).toBe(OTURMA_YUKSEKLIK);
    expect(pozParametreleri('yuruyor', 0).oturuyor).toBe(false);
    expect(pozParametreleri('yuruyor', 0).kalcaY).toBeGreaterThanOrEqual(AYAKTA_KALCA);
    expect(pozParametreleri('kutu-tasir', 1).kutu).toBe(true);
  });

  it('saf: aynı girdi aynı poz; nefes durgun, klavye hareketli sayılır', () => {
    expect(pozParametreleri('klavye-hizli', 2.5, 0.4)).toEqual(pozParametreleri('klavye-hizli', 2.5, 0.4));
    expect(pozHareketliMi('oturur-nefes')).toBe(false);
    expect(pozHareketliMi('klavye-hizli')).toBe(true);
  });
});

describe('renk ve varyant', () => {
  it('varyasyon kimlik hashinden: kararlı ve aralıkta', () => {
    expect(kimlikHash('seo-geo')).toBe(kimlikHash('seo-geo'));
    const v = karakterVaryanti('seo-geo');
    expect(v).toEqual(karakterVaryanti('seo-geo'));
    expect(v.basUstu).toBeGreaterThanOrEqual(0);
    expect(v.basUstu).toBeLessThan(6);
    const ustler = new Set(tohum.projeler.map((p) => karakterVaryanti(p.id).basUstu));
    expect(ustler.size).toBeGreaterThan(2);
  });

  it('ekran rengi her ekran için geçerli; yanıp sönen ekran zamanla değişir', () => {
    const ekranlar = new Set(GORSEL_DURUMLAR.map((d) => DURUM_TABLOSU[d].ekran));
    for (const e of ekranlar) {
      const r = ekranRengi(e as Ekran, 0.1);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(0xffffff);
    }
    expect(ekranRengi('sari-cerceve', 0.1)).not.toBe(ekranRengi('sari-cerceve', 0.6));
    expect(ekranRengi('los', 0.1)).toBe(ekranRengi('los', 9));
  });

  it('YAML rengi yalnız #rrggbb ise kullanılır', () => {
    expect(guvenliRenk('#27AE60', '#000000')).toBe('#27AE60');
    expect(guvenliRenk('red; background:url(x)', '#000000')).toBe('#000000');
    expect(guvenliRenk(null, '#111111')).toBe('#111111');
  });
});

describe('yol', () => {
  it('GM teslim yolu koltuktan hedef odanın teslim noktasına; uzunluk boyunca doğrusal', () => {
    const noktalar = yuruyusYolu(y, 'genel-mudur', { tur: 'teslim', calisanId: 'seo-geo' });
    expect(noktalar).not.toBeNull();
    const yol = noktalar ?? [];
    const gm = karakterYeri(y, 'genel-mudur');
    expect(yol[0]).toEqual({ x: gm?.x, z: gm?.z });
    const son = yol.at(-1);
    const seoOda = y.odalar.find((o) => o.oturanlar.includes('seo-geo'));
    const teslim = y.navGraph.dugumler.find((d) => d.id === seoOda?.teslimDugumu);
    expect(son).toEqual({ x: teslim?.x, z: teslim?.z });
    expect(yolNoktasi(yol, 0)).toMatchObject({ x: gm?.x, z: gm?.z });
    expect(yolNoktasi(yol, 1)).toMatchObject({ x: teslim?.x, z: teslim?.z });
  });

  it('salondaki proje ana ofise, aktif proje geçici bölgeye yürüyebilir', () => {
    expect(yuruyusYolu(y, 'kampanya-sistemi', { tur: 'yer', projeId: 'kampanya-sistemi', yasam: 'aktif' })).not.toBeNull();
    expect(yuruyusYolu(y, 'kuzey-insaat', { tur: 'yer', projeId: 'kuzey-insaat', yasam: 'gecici' })).not.toBeNull();
    expect(yuruyusYolu(y, 'yok-boyle', { tur: 'arsiv-kapisi' })).toBeNull();
  });

  it('gidiş-dönüş: ilk yarı ileri, ikinci yarı geri', () => {
    expect(gidisDonusOrani(0.25)).toEqual({ ileri: 0.5, donuyor: false });
    expect(gidisDonusOrani(0.75)).toEqual({ ileri: 0.5, donuyor: true });
    expect(gidisDonusOrani(1).ileri).toBe(0);
  });
});

describe('kamera', () => {
  it('kadraj sınır kutusunu ortalar; kutup açısı 20°–65° içinde', () => {
    const k = onAyarKadraji(y, 'ana', 16 / 10);
    const a = y.sinirlar.ana;
    expect(k.hedef[0]).toBeCloseTo((a.x0 + a.x1) / 2);
    expect(k.hedef[2]).toBeCloseTo((a.z0 + a.z1) / 2);
    const dx = k.konum[0] - k.hedef[0];
    const dz = k.konum[2] - k.hedef[2];
    const kutup = Math.atan2(Math.hypot(dx, dz), k.konum[1]);
    expect(kutup).toBeGreaterThan((20 * Math.PI) / 180);
    expect(kutup).toBeLessThan((65 * Math.PI) / 180);
  });

  it('en uzak mesafe yerleşimden: ortak alanlar tüm binadan yakın, dar pencere daha uzak', () => {
    expect(onAyarKadraji(y, 'ortak', 1.6).mesafe).toBeLessThan(onAyarKadraji(y, 'ana', 1.6).mesafe);
    expect(enUzakMesafe(y, 1.6)).toBeGreaterThan(onAyarKadraji(y, 'ana', 1.6).mesafe);
    expect(enUzakMesafe(y, 0.8)).toBeGreaterThan(enUzakMesafe(y, 1.6));
    expect(kadrajHesapla({ x0: 0, z0: 0, x1: 1, z1: 1 }, 1).mesafe).toBeGreaterThanOrEqual(4);
  });

  it('sağ panel görüş kaydırması panel genişliğiyle orantılı', () => {
    expect(odakKaydirmasi(0, 800, 50)).toBe(0);
    expect(odakKaydirmasi(600, 800, 50)).toBeCloseTo(2 * odakKaydirmasi(300, 800, 50));
  });

  it('hedef noktanın kanadı; ortak alan bloğunda null', () => {
    const kanat = y.kanatlar[0];
    expect(kanat).toBeDefined();
    if (!kanat) return;
    expect(hedefKanadi(y, (kanat.sinir.x0 + kanat.sinir.x1) / 2, 0)).toBe(kanat.id);
    const yan = y.sinirlar.yan;
    expect(hedefKanadi(y, (yan.x0 + yan.x1) / 2, (yan.z0 + yan.z1) / 2)).toBeNull();
  });
});

describe('kare zamanlaması (plan §12.9)', () => {
  it('odak dışı ve gizli pencerede 0 fps; boşta nefes; aktifken sürekli', () => {
    expect(kareKipi({ odakta: false, gorunur: true, aktif: true, nefesFps: 6 })).toBe('dur');
    expect(kareKipi({ odakta: true, gorunur: false, aktif: true, nefesFps: 6 })).toBe('dur');
    expect(kareKipi({ odakta: true, gorunur: true, aktif: false, nefesFps: 6 })).toBe('nefes');
    expect(kareKipi({ odakta: true, gorunur: true, aktif: false, nefesFps: 0 })).toBe('dur');
    expect(kareKipi({ odakta: true, gorunur: true, aktif: true, nefesFps: 0 })).toBe('surekli');
  });

  it('DPR ≤ 2; büyük pencerede 1,5', () => {
    expect(dprSec(1280, 800, 3)).toBe(2);
    expect(dprSec(1280, 800, 1)).toBe(1);
    expect(dprSec(3200, 1800, 2)).toBe(1.5);
  });
});

describe('ölçüm', () => {
  it('p95 kesintisiz kare aralıklarından; uzun boşluk ölçüme girmez', () => {
    expect(yuzdelik([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], 95)).toBe(19);
    const o = new KareOlcer();
    let an = 0;
    for (let i = 0; i < 100; i++) {
      o.kaydet(an, 40, 60_000, 30);
      an += i % 10 === 0 ? 20 : 8;
    }
    o.kaydet(an + 5000, 41, 61_000, 31);
    const s = o.ozet();
    expect(s.p95Ms).toBe(20);
    expect(s.enCokCizim).toBe(41);
    expect(s.butceIcinde).toBe(false);
    o.sifirla();
    expect(o.ozet().kare).toBe(0);
  });
});
