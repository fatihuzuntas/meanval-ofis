// Fable F1: uzaktan yetki bitleri (`uzaktanGuvenli`, `telegram.uzaktanCalistir`) dış düzenlemeyle
// onaysız sıcak yüklenmez; yetki_genisletme onayı ister ve bekleyen onayda eski değerle maskelenir.
import { describe, expect, it } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { farkSiniflandir, ilkKurulumRiskleriniBul } from '../../src/config/onayBandi.js';
import { ilkKurulumMaskele, onayliIleMaskele } from '../../src/config/etkinDeger.js';

function temel(): OfisYaml {
  return OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Ofis', takmaAd: 'Stüdyo', saatDilimi: 'Europe/Istanbul' },
    kurumlar: {
      meanval: { ad: 'Meanval', takmaAd: 'Kurum A', renk: '#2F80ED' },
      kisisel: { ad: 'Kişisel', takmaAd: 'Özel', renk: '#56CCF2' },
    },
    projeler: {
      web: {
        kurum: 'meanval', durum: 'aktif',
        calistir: [{ id: 'dev', ad: 'Geliştirme', komut: 'pnpm dev' }, { id: 'onizle', ad: 'Önizleme', komut: 'pnpm preview' }],
      },
      api: { kurum: 'meanval', durum: 'aktif', calistir: [{ id: 'dev', ad: 'API', komut: 'pnpm dev' }] },
    },
    telegram: { etkin: false, gelenKomutlar: true },
  });
}

const klon = (v: OfisYaml): OfisYaml => structuredClone(v);
const profil = (v: OfisYaml, proje: string, id: string) => v.projeler?.[proje]?.calistir?.find((p) => p.id === id);

describe('uzaktan yetki bitleri onay bandında (F1)', () => {
  it('uzaktanGuvenli: true ve uzaktanCalistir ekleme/değiştirme yetki_genisletme onayı ister', () => {
    const eski = temel();
    const yeni = klon(eski);
    profil(yeni, 'web', 'dev')!.uzaktanGuvenli = true;
    yeni.telegram!.uzaktanCalistir = { web: 'dev' };

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli.map((d) => [d.yol, d.kategori])).toEqual(expect.arrayContaining([
      [['projeler', 'web', 'calistir', 'dev', 'uzaktanGuvenli'], 'yetki_genisletme'],
      [['telegram', 'uzaktanCalistir', 'web'], 'yetki_genisletme'],
    ]));
    expect(sonuc.serbest).toEqual([]);

    const ikinci = klon(yeni);
    ikinci.telegram!.uzaktanCalistir = { web: 'onizle' };
    const degisme = farkSiniflandir(yeni, ikinci);
    expect(degisme.onayGerekli.map((d) => d.yol)).toEqual([['telegram', 'uzaktanCalistir', 'web']]);
  });

  it('uzaktan yetkiyi daraltmak (kaldırmak, false yapmak) serbesttir', () => {
    const eski = temel();
    profil(eski, 'web', 'dev')!.uzaktanGuvenli = true;
    eski.telegram!.uzaktanCalistir = { web: 'dev', api: 'dev' };
    const yeni = klon(eski);
    profil(yeni, 'web', 'dev')!.uzaktanGuvenli = false;
    yeni.telegram!.uzaktanCalistir = { api: 'dev' };
    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli).toEqual([]);
    expect(sonuc.serbest.length).toBe(2);
  });

  it('bekleyen onayda yetki bitleri onaylı değerle maskelenir; serbest alanlar korunur', () => {
    const onayli = temel();
    onayli.telegram!.uzaktanCalistir = { api: 'dev' };
    const yeni = klon(onayli);
    profil(yeni, 'web', 'dev')!.uzaktanGuvenli = true;
    yeni.telegram!.uzaktanCalistir = { api: 'onizle', web: 'dev' };
    yeni.projeler!.web!.calistir!.push({ id: 'yeni', ad: 'Yeni', komut: 'pnpm dev', uzaktanGuvenli: true });
    yeni.projeler!.web!.durum = 'beklemede';

    const { onayGerekli } = farkSiniflandir(onayli, yeni);
    const maskeli = onayliIleMaskele(onayli, yeni, onayGerekli);
    expect(maskeli.projeler?.web?.durum).toBe('beklemede');
    expect(profil(maskeli, 'web', 'dev')?.uzaktanGuvenli).toBeUndefined();
    expect(profil(maskeli, 'web', 'dev')?.komut).toBe('pnpm dev');
    expect(profil(maskeli, 'web', 'yeni')).toBeUndefined();
    expect(maskeli.telegram?.uzaktanCalistir).toEqual({ api: 'dev' });
  });

  it('ilk kurulumda (güvenilir taban yok) uzaktan yetki onaya düşer ve maskelenir', () => {
    const veri = temel();
    profil(veri, 'web', 'dev')!.uzaktanGuvenli = true;
    veri.telegram!.uzaktanCalistir = { web: 'dev' };
    const riskler = ilkKurulumRiskleriniBul(veri);
    expect(riskler.filter((r) => r.kategori === 'yetki_genisletme').map((r) => r.yol)).toEqual(expect.arrayContaining([
      ['projeler', 'web', 'calistir', 'dev', 'uzaktanGuvenli'],
      ['telegram', 'uzaktanCalistir', 'web'],
    ]));
    const maskeli = ilkKurulumMaskele(veri, riskler);
    expect(maskeli?.telegram?.uzaktanCalistir?.web).toBeUndefined();
    expect(maskeli?.projeler?.web?.calistir?.some((p) => p.uzaktanGuvenli === true)).toBe(false);
  });
});
