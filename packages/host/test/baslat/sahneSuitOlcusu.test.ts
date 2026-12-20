// Astra bulgu 7: host kişisel kanadı süzmeden önce süit güney odalarının nötr doluluk ölçüsünü
// (`suitOdaDolulugu`: oda başına oturan sayısı; ad/kimlik yok) girdiye koyar; kayıt modunda yerleşim
// Toplantı Odası'nı bu ölçüyle kurar. Gerçek host yolu (sahneYerlesimi → kisiselSuz → çıkış sunumu) sınanır.
import { describe, expect, it } from 'vitest';
import {
  SahneYerlesimSonucuSemasi, SONUC_SOZLESMELERI, type OfisYaml, type SahneYerlesimGirdisi, type SahneYerlesimSonucu,
} from '@ofis/contracts';
import { suitOdaDolulugu, sahneYerlesimi } from '../../src/baslat/sahne.js';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc } from '../../src/db.js';
import { EnvanterDeposu } from '../../src/github/depo.js';
import { migrationUygula } from '../../src/migrations/index.js';
// Bütünleşik sınama: renderer'ın çağırdığı saf yerleşim (host bağımlılığı değil, yalnız test).
import { layout, onerilenOfis, suitOdaDolulugu as yerlesimOlcusu, TOPLANTI_ODA_ID } from '../../../yerlesim/src/index.js';
import type { LayoutGirdisi, Yerlesim } from '../../../yerlesim/src/index.js';

/** Yerleşim tohumundan ofis.yaml (yamlGirdisi'nin okuduğu alanlar) + üçüncü dolu kişisel oda + kişisel aktif proje. */
function tohumYaml(): OfisYaml {
  const g = onerilenOfis();
  const yaml = {
    surum: 4, ofis: { ad: 'T' },
    kurumlar: Object.fromEntries(g.kurumlar.map(({ id, ...k }) => [id, k])),
    odalar: [...g.odalar, { id: 'saglik', ad: 'Sağlık Asistanı', kurum: 'kisisel' }],
    calisanlar: [...g.calisanlar, { id: 'saglik-asistani', oda: 'saglik' }]
      .map((c) => ({ ...c, rol: 'r', saglayici: 'claude', hesap: 'h' })),
    projeler: Object.fromEntries([
      ...g.projeler.map(({ id, ...p }) => [id, p] as const),
      ['ev-butcesi', { kurum: 'kisisel', durum: 'aktif', oda: 'saglik' }] as const,
    ]),
  };
  return yaml as unknown as OfisYaml;
}

async function hostSahnesi(kayit: boolean): Promise<SahneYerlesimSonucu> {
  const db = dbAc(':memory:');
  try {
    migrationUygula(db);
    const yaml = tohumYaml();
    return await sahneYerlesimi({
      sunucu: { metotKaydet: () => undefined, kayitModu: { acik: kayit } } as never,
      db, etkin: () => yaml, ofisYamlYolu: '/yok/ofis.yaml', envanterDeposu: () => new EnvanterDeposu(db),
    });
  } finally {
    db.kapat();
  }
}

/** Kayıt modu çıkış hattı (takma ad sunumu) — renderer'a giden gövde. */
function cikistan(s: SahneYerlesimSonucu): SahneYerlesimSonucu {
  const mod = new KayitModu({ takmaAdlar: () => ({ Meanval: 'Kurum 1' }) });
  mod.ayarla(true);
  const sunum = SONUC_SOZLESMELERI['sahne.yerlesim']?.sunum;
  const y = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result: s }, baslangic: mod.anlik(), sunum }, mod);
  expect(y).toMatchObject({ ok: true });
  return SahneYerlesimSonucuSemasi.parse((y as { result: unknown }).result);
}

const kur = (s: SahneYerlesimSonucu): Yerlesim => {
  const g: LayoutGirdisi = s.girdi;
  return layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu: s.kayitModu, suitOdaDolulugu: s.girdi.suitOdaDolulugu });
};

describe('süit ölçüsü host yolunda (bulgu 7)', () => {
  it('ölçü süzgeçten önce hesaplanır: iki modda aynı, yalnız sayı; kayıt gövdesinde kişisel oda ve ad yok', async () => {
    const normal = await hostSahnesi(false);
    const kayit = await hostSahnesi(true);
    expect(normal.girdi.suitOdaDolulugu).toEqual([2, 2, 2]);
    expect(kayit.girdi.suitOdaDolulugu).toEqual(normal.girdi.suitOdaDolulugu);
    expect(kayit.girdi.odalar.some((o) => o.kurum === 'kisisel')).toBe(false);
    const metin = JSON.stringify(cikistan(kayit));
    for (const gizli of ['kisisel', 'Kişisel', 'saglik', 'Sağlık', 'kariyer', 'planlama', 'ev-butcesi', 'is-bulma']) {
      expect(metin).not.toContain(gizli);
    }
  });

  it('çıkış sunumu ölçüyü korur', async () => {
    expect(cikistan(await hostSahnesi(true)).girdi.suitOdaDolulugu).toEqual([2, 2, 2]);
  });

  it('3 dolu kişisel odalı tohum: host süzgecinden ve çıkıştan geçen kayıt girdisinde tüm odalar normal modla aynı yerde', async () => {
    const normal = kur(await hostSahnesi(false));
    const kayit = kur(cikistan(await hostSahnesi(true)));
    const kisisel = normal.odalar.filter((o) => o.kurumId === 'kisisel');
    expect(kisisel).toHaveLength(3);
    // Kimlikler kayıt modunda takma ad alır; geometri girdi sırasına bağlıdır, sırayla karşılaştırılır.
    const ortak = (y: Yerlesim) => y.odalar.filter((o) => o.kurumId !== 'kisisel' && o.id !== TOPLANTI_ODA_ID).map((o) => o.sinir);
    expect(ortak(kayit)).toEqual(ortak(normal));
    expect(kayit.sinirlar).toEqual(normal.sinirlar);
    expect(kayit.odalar.find((o) => o.id === TOPLANTI_ODA_ID)?.sinir).toEqual({
      x0: Math.min(...kisisel.map((o) => o.sinir.x0)), z0: kisisel[0]?.sinir.z0,
      x1: Math.max(...kisisel.map((o) => o.sinir.x1)), z1: kisisel[0]?.sinir.z1,
    });
  });
});

describe('suitOdaDolulugu (yerleşim oda seçimiyle aynı kural)', () => {
  const kurumlar = [{ id: 'm', ad: 'M' }, { id: 'kisisel', ad: 'K' }];
  const odalar = [{ id: 'a', ad: 'A', kurum: 'kisisel' }, { id: 'b', ad: 'B', kurum: 'kisisel' }, { id: 'c', ad: 'C', kurum: 'kisisel' }];

  it('odasız aktif kişisel proje ilk kişisel odaya; ortak alan, uzak ve başka kurum projesi sayılmaz; boş oda atlanır', () => {
    expect(suitOdaDolulugu({
      kurumlar, odalar,
      calisanlar: [{ id: 'x', oda: 'b' }],
      projeler: [
        { id: 'p1', kurum: 'kisisel', durum: 'aktif' },
        { id: 'p2', kurum: 'kisisel', durum: 'aktif', oda: 'b' },
        { id: 'p3', kurum: 'kisisel', durum: 'gecici', oda: 'c' },
        { id: 'p4', kurum: 'kisisel', durum: 'aktif', uzak: true },
        { id: 'p5', kurum: 'm', durum: 'aktif', oda: 'c' },
      ],
    })).toEqual([1, 2]);
  });

  it('kişisel kurum yok ya da arşivliyse ölçü boş; odasız kurumda sentetik kanat odası sayılır', () => {
    const p = [{ id: 'p', kurum: 'kisisel', durum: 'aktif' as const }];
    expect(suitOdaDolulugu({ kurumlar: [{ id: 'm', ad: 'M' }], odalar, calisanlar: [{ id: 'x', oda: 'a' }], projeler: p })).toEqual([]);
    expect(suitOdaDolulugu({ kurumlar: [{ id: 'kisisel', ad: 'K', arsiv: true }], odalar, calisanlar: [{ id: 'x', oda: 'a' }], projeler: p })).toEqual([]);
    expect(suitOdaDolulugu({ kurumlar, odalar: [], calisanlar: [], projeler: [...p, { id: 'q', kurum: 'kisisel', durum: 'aktif' }] })).toEqual([2]);
  });

  it('yerleşimin kesin ölçüsüyle aynı: prestij, yinelenen oda, başka kurum odası, sentetik kanat odası', () => {
    const t = onerilenOfis();
    const senaryolar: SahneYerlesimGirdisi[] = [
      t,
      { ...t, kurumlar: t.kurumlar.map((k) => ({ ...k, prestijli: false })) },
      {
        kurumlar, odalar: [{ id: 'a', ad: 'A' }, ...odalar, { id: 'b', ad: 'B2', kurum: 'm' }],
        calisanlar: [{ id: 'x', oda: 'a' }, { id: 'y', oda: 'b' }, { id: 'z', oda: 'c', tur: 'yonetim' }],
        projeler: [
          { id: 'p1', kurum: 'kisisel', durum: 'aktif', oda: 'a' },
          { id: 'p2', kurum: 'kisisel', durum: 'aktif', oda: 'yok' },
          { id: 'p3', kurum: 'm', durum: 'aktif', oda: 'b' },
        ],
      },
      { kurumlar, odalar: [{ id: 'm1', ad: 'M', kurum: 'm' }], calisanlar: [], projeler: [{ id: 'p', kurum: 'kisisel', durum: 'aktif' }] },
    ];
    for (const g of senaryolar) expect(suitOdaDolulugu(g)).toEqual(yerlesimOlcusu(g));
  });

  it('yerleşimin normal modda kişisel odalara oturttuğu sayılarla aynı (tohum, 3 oda)', async () => {
    const s = await hostSahnesi(false);
    const g = s.girdi;
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
    expect(s.girdi.suitOdaDolulugu).toEqual(y.odalar.filter((o) => o.kurumId === 'kisisel').map((o) => o.oturanlar.length));
  });
});
