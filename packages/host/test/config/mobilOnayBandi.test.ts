// Meanval Cep: `mobil.roleUrl` ve `mobil.etkin` dış düzenlemeyle onaysız sıcak yüklenmez;
// bekleyen onayda eski değerle maskelenir, diğer mobil alanları serbesttir.
import { describe, expect, it } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { farkSiniflandir, ilkKurulumRiskleriniBul } from '../../src/config/onayBandi.js';
import { ilkKurulumMaskele, onayliIleMaskele } from '../../src/config/etkinDeger.js';

const ROLE_A = 'https://role-a.example.com/';
const ROLE_B = 'https://role-b.example.com/';

function hamYapilandirma(): Record<string, unknown> {
  return {
    surum: 4,
    ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis', saatDilimi: 'Europe/Istanbul' },
    kurumlar: {
      meanval: { ad: 'Meanval', takmaAd: 'Kurum A', renk: '#2F80ED' },
      kisisel: { ad: 'Kişisel', takmaAd: 'Özel', renk: '#56CCF2' },
    },
    hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }],
    odalar: [{ id: 'beyin', ad: 'Beyin' }],
    calisanlar: [
      { id: 'planlayici', oda: 'beyin', rol: 'Planlayıcı', saglayici: 'claude', hesap: 'claude-ana' },
    ],
    rutinler: [{ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'planlayici', etkin: true }],
  };
}

function mobilli(etkin = true): OfisYaml {
  return OfisYamlSemasi.parse({ ...hamYapilandirma(), mobil: { etkin, roleUrl: ROLE_A, isTtlSaat: 24 } });
}

const klon = (v: OfisYaml): OfisYaml => structuredClone(v);

describe('mobil alanları onay bandında', () => {
  it('roleUrl değişimi sir_hedefi onayı ister; maske eski adresi korur, serbest alanlar uygulanır', () => {
    const eski = mobilli();
    const yeni = klon(eski);
    yeni.mobil!.roleUrl = ROLE_B;
    yeni.mobil!.isTtlSaat = 48;
    yeni.ofis.ad = 'Yeni Ofis';

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli.map((d) => [d.yol, d.kategori])).toEqual([[['mobil', 'roleUrl'], 'sir_hedefi']]);
    expect(sonuc.serbest.map((d) => d.yol)).toEqual(expect.arrayContaining([['mobil', 'isTtlSaat'], ['ofis', 'ad']]));

    const maskeli = onayliIleMaskele(eski, yeni, sonuc.onayGerekli);
    expect(maskeli.mobil?.roleUrl).toBe(ROLE_A);
    expect(maskeli.mobil?.isTtlSaat).toBe(48);
    expect(maskeli.ofis.ad).toBe('Yeni Ofis');
  });

  it('etkin false → true kanal_degisikligi onayı ister; maskede false kalır', () => {
    const eski = mobilli(false);
    const yeni = klon(eski);
    yeni.mobil!.etkin = true;

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli.map((d) => [d.yol, d.kategori])).toEqual([[['mobil', 'etkin'], 'kanal_degisikligi']]);
    expect(sonuc.onayGerekli[0]?.aciklama).toBe('Telefon (Meanval) köprüsü etkinleştirildi');
    expect(onayliIleMaskele(eski, yeni, sonuc.onayGerekli).mobil?.etkin).toBe(false);
  });

  it('kapatma, push, isTtlSaat ve pushUfukGun değişimi serbesttir', () => {
    const eski = mobilli();
    const yeni = klon(eski);
    yeni.mobil!.etkin = false;
    yeni.mobil!.push = { takvim: true };
    yeni.mobil!.isTtlSaat = 96;
    yeni.mobil!.pushUfukGun = 3;

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli).toEqual([]);
    expect(sonuc.serbest.map((d) => d.yol)).toEqual(expect.arrayContaining([
      ['mobil', 'etkin'],
      ['mobil', 'push', 'takvim'],
      ['mobil', 'isTtlSaat'],
      ['mobil', 'pushUfukGun'],
    ]));
  });

  it('onaysız yeni mobil bloğu maskede silinir; aynı düzenlemedeki serbest alan korunur', () => {
    const eski = OfisYamlSemasi.parse(hamYapilandirma());
    const yeni = klon(eski);
    yeni.mobil = { etkin: true, roleUrl: ROLE_B };
    yeni.ofis.ad = 'Yeni Ofis';

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli.map((d) => [d.yol, d.kategori])).toEqual(expect.arrayContaining([
      [['mobil', 'etkin'], 'kanal_degisikligi'],
      [['mobil', 'roleUrl'], 'sir_hedefi'],
    ]));

    const maskeli = onayliIleMaskele(eski, yeni, sonuc.onayGerekli);
    expect(maskeli.mobil).toBeUndefined();
    expect(maskeli).not.toEqual(eski);
    expect(maskeli.ofis.ad).toBe('Yeni Ofis');

    const riskler = ilkKurulumRiskleriniBul(yeni);
    expect(riskler.map((d) => d.yol)).toEqual(expect.arrayContaining([['mobil', 'etkin'], ['mobil', 'roleUrl']]));
    const ilk = ilkKurulumMaskele(yeni, riskler);
    expect(ilk).not.toBeNull();
    expect(ilk?.mobil).toBeUndefined();
  });
});

describe('rutin açıklama metinleri', () => {
  it('var olan rutinde istem değişimi açıklamasıyla onay ister', () => {
    const ham = hamYapilandirma();
    const eski = { ...ham, rutinler: [{ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'planlayici', istem: 'A' }] } as OfisYaml;
    const yeni = { ...ham, rutinler: [{ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'planlayici', istem: 'B' }] } as OfisYaml;

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli.map((d) => [d.yol, d.aciklama])).toEqual([
      [['rutinler', 'sabah', 'istem'], 'Rutin talimatı değiştirildi'],
    ]);
  });

  it('var olan rutinden aralikGun ve istem silmek onay ister; maske onaylı değeri geri yazar', () => {
    const ham = hamYapilandirma();
    const temel = { id: 'sabah', her: 'gun', saat: '09:00', calisan: 'planlayici', etkin: true };
    const eski = OfisYamlSemasi.parse({ ...ham, rutinler: [{ ...temel, aralikGun: 30, istem: 'A' }] });
    const yeni = OfisYamlSemasi.parse({ ...ham, rutinler: [temel] });

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli.map((d) => d.yol)).toEqual(expect.arrayContaining([
      ['rutinler', 'sabah', 'aralikGun'], ['rutinler', 'sabah', 'istem'],
    ]));
    expect(sonuc.serbest).toEqual([]);
    expect(onayliIleMaskele(eski, yeni, sonuc.onayGerekli).rutinler?.[0]).toMatchObject({ aralikGun: 30, istem: 'A' });
  });

  it('var olan rutine kabulOlcutu eklemek, değiştirmek ve silmek onay ister; maske onaylı değeri geri yazar', () => {
    const ham = hamYapilandirma();
    const temel = { id: 'sabah', her: 'gun', saat: '09:00', calisan: 'planlayici', etkin: true };
    const olcutsuz = OfisYamlSemasi.parse({ ...ham, rutinler: [temel] });
    const a = OfisYamlSemasi.parse({ ...ham, rutinler: [{ ...temel, kabulOlcutu: 'A' }] });
    const b = OfisYamlSemasi.parse({ ...ham, rutinler: [{ ...temel, kabulOlcutu: 'B' }] });
    const beklenen = [[['rutinler', 'sabah', 'kabulOlcutu'], 'Rutin kabul ölçütü değiştirildi']];

    for (const [eski, yeni] of [[olcutsuz, a], [a, b], [a, olcutsuz]] as const) {
      const sonuc = farkSiniflandir(eski, yeni);
      expect(sonuc.onayGerekli.map((d) => [d.yol, d.aciklama])).toEqual(beklenen);
      expect(sonuc.serbest).toEqual([]);
    }
    const silme = farkSiniflandir(a, olcutsuz);
    expect(onayliIleMaskele(a, olcutsuz, silme.onayGerekli).rutinler?.[0]).toMatchObject({ kabulOlcutu: 'A' });
  });

  it('haftalığa geçip aralikGun silinince onay beklerken rutin her güne dönmez', () => {
    const ham = hamYapilandirma();
    const temel = { id: 'sabah', saat: '09:00', calisan: 'planlayici', etkin: true };
    const eski = OfisYamlSemasi.parse({ ...ham, rutinler: [{ ...temel, her: 'gun', aralikGun: 30 }] });
    const yeni = OfisYamlSemasi.parse({ ...ham, rutinler: [{ ...temel, her: 'hafta' }] });

    const sonuc = farkSiniflandir(eski, yeni);
    expect(onayliIleMaskele(eski, yeni, sonuc.onayGerekli).rutinler?.[0]).toMatchObject({ her: 'gun', aralikGun: 30 });
  });

  it('rutinin tamamını silmek onay istemez', () => {
    const ham = hamYapilandirma();
    const eski = OfisYamlSemasi.parse({
      ...ham, rutinler: [{ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'planlayici', aralikGun: 30, istem: 'A' }],
    });
    const yeni = OfisYamlSemasi.parse({ ...ham, rutinler: [] });

    expect(farkSiniflandir(eski, yeni).onayGerekli).toEqual([]);
  });
});
