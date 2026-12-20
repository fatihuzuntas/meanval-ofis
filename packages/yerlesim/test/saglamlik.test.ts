// İnceleme bulguları (23 Kas 2026): kimlik çakışmaları, prestijsiz odaların çalışanları, ortak oda kapasitesi.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GM_ID, PATRON_ODA_ID, PROJE_ODASI_KAPASITE, TOPLANTI_ODA_ID, layout, onerilenOfis,
} from '../src/index.js';
import type { LayoutGirdisi, OdaGirdisi, ProjeGirdisi, Yerlesim } from '../src/index.js';

const kur = (g: LayoutGirdisi, kayitModu = false): Yerlesim =>
  layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu });

/** YAML kimlik deseni (contracts `ofisYaml.ts`). */
const YAML_KIMLIK = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function benzersiz(y: Yerlesim): void {
  expect(new Set(y.yerler.map((r) => r.id)).size).toBe(y.yerler.length);
  expect(new Set(y.kapilar.map((k) => k.id)).size).toBe(y.kapilar.length);
  expect(new Set(y.odalar.map((o) => o.id)).size).toBe(y.odalar.length);
  expect(new Set(y.navGraph.dugumler.map((d) => d.id)).size).toBe(y.navGraph.dugumler.length);
}

describe('ortak alan kimlikleri YAML oda kimlikleriyle çakışmaz (bulgu 5)', () => {
  it('"gecici", "salon", "arsiv", "kart" kimlikli YAML odaları sahneyi bozmaz; çalışanlar oturur', () => {
    const g = onerilenOfis();
    const adlar = ['gecici', 'salon', 'arsiv', 'kart'];
    const odalar: OdaGirdisi[] = [...g.odalar, ...adlar.map((id) => ({ id, ad: id }))];
    const calisanlar = [...g.calisanlar, ...adlar.map((id) => ({ id: `${id}-rol`, oda: id }))];
    const projeler: ProjeGirdisi[] = [
      ...g.projeler.filter((p) => p.durum !== 'gecici'),
      { id: 'kutu', kurum: 'meanval', durum: 'arsiv' }, { id: 'uzak-kart', kurum: 'ark', durum: 'aktif', uzak: true },
    ];
    for (const kayit of [false, true]) {
      const y = kur({ ...g, odalar, calisanlar, projeler }, kayit);
      benzersiz(y);
      for (const id of adlar) expect(y.yerler.find((r) => r.sahip === `${id}-rol`)?.bolge, id).toBe(id);
    }
  });

  it('ortak alan yer ve kapı kimlikleri YAML desenine uyan bir oda kimliğinden türetilemez', () => {
    const y = kur(onerilenOfis());
    const ortak = y.yerler.filter((r) => r.kanatId === null);
    expect(ortak.length).toBeGreaterThan(0);
    for (const r of ortak) {
      const oda = /^yer:(.+):\d+$/.exec(r.id)?.[1];
      expect(oda === undefined || !YAML_KIMLIK.test(oda), r.id).toBe(true);
    }
    for (const k of y.kapilar.filter((d) => d.eksen === 'z')) expect(YAML_KIMLIK.test(k.id.slice('kapi:'.length)), k.id).toBe(false);
  });
});

describe('prestijsiz kurum odalarının çalışanları sahnede kalır (bulgu 6)', () => {
  /** Tohum + prestijsiz "musteri"; GM ve bir rol çalışanı müşteri odasında. */
  function gmMusteride(): LayoutGirdisi {
    const g = onerilenOfis();
    return {
      ...g,
      kurumlar: [...g.kurumlar, { id: 'musteri', ad: 'Müşteri' }],
      odalar: [...g.odalar, { id: 'musteri-oda', ad: 'Müşteri', kurum: 'musteri' }],
      calisanlar: [
        ...g.calisanlar.map((c) => (c.id === GM_ID ? { ...c, oda: 'musteri-oda' } : c)),
        { id: 'musteri-rol', oda: 'musteri-oda' },
      ],
    };
  }

  it('GM, GM odasına; rol çalışanı ortak çekirdeğe taşınır; kimse kaybolmaz', () => {
    const g = gmMusteride();
    for (const kayit of [false, true]) {
      const y = kur(g, kayit);
      benzersiz(y);
      const sahipler = new Set(y.yerler.map((r) => r.sahip));
      // Kayıt modunda Kişisel asistanlar çekirdeğe taşınmaz, hiç görünmez.
      const kisisel = ['is-bulma', 'cv-duzenleme', 'kisisel-asistan', 'hayat-planlama'];
      for (const c of g.calisanlar) expect(sahipler.has(c.id), c.id).toBe(!(kayit && kisisel.includes(c.id)));
      const gmYeri = y.yerler.find((r) => r.sahip === GM_ID);
      const gmOdasi = y.odalar.find((o) => o.id === gmYeri?.bolge);
      expect(gmOdasi).toMatchObject({ gm: true, kurumId: null, kanatId: 'cekirdek' });
      const rol = y.yerler.find((r) => r.sahip === 'musteri-rol');
      const rolOdasi = y.odalar.find((o) => o.id === rol?.bolge);
      expect(rolOdasi).toMatchObject({ kurumId: null, gm: false });
      expect(rolOdasi?.kanatId.startsWith('cekirdek')).toBe(true);
      expect(y.odalar.some((o) => o.kurumId === 'musteri')).toBe(false);
      expect(y.odalar.filter((o) => o.gm)).toHaveLength(1);
    }
  });

  it('GM odası çekirdekte varsa taşınan yönetim çalışanı oraya oturur', () => {
    const g = onerilenOfis();
    const y = kur({
      ...g,
      kurumlar: [...g.kurumlar, { id: 'musteri', ad: 'Müşteri' }],
      odalar: [...g.odalar, { id: 'musteri-oda', ad: 'Müşteri', kurum: 'musteri' }],
      calisanlar: [...g.calisanlar, { id: 'ikinci-mudur', oda: 'musteri-oda', tur: 'yonetim' }],
    });
    expect(y.yerler.find((r) => r.sahip === 'ikinci-mudur')?.bolge).toBe('yonetim');
    expect(y.odalar.filter((o) => o.gm).map((o) => o.id)).toEqual(['yonetim']);
  });
});

describe('üretilen patron/toplantı odaları YAML odalarını gölgelemez (bulgu 12)', () => {
  it('üretilen kimlikler YAML deseninin dışında', () => {
    expect(YAML_KIMLIK.test(PATRON_ODA_ID)).toBe(false);
    expect(YAML_KIMLIK.test(TOPLANTI_ODA_ID)).toBe(false);
  });

  it('"patron" ve "toplanti" kimlikli YAML odaları çalışanlarıyla sahnede kalır', () => {
    const g = onerilenOfis();
    const kurumlar = g.kurumlar.map((k) => ({ id: k.id, ad: k.ad }));
    const odalar: OdaGirdisi[] = [...g.odalar, { id: 'toplanti', ad: 'Toplantı' }, { id: 'patron', ad: 'Patron' }];
    const calisanlar = [...g.calisanlar, { id: 'sekreter', oda: 'toplanti' }, { id: 'asistan-2', oda: 'patron' }];
    for (const kayit of [false, true]) {
      const y = kur({ ...g, kurumlar, odalar, calisanlar }, kayit);
      benzersiz(y);
      expect(y.yerler.find((r) => r.sahip === 'sekreter')?.bolge).toBe('toplanti');
      expect(y.yerler.find((r) => r.sahip === 'asistan-2')?.bolge).toBe('patron');
      expect(y.odalar.find((o) => o.id === 'patron')).toMatchObject({ patron: false, oturanlar: ['asistan-2'] });
      expect(y.odalar.filter((o) => o.patron).map((o) => o.id)).toEqual([PATRON_ODA_ID]);
      expect(y.uyarilar.some((u) => u.includes('Yinelenen'))).toBe(false);
    }
  });
});

describe('ortak proje odası kapasitesi (bulgu 13)', () => {
  function musterili(n: number, ekOda: OdaGirdisi[], secim?: string): LayoutGirdisi {
    const g = onerilenOfis();
    return {
      ...g,
      kurumlar: [...g.kurumlar, { id: 'musteri', ad: 'Müşteri' }],
      odalar: [...g.odalar, ...ekOda],
      projeler: [
        ...g.projeler,
        ...Array.from({ length: n }, (_, i): ProjeGirdisi => ({ id: `m-${i}`, kurum: 'musteri', durum: 'aktif', oda: secim })),
      ],
    };
  }
  const ortakA: OdaGirdisi = { id: 'ortak-a', ad: 'Ortak A', tur: 'ortak-proje' };

  it('en az dolu YAML odası dolunca sentetik proje odasına geçilir', () => {
    const y = kur(musterili(5, [ortakA]));
    const proje = y.odalar.filter((o) => o.ortakProje);
    for (const o of proje) expect(o.oturanlar.length, o.id).toBeLessThanOrEqual(PROJE_ODASI_KAPASITE);
    expect(proje.map((o) => `${o.id}:${o.oturanlar.length}`)).toEqual(['ortak-a:4', 'proje-odasi-1:1']);
  });

  it('açıkça seçilen YAML odası doluysa proje başka ortak odaya alınır', () => {
    const y = kur(musterili(5, [ortakA, { id: 'ortak-b', ad: 'Ortak B', tur: 'ortak-proje' }], 'ortak-a'));
    const proje = y.odalar.filter((o) => o.ortakProje);
    expect(proje.map((o) => `${o.id}:${o.oturanlar.length}`)).toEqual(['ortak-a:4', 'ortak-b:1']);
    expect(y.uyarilar.some((u) => u.includes('"m-4"') && u.includes('dolu'))).toBe(true);
  });

  it('prestijsiz düzende odaBul da ortak oda kapasitesini aşmaz', () => {
    const g = musterili(5, [ortakA], 'ortak-a');
    const y = kur({ ...g, kurumlar: g.kurumlar.map((k) => ({ id: k.id, ad: k.ad })) });
    expect(y.odalar.find((o) => o.id === 'ortak-a')?.oturanlar).toHaveLength(PROJE_ODASI_KAPASITE);
    expect(y.yerler.find((r) => r.sahip === 'm-4')?.kurumId).toBe('musteri');
  });
});

describe('snapshot dosyaları 400 satır sınırında (bulgu 15)', () => {
  it('her snapshot dosyası ≤ 400 satır', () => {
    const dizin = new URL('./__snapshots__/', import.meta.url);
    const dosyalar = readdirSync(dizin);
    expect(dosyalar.length).toBeGreaterThan(1);
    for (const f of dosyalar) {
      expect(readFileSync(new URL(f, dizin), 'utf8').split('\n').length, f).toBeLessThanOrEqual(400);
    }
  });
});
