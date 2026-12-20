// Canlı tur bulgu 18: sahne proje girdisi ofis.yaml proje adını (`ad`) taşır; etiket kimlik yerine adı gösterir.
// Kayıt modunda ad host'ta hiç konmaz, çıkış sunumu da (savunma katmanı) adı düşürür: sızıntı yok.
import { describe, expect, it } from 'vitest';
import {
  SahneYerlesimGirdisiSemasi, SahneYerlesimSonucuSemasi, SONUC_SOZLESMELERI, type OfisYaml, type SahneYerlesimSonucu,
} from '@ofis/contracts';
import { sahneYerlesimi, yamlGirdisi } from '../../src/baslat/sahne.js';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc } from '../../src/db.js';
import { EnvanterDeposu } from '../../src/github/depo.js';
import { migrationUygula } from '../../src/migrations/index.js';

const KANARYA = 'KanaryaProjeAdi';

function yaml(): OfisYaml {
  return {
    surum: 4, ofis: { ad: 'T' },
    kurumlar: { meanval: { ad: 'Meanval' } },
    projeler: {
      'kanarya-proje': { kurum: 'meanval', durum: 'aktif', ad: KANARYA },
      'adsiz-proje': { kurum: 'meanval', durum: 'beklemede' },
    },
  } as unknown as OfisYaml;
}

async function hostSahnesi(kayit: boolean): Promise<SahneYerlesimSonucu> {
  const db = dbAc(':memory:');
  try {
    migrationUygula(db);
    const y = yaml();
    return await sahneYerlesimi({
      sunucu: { metotKaydet: () => undefined, kayitModu: { acik: kayit } } as never,
      db, etkin: () => y, ofisYamlYolu: '/yok/ofis.yaml', envanterDeposu: () => new EnvanterDeposu(db),
    });
  } finally {
    db.kapat();
  }
}

function cikistan(sonuc: unknown): unknown {
  const mod = new KayitModu({ takmaAdlar: () => ({ Meanval: 'Kurum 1', 'kanarya-proje': 'Proje 1' }) });
  mod.ayarla(true);
  const sunum = SONUC_SOZLESMELERI['sahne.yerlesim']?.sunum;
  return cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result: sonuc }, baslangic: mod.anlik(), sunum }, mod);
}

describe('bulgu 18: sahne proje adı', () => {
  it('normal modda YAML proje adı girdiye girer; adsız proje ad almaz', () => {
    const g = SahneYerlesimGirdisiSemasi.parse(yamlGirdisi(yaml()));
    expect(g.projeler).toStrictEqual([
      { id: 'kanarya-proje', kurum: 'meanval', durum: 'aktif', ad: KANARYA },
      { id: 'adsiz-proje', kurum: 'meanval', durum: 'beklemede' },
    ]);
  });

  it('host normal modda adı gönderir', async () => {
    const s = await hostSahnesi(false);
    expect(s.girdi.projeler.find((p) => p.id === 'kanarya-proje')?.ad).toBe(KANARYA);
  });

  it('kayıt modunda host adı hiç koymaz ve çıkış gövdesinde ad yok', async () => {
    const s = await hostSahnesi(true);
    expect(JSON.stringify(s)).not.toContain(KANARYA);
    const y = cikistan(s);
    expect(y).toMatchObject({ ok: true });
    expect(JSON.stringify(y)).not.toContain(KANARYA);
  });

  it('kayıt modunda adla gelen gövdede bile sunum adı düşürür (savunma katmanı)', () => {
    const sonuc: SahneYerlesimSonucu = {
      girdi: {
        kurumlar: [{ id: 'meanval', ad: 'Meanval' }], odalar: [], calisanlar: [],
        projeler: [{ id: 'kanarya-proje', kurum: 'meanval', durum: 'aktif', ad: KANARYA }],
      },
      kayitModu: true, calisiyor: [], observedAt: 1,
    };
    const y = cikistan(sonuc);
    expect(y).toMatchObject({ ok: true });
    const s = SahneYerlesimSonucuSemasi.parse((y as { result: unknown }).result);
    expect(s.girdi.projeler).toStrictEqual([{ id: 'Proje 1', kurum: 'Kurum 1', durum: 'aktif' }]);
    expect(JSON.stringify(y)).not.toContain(KANARYA);
  });

  // Fable dalga 6 bulgu 7: ofis.yaml/intake proje adı 200'den uzun olabilir; sahne `Ad` en çok 200.
  it('200 karakterden uzun proje adı kırpılır; sahne girdisi şemadan düşmez', () => {
    const y = yaml();
    const uzun = `${'a'.repeat(199)}😀sonu`;
    (y.projeler as Record<string, { ad?: string }>)['kanarya-proje']!.ad = uzun;
    const g = SahneYerlesimGirdisiSemasi.safeParse(yamlGirdisi(y));
    expect(g.success).toBe(true);
    const ad = g.data?.projeler.find((p) => p.id === 'kanarya-proje')?.ad ?? '';
    expect(ad.length).toBeLessThanOrEqual(200);
    expect(uzun.startsWith(ad)).toBe(true);
    expect(ad).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(yamlGirdisi(y, true).projeler.every((p) => p.ad === undefined)).toBe(true);
  });
});
