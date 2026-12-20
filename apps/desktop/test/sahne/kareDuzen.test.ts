// Kare düzen renderer entegrasyonu (22 Kas 2026): patron süiti nesneleri, ofis tabelası, "YENİ İŞ" zemin yazısı,
// özel oda döşemesi, kayıt modu adları ve etiketlerin bina sınırı/patron camı çakışması.
import { PerspectiveCamera, Vector3 } from 'three';
import { TOPLANTI_ODA_ID, layout, onerilenOfis } from '@ofis/yerlesim';
import type { Yerlesim } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { mobilyaOrnekleri } from '../../src/renderer/sahne/kur/mobilyaOrnek.js';
import { TABELA_OLCU, tabelaKonumu } from '../../src/renderer/sahne/kur/ofis.js';
import { yapiOrnekleri } from '../../src/renderer/sahne/kur/yapiOrnek.js';
import { PIRINC_CERCEVE } from '../../src/renderer/sahne/kur/yapiDekor.js';
import { adlarKur } from '../../src/renderer/sahne/mantik/adlar.js';
import { PLAKA_OLCU, PLAKA_Y, amblemPlakalari } from '../../src/renderer/sahne/mantik/amblem.js';
import { binaSiniri, cakismaCoz, iceriIt, kutuHesapla } from '../../src/renderer/sahne/mantik/cakisma.js';
import type { EkranNoktasi } from '../../src/renderer/sahne/mantik/cakisma.js';
import { etiketPlani, odaHapNoktasi } from '../../src/renderer/sahne/mantik/etiket.js';
import type { Etiket } from '../../src/renderer/sahne/mantik/etiket.js';
import { CAM_YUKSEKLIK, KAMERA_FOV } from '../../src/renderer/sahne/mantik/sabitler.js';

const kur = (kayitModu: boolean): Yerlesim => {
  const g = onerilenOfis();
  return layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu });
};
const y = kur(false);
const yk = kur(true);
const icerde = (p: { x: number; z: number }, s: { x0: number; z0: number; x1: number; z1: number }): boolean =>
  p.x >= s.x0 && p.x <= s.x1 && p.z >= s.z0 && p.z <= s.z1;

describe('patron süiti ve ofis tabelası', () => {
  it('kişisel kanadın takvim/pano/posta kutusu/zil nesneleri patron camının dibine çizilmez', () => {
    const patron = y.odalar.find((o) => o.patron);
    if (!patron) throw new Error('patron odası yok');
    const kanat = y.kanatlar.find((k) => k.id === patron.kanatId);
    expect(kanat?.nesneler.length).toBeGreaterThan(0);
    const o = mobilyaOrnekleri(y);
    for (const n of kanat?.nesneler ?? []) {
      expect(o.kutular.some((k) => Math.abs(k.x - n.x) < 1e-6 && Math.abs(k.z - n.z) < 1e-6), n.tur).toBe(false);
    }
  });

  it('OFİS tabelası batı omurgasında: hiçbir odanın x aralığına ve patron camına binmez', () => {
    const t = y.tabelalar.find((r) => r.tur === 'ofis');
    if (!t) throw new Error('ofis tabelası yok');
    const [x, yy] = tabelaKonumu(t, y.sinirlar.ana.x0);
    const [en] = TABELA_OLCU;
    expect(yy).toBeGreaterThan(CAM_YUKSEKLIK);
    const ilkOda = Math.min(...y.odalar.map((o) => o.sinir.x0));
    expect(x + en / 2).toBeLessThan(ilkOda);
    expect(x - en / 2).toBeGreaterThan(y.sinirlar.ana.x0);
  });
});

describe('Yeni İş zemin yazısı', () => {
  it('yalnız hazır (boş) podlarda; pod camının ve Yeni İş bölgesinin içinde', () => {
    const o = yapiOrnekleri(y);
    const hazir = y.yanBina.hazirPodlar;
    expect(hazir.length).toBeGreaterThan(0);
    expect(o.podZemin).toHaveLength(hazir.length);
    const gecici = y.yanBina.bolgeler.find((b) => b.id === 'gecici');
    if (!gecici) throw new Error('Yeni İş yok');
    for (const [i, yazi] of o.podZemin.entries()) {
      const pod = hazir[i];
      if (!pod) continue;
      const w = (yazi.sx ?? 0) / 2;
      const d = (yazi.sz ?? 0) / 2;
      for (const s of [pod.sinir, gecici.sinir]) {
        expect(yazi.x - w).toBeGreaterThanOrEqual(s.x0);
        expect(yazi.x + w).toBeLessThanOrEqual(s.x1);
        expect(yazi.z - d).toBeGreaterThanOrEqual(s.z0);
        expect(yazi.z + d).toBeLessThanOrEqual(s.z1);
      }
    }
    for (const p of y.yanBina.podlar) expect(o.podZemin.some((z) => icerde(z, p.sinir))).toBe(false);
  });
});

describe('özel oda döşemesi', () => {
  it('prestij odası: arka duvar ortasında büyük plaka, kurum renkli bordürlü halı ve pirinç çizgi, toplantı masası', () => {
    const plakalar = amblemPlakalari(y);
    expect(plakalar).toHaveLength(4);
    expect(PLAKA_OLCU).toBeGreaterThanOrEqual(1.2);
    expect(PLAKA_Y + PLAKA_OLCU / 2).toBeLessThan(CAM_YUKSEKLIK);
    const dekor = yapiOrnekleri(y).dekor;
    const m = mobilyaOrnekleri(y);
    for (const p of plakalar) {
      const oda = y.odalar.find((r) => r.id === p.odaId);
      const kanat = y.kanatlar.find((k) => k.id === oda?.kanatId);
      if (!oda || !kanat?.renk) throw new Error('eksik');
      const renk = kanat.renk.toLowerCase();
      expect(dekor.some((d) => String(d.renk).toLowerCase() === renk && icerde(d, oda.sinir)), oda.id).toBe(true);
      expect(dekor.some((d) => d.renk === PIRINC_CERCEVE && icerde(d, oda.sinir)), oda.id).toBe(true);
      // Masanın koltukları dışında en az 4 toplantı koltuğu.
      const koltuk = m.koltuklar.filter((k) => icerde(k, oda.sinir)).length;
      expect(koltuk, oda.id).toBeGreaterThanOrEqual(4);
    }
  });

  it('patron odası oda genişliğine göre döşenir: batıda toplantı köşesi, doğuda oturma köşesi, odanın içinde', () => {
    const oda = y.odalar.find((o) => o.patron);
    if (!oda) throw new Error('patron odası yok');
    const m = mobilyaOrnekleri(y);
    const icindeki = m.koltuklar.filter((k) => icerde(k, oda.sinir));
    const mx = (oda.masa.x0 + oda.masa.x1) / 2;
    expect(icindeki.filter((k) => k.x < oda.masa.x0 - 0.5).length).toBeGreaterThanOrEqual(4);
    expect(m.kutular.filter((k) => icerde(k, oda.sinir) && k.x > oda.masa.x1 + 0.5).length).toBeGreaterThan(8);
    for (const k of m.kutular.filter((r) => Math.abs(r.x - mx) < (oda.sinir.x1 - oda.sinir.x0) / 2 && r.z > oda.sinir.z0 && r.z < oda.sinir.z1)) {
      expect(k.x).toBeGreaterThanOrEqual(oda.sinir.x0);
      expect(k.x).toBeLessThanOrEqual(oda.sinir.x1);
    }
  });

  it('kayıt modunda Toplantı Odası nötr: uzun toplantı masası, kurum rengi yok, adı kayıt modunda da görünür', () => {
    const oda = yk.odalar.find((o) => o.id === TOPLANTI_ODA_ID);
    if (!oda) throw new Error('toplantı odası yok');
    expect(oda.kurumId).toBeNull();
    const m = mobilyaOrnekleri(yk);
    expect(m.koltuklar.filter((k) => icerde(k, oda.sinir)).length).toBeGreaterThanOrEqual(8);
    expect(adlarKur(yk, [], true).oda(oda.id)).toBe('Toplantı Odası');
  });
});

describe('etiketler', () => {
  it('kayıt modu kanat adları: çekirdek parçaları "Ortak çekirdek", aynı kurumun kanatları aynı takma ad, süit nötr', () => {
    const a = adlarKur(yk, [], true);
    for (const k of yk.kanatlar) {
      if (k.id.startsWith('cekirdek')) expect(a.kanat(k.id)).toBe('Ortak çekirdek');
      else if (k.kurumId === null) expect(a.kanat(k.id)).toBe(k.ad);
      else expect(a.kanat(k.id)).toMatch(/^Kurum [A-Z]$/);
    }
    const meanval = yk.kanatlar.filter((k) => k.kurumId === 'meanval').map((k) => a.kanat(k.id));
    expect(meanval.length).toBeGreaterThan(1);
    expect(new Set(meanval).size).toBe(1);
    const metin = JSON.stringify(yk.kanatlar.map((k) => a.kanat(k.id)));
    for (const ad of ['Meanval', 'ARK', 'Selvi', 'Atlas']) expect(metin).not.toContain(ad);
  });

  it('süitin güney odalarının hapı kendi camına iner: koridorun karşısındaki patron camına izdüşmez', () => {
    const patron = y.odalar.find((o) => o.patron);
    if (!patron) throw new Error('patron odası yok');
    const guney = y.odalar.filter((o) => o.taraf === 'guney' && o.kanatId === patron.kanatId);
    expect(guney.length).toBeGreaterThan(0);
    const [W, H] = [1280, 760];
    for (const o of guney) {
      const n = odaHapNoktasi(y, o);
      expect(n.y).toBeLessThan(CAM_YUKSEKLIK);
      for (const m of [20, 30, 45]) for (const ku of [40, 55]) {
        const c = new PerspectiveCamera(KAMERA_FOV, W / H, 0.5, 800);
        const k = (ku * Math.PI) / 180;
        c.position.set(n.x, m * Math.cos(k), n.z + m * Math.sin(k));
        c.lookAt(n.x, 0, n.z);
        c.updateMatrixWorld();
        const ekran = (x: number, yy: number, z: number) => {
          const q = new Vector3(x, yy, z).project(c);
          return { x: (q.x * 0.5 + 0.5) * W, y: (-q.y * 0.5 + 0.5) * H };
        };
        // Hap (~17 px) çapanın üstünde; patron camının dibi (zemin) daha yukarıda kalır.
        const hap = ekran(n.x, n.y, n.z);
        const camDibi = ekran(n.x, 0, patron.sinir.z1);
        expect(hap.y - 17, `${o.id} m=${m} ku=${ku}`).toBeGreaterThan(camDibi.y);
      }
    }
  });

  it('uzak üst görünüm: haplar bina sınırının içine itilir (dış duvar dışına taşmaz)', () => {
    const d = new SahneDenetcisi({ kayitModu: false });
    d.adim(16);
    const yer = d.yerlesim;
    const a = yer.sinirlar.ana;
    const [W, H] = [1400, 850];
    const c = new PerspectiveCamera(KAMERA_FOV, W / H, 0.5, 800);
    const [cx, cz] = [(a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2];
    c.position.set(cx, 120 * Math.cos(0.35), cz + 120 * Math.sin(0.35));
    c.lookAt(cx, 0, cz);
    c.updateMatrixWorld();
    const izdus = (x: number, yy: number, z: number): EkranNoktasi | null => {
      const q = new Vector3(x, yy, z).project(c);
      return q.z < 1 ? { x: (q.x * 0.5 + 0.5) * W, y: (-q.y * 0.5 + 0.5) * H } : null;
    };
    const ekran = (e: Etiket): EkranNoktasi | null => {
      const n = e.hedef.tur === 'karakter' ? d.basNoktasi(e.hedef.id) : new Vector3(e.hedef.x, e.hedef.y, e.hedef.z);
      return n ? izdus(n.x, n.y, n.z) : null;
    };
    const sinir = binaSiniri(yer, izdus);
    if (!sinir) throw new Error('sınır yok');
    const plan = etiketPlani({
      yerlesim: yer, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(),
      odakKurum: null, kameraHedef: { x: cx, z: cz }, kameraMesafe: 120, kisaEtiket: false,
    });
    const sinirsiz = cakismaCoz(plan, { ekran, odakOda: null, oda: () => null });
    const sinirli = cakismaCoz(plan, { ekran, odakOda: null, oda: () => null, sinir });
    // Sınırsız çözümde dışarı taşan hap var; sınırlı çözümde hiçbiri taşmaz.
    const tasan = (l: readonly Etiket[]) => l.filter((e) => {
      const n = ekran(e);
      const it = n === null ? null : iceriIt(kutuHesapla(n, e), sinir);
      return n !== null && (it === null || Math.abs(it.dx) > 0.5 || Math.abs(it.dy) > 0.5);
    });
    expect(tasan(sinirsiz).length).toBeGreaterThan(0);
    expect(tasan(sinirli).map((e) => e.anahtar)).toEqual([]);
    // İçeri itme kısaltır/kaydırır; yalnız içeride yer bulamayan çakışan hap gizlenir.
    expect(sinirli.length).toBeGreaterThanOrEqual(sinirsiz.length * 0.85);
    d.birak();
  });
});
