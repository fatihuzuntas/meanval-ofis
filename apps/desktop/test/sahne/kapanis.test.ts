// W9 kapanış: ekran uzayında etiket çakışması, M7 eksikleri (İş Kabul teslimi, dış CLI ziyaretçisi),
// M4 kabul 4 (İş Kabul → pod/masa, resim önizlemesi) ve d8 bulguları (demo sonu, tur, arşiv kutusu sürükleme).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import type { Olay } from '@ofis/contracts';
import { ZIYARETCI_IDLERI } from '@ofis/sahne-model';
import { describe, expect, it } from 'vitest';
import { onerilenOfis } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { cakismaCoz, kesisir, kutuHesapla, odaKapisi, odakOdasi } from '../../src/renderer/sahne/mantik/cakisma.js';
import type { EkranNoktasi } from '../../src/renderer/sahne/mantik/cakisma.js';
import { UZAK_AD_MESAFE, etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import type { Etiket } from '../../src/renderer/sahne/mantik/etiket.js';
import { onAyarKadraji } from '../../src/renderer/sahne/mantik/kamera.js';
import { BUTCE, KAMERA_FOV } from '../../src/renderer/sahne/mantik/sabitler.js';
import { arsivKutuAdaylari } from '../../src/renderer/sahne/mantik/surukle.js';
import { turDuraklari } from '../../src/renderer/sahne/mantik/tur.js';
import { ziyaretciYerleri } from '../../src/renderer/sahne/mantik/ziyaretci.js';

const demo = readFileSync(fileURLToPath(new URL('../../../../fixtures/demo/tanitim.jsonl', import.meta.url)), 'utf8');
const ofis = (type: string, yuk: Record<string, unknown>): Olay => ({ type, ts: 1, ...yuk } as Olay);
const W = 1600;
const H = 906;

function oynat(d: SahneDenetcisi, ms: number, her?: () => void): void {
  for (let t = 0; t < ms; t += 50) {
    d.adim(50);
    her?.();
  }
}

/** Ana ofis ön ayarındaki kamera ve plan (SahneIcerigi'ndeki projeksiyonun başsız eşi). */
function kameraPlani(d: SahneDenetcisi): { plan: Etiket[]; ekran: (e: Etiket) => EkranNoktasi | null; hedef: { x: number; z: number }; mesafe: number } {
  const k = onAyarKadraji(d.yerlesim, 'ana', W / H);
  const kamera = new PerspectiveCamera(KAMERA_FOV, W / H, 0.5, 800);
  kamera.position.set(...k.konum);
  kamera.lookAt(new Vector3(...k.hedef));
  kamera.updateMatrixWorld();
  const v = new Vector3();
  const ekran = (e: Etiket): EkranNoktasi | null => {
    const n = e.hedef.tur === 'karakter' ? d.basNoktasi(e.hedef.id) : v.set(e.hedef.x, e.hedef.y, e.hedef.z);
    if (!n) return null;
    v.copy(n).project(kamera);
    if (!(v.z < 1) || Math.abs(v.x) > 1.15 || Math.abs(v.y) > 1.15) return null;
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H };
  };
  const hedef = { x: k.hedef[0], z: k.hedef[2] };
  const plan = etiketPlani({
    yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), odakKurum: null,
    kameraHedef: hedef, kameraMesafe: k.mesafe, kisaEtiket: false,
  });
  return { plan, ekran, hedef, mesafe: k.mesafe };
}

function cakismaSayisi(plan: readonly Etiket[], ekran: (e: Etiket) => EkranNoktasi | null): number {
  const kutular = plan.flatMap((e) => {
    const n = ekran(e);
    return n ? [kutuHesapla(n, e)] : [];
  });
  let n = 0;
  kutular.forEach((a, i) => kutular.forEach((b, j) => {
    if (j > i && kesisir(a, b)) n++;
  }));
  return n;
}

const hap = (anahtar: string, tur: Etiket['tur'], x: number, y: number, ek: Partial<Etiket> = {}): [Etiket, EkranNoktasi] => [
  { anahtar, tur, ana: anahtar, ikinci: null, nokta: null, rozet: null, soluk: false, hedef: { tur: 'nokta', x: 0, y: 0, z: 0 }, ...ek },
  { x, y },
];

describe('etiket çakışması (ekran uzayı)', () => {
  it('öncelik: çalışan oda hapını iter; çakışan önce kısalır, sığmazsa gizlenir; bütçe aşılmaz', () => {
    const ciftler = [
      hap('o:oda', 'oda', 100, 100, { oda: 'oda', oncelik: 5 }),
      hap('k:a', 'karakter', 102, 100, { oncelik: 0, ikinci: 'çok uzun bir balon metni burada duruyor' }),
      hap('k:b', 'karakter', 200, 100, { ana: 'ruzgar-commerce-site', ikinci: 'Meanval', oncelik: 3 }),
      hap('k:c', 'karakter', 300, 100, { ana: 'yildiz-yardim-platform', oncelik: 3 }),
    ];
    const konum = new Map(ciftler.map(([e, n]) => [e.anahtar, n]));
    const sonuc = cakismaCoz(ciftler.map(([e]) => e), { ekran: (e) => konum.get(e.anahtar) ?? null, odakOda: 'oda', oda: () => null });
    const anahtarlar = sonuc.map((e) => e.anahtar);
    expect(anahtarlar).toContain('k:a');
    expect(anahtarlar).not.toContain('o:oda');
    expect(sonuc.find((e) => e.anahtar === 'k:a')?.ikinci).not.toBeNull();
    expect(sonuc.length).toBeLessThanOrEqual(ciftler.length);
    expect(cakismaSayisi(sonuc, (e) => konum.get(e.anahtar) ?? null)).toBe(0);
  });

  it('odak dışı odada binen çalışanlar tek toplu hapa iner (koşan kendi hapında); odak odasında tek tek kalır', () => {
    const ciftler = [
      hap('k:a', 'karakter', 100, 100, { oda: 'uzak' }), hap('k:b', 'karakter', 110, 104, { oda: 'uzak' }),
      hap('k:c', 'karakter', 120, 108, { oda: 'uzak', oncelik: 0 }), hap('o:uzak', 'oda', 140, 60, { oda: 'uzak' }),
      hap('k:d', 'karakter', 500, 100, { oda: 'yakin' }), hap('k:e', 'karakter', 500, 160, { oda: 'yakin' }),
    ];
    const konum = new Map(ciftler.map(([e, n]) => [e.anahtar, n]));
    const ekran = (e: Etiket) => konum.get(e.anahtar) ?? (e.anahtar === 't:uzak' ? { x: 140, y: 60 } : null);
    const sonuc = cakismaCoz(ciftler.map(([e]) => e), { ekran, odakOda: 'yakin', oda: () => ({ ad: 'Büyüme', x: 0, y: 0, z: 0 }) });
    const anahtarlar = sonuc.map((e) => e.anahtar);
    expect(anahtarlar).toContain('t:uzak');
    expect(sonuc.find((e) => e.anahtar === 't:uzak')?.ana).toBe('Büyüme · 2');
    expect(anahtarlar).toEqual(expect.arrayContaining(['k:c', 'k:d', 'k:e']));
    expect(anahtarlar).not.toContain('k:a');
    expect(anahtarlar).not.toContain('o:uzak');
  });

  it('önerilen ofis, ana ofis ön ayarı: çakışma çözülür, ≤ 40 hap, koşan çalışan görünür kalır', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    d.olayGonder(ofis('adim.basladi', { gorevId: 'g', runId: 'r1', calisanId: 'seo-geo', ozet: 'denetim' }));
    oynat(d, 300);
    const { plan, ekran, hedef } = kameraPlani(d);
    const once = cakismaSayisi(plan, ekran);
    const sonuc = cakismaCoz(plan, { ekran, odakOda: odakOdasi(d.yerlesim, hedef), oda: odaKapisi(d.yerlesim, (id) => d.adlar.oda(id)) });
    expect(once).toBeGreaterThan(0);
    expect(cakismaSayisi(sonuc, ekran)).toBe(0);
    expect(sonuc.length).toBeLessThanOrEqual(BUTCE.domEtiket);
    expect(sonuc.some((e) => e.anahtar === 'k:seo-geo')).toBe(true);
    d.birak();
  });

  it('uzak kamerada uzun proje adı kısalır; koşan karakterin adı kısalmaz', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    oynat(d, 100);
    const a = d.yerlesim.sinirlar.ana;
    const plan = etiketPlani({
      yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), odakKurum: null,
      kameraHedef: { x: (a.x0 + a.x1) / 2, z: 0 }, kameraMesafe: UZAK_AD_MESAFE + 1, kisaEtiket: false,
    });
    const ruzgar = plan.find((e) => e.anahtar === 'k:ruzgar-commerce-site');
    if (ruzgar) expect(ruzgar.ana.endsWith('…')).toBe(true);
    expect(plan.every((e) => e.ana.length <= 40)).toBe(true);
    d.birak();
  });
});

describe('M7 · İş Kabul teslimi ve dış CLI ziyaretçisi', () => {
  it('intake.teslim: İş Kabul dosyayla poddaki sorumluya yürür ve döner', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    d.olayGonder(ofis('intake.teslim', { calisanId: 'is-kabul', hedefCalisanId: 'bulut-anaokulu', projeId: 'bulut-anaokulu' }));
    let yurudu = false;
    oynat(d, 200, () => {
      yurudu ||= d.karakterDurumlari().some((k) => k.id === 'is-kabul' && k.yolda && k.gosterim.durum === 'dosya_teslim');
    });
    expect(yurudu).toBe(true);
    expect((d.yuruyus('is-kabul')?.length ?? 0)).toBeGreaterThan(1);
    oynat(d, 15_000);
    expect(d.karakterDurumlari().find((k) => k.id === 'is-kabul')?.yolda).toBe(false);
    d.birak();
  });

  it('ziyaretci.geldi: girişte terminal başında belirir, adı "Ziyaretçi" + sağlayıcı rozeti; çalışan sayılmaz; gidince kaybolur', () => {
    const d = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    const id = ZIYARETCI_IDLERI[0] ?? '';
    expect(d.basNoktasi(id)).toBeUndefined();
    d.olayGonder(ofis('ziyaretci.geldi', { saglayici: 'codex', projeId: 'acmeSite' }));
    oynat(d, 100);
    const bas = d.basNoktasi(id);
    const yer = ziyaretciYerleri(d.yerlesim)[0];
    expect(bas && yer && Math.hypot(bas.x - yer.x, bas.z - yer.z)).toBeLessThan(0.5);
    const tabelaX = d.yerlesim.tabelalar.find((t) => t.tur === 'ofis')?.x ?? 0;
    expect(yer && yer.x - tabelaX).toBeGreaterThan(0);
    expect(yer && yer.x - tabelaX).toBeLessThan(2);
    expect(d.nesneler.mobilya.laptopIndeksi.has(id)).toBe(true);
    expect(d.ozet().calisan).toBe(0);
    const { plan } = kameraPlani(d);
    const e = plan.find((x) => x.anahtar === `k:${id}`);
    expect(e?.ana).toBe('Ziyaretçi');
    expect(e?.rozet).toBe('Codex');
    expect(JSON.stringify(e)).not.toContain('acmeSite');
    d.olayGonder(ofis('ziyaretci.gitti', { saglayici: 'codex', projeId: 'acmeSite' }));
    // Geliş balonu en az 1,2 sn görünür (yönetmen kuralı); ardından ziyaretçi kaybolur.
    oynat(d, 1500);
    expect(d.basNoktasi(id)).toBeUndefined();
    d.birak();
  });
});

describe('M4 kabul 4 · resim çıktısı önizlemesi', () => {
  it('bitmiş koşunun resim artefaktı üreten karakterin üstünde küçük resimli hap olarak görünür ve süresi dolar', () => {
    const d = new SahneDenetcisi({ kayitModu: true, girdi: onerilenOfis });
    d.olayGonder(ofis('adim.basladi', { gorevId: 'g', runId: 'r-gorsel', calisanId: 'gorsel-uretici' }));
    d.olayGonder({ type: 'done', ts: 2, provider: 'codex', accountId: 'a', runId: 'r-gorsel', seq: 1, rapor: 'tamam' } as Olay);
    d.olayGonder(ofis('artifact.created', { artifactId: 'art-1', runId: 'r-gorsel', kind: 'image', mime: 'image/png', size: 9 }));
    oynat(d, 200);
    const ek = d.ekler().find((e) => e.tur === 'artefakt');
    expect(ek?.metin).toBe('Resim çıktısı');
    expect(typeof ek?.onizleme).toBe('number');
    const plan = kameraPlani(d).plan.find((e) => e.tur === 'artefakt');
    expect(plan?.onizleme).toBe(ek?.onizleme);
    oynat(d, 13_000);
    expect(d.ekler().some((e) => e.tur === 'artefakt')).toBe(false);
    d.birak();
  });
});

describe('d8 bulguları (sahne)', () => {
  it('demo bitince denetçi canlı kipe döner ve canlı olay yeniden işlenir', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    d.demoBaslat(demo, 8);
    oynat(d, 20_000);
    expect(d.kip).toBe('canli');
    d.olayGonder(ofis('adim.basladi', { gorevId: 'g', runId: 'r2', calisanId: 'hata-avcisi', ozet: 'x' }));
    oynat(d, 100);
    expect(d.karakterDurumlari().find((k) => k.id === 'hata-avcisi')?.gosterim.durum).toBe('basladi');
    d.birak();
  });

  it('tanıtım turu ana bina odalarının hepsine uğrar', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const odalar = turDuraklari(d.yerlesim, d.adlar).filter((r) => r.id.startsWith('oda:')).map((r) => r.id.slice(4));
    expect(odalar).toEqual(d.yerlesim.odalar.filter((o) => !o.gm).map((o) => o.id));
    d.birak();
  });

  it('arşiv rafındaki kutular 3B sürükleme adayıdır (arşivden çıkış)', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const adaylar = arsivKutuAdaylari(d.cizimYerlesimi, (id) => d.projeDurumu(id));
    expect(adaylar.map((a) => a.id)).toContain('birlift');
    expect(adaylar.every((a) => d.projeDurumu(a.id) === 'arsiv' && a.y > 0)).toBe(true);
    d.birak();
  });
});
