import { describe, expect, it } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { farkSiniflandir, ilkKurulumRiskleriniBul, yolMetni } from '../../src/config/onayBandi.js';
import { etkinDegerleriCoz, ilkKurulumMaskele, onayliIleMaskele } from '../../src/config/etkinDeger.js';

const CIHAZ = 'abcdef12-3456-7890-abcd-ef1234567890';

type Ayar = { cihaz?: string; kip?: 'serbest' | 'onayli' | 'kapali'; sorumluKip?: 'serbest' | 'onayli' | 'kapali' };

function yapilandirma(ayar: Ayar = {}): OfisYaml {
  return OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Meanval Ofis', saatDilimi: 'Europe/Istanbul' },
    kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    hesaplar: [
      { id: 'claude-ana', saglayici: 'claude', home: 'varsayilan', ...(ayar.cihaz ? { chromeCihazi: ayar.cihaz } : {}) },
      { id: 'codex-ana', saglayici: 'codex', home: 'varsayilan' },
      { id: 'agy-ana', saglayici: 'agy', home: 'varsayilan' },
    ],
    odalar: [{ id: 'beyin', ad: 'Beyin' }],
    projeler: {
      web: {
        kurum: 'meanval',
        durum: 'aktif',
        sorumlu: { saglayici: 'claude', hesap: 'claude-ana', ...(ayar.sorumluKip ? { tarayici: ayar.sorumluKip } : {}) },
      },
      api: { kurum: 'meanval', durum: 'aktif', sorumlu: { saglayici: 'codex', hesap: 'codex-ana' } },
    },
    calisanlar: [
      { id: 'yazar', oda: 'beyin', rol: 'Yazar', saglayici: 'claude', hesap: 'claude-ana', ...(ayar.kip ? { tarayici: ayar.kip } : {}) },
      { id: 'kodcu', oda: 'beyin', rol: 'Kodcu', saglayici: 'codex', hesap: 'codex-ana' },
      { id: 'gezgin', oda: 'beyin', rol: 'Gezgin', saglayici: 'agy', hesap: 'agy-ana' },
    ],
  });
}

function onayYollari(eski: OfisYaml, yeni: OfisYaml): string[] {
  return farkSiniflandir(eski, yeni).onayGerekli.map((d) => yolMetni(d.yol)).sort();
}

describe('tarayıcı onay bandı', () => {
  it('hesaba chromeCihazi eklemek hesap ve Claude çalışanı/sorumlusu için onay ister', () => {
    const sonuc = farkSiniflandir(yapilandirma(), yapilandirma({ cihaz: CIHAZ }));
    const yollar = sonuc.onayGerekli.map((d) => yolMetni(d.yol)).sort();
    expect(yollar).toEqual(['calisanlar.yazar.tarayici', 'hesaplar.claude-ana.chromeCihazi', 'projeler.web.sorumlu.tarayici']);
    expect(sonuc.onayGerekli.every((d) => d.kategori === 'yetki_genisletme')).toBe(true);
    const calisan = sonuc.onayGerekli.find((d) => yolMetni(d.yol) === 'calisanlar.yazar.tarayici');
    expect(calisan?.onceki).toBe('kapali');
    expect(calisan?.sonraki).toBe('serbest');
    const hesap = sonuc.onayGerekli.find((d) => yolMetni(d.yol) === 'hesaplar.claude-ana.chromeCihazi');
    expect(hesap?.aciklama).toContain('abcdef12');
    expect(hesap?.aciklama).not.toContain(CIHAZ);
  });

  it('chromeCihazi değişimi onaylı, kaldırma serbest', () => {
    const baska = 'ffffffff-0000-1111-2222-333333333333';
    expect(onayYollari(yapilandirma({ cihaz: CIHAZ }), yapilandirma({ cihaz: baska }))).toEqual([
      'hesaplar.claude-ana.chromeCihazi',
    ]);
    expect(onayYollari(yapilandirma({ cihaz: CIHAZ }), yapilandirma())).toEqual([]);
  });

  it('kip gevşetme onaylı, sıkılaştırma serbest', () => {
    const c = CIHAZ;
    expect(onayYollari(yapilandirma({ cihaz: c, kip: 'onayli' }), yapilandirma({ cihaz: c, kip: 'serbest' }))).toEqual([
      'calisanlar.yazar.tarayici',
    ]);
    expect(onayYollari(yapilandirma({ cihaz: c, kip: 'kapali' }), yapilandirma({ cihaz: c, kip: 'onayli' }))).toEqual([
      'calisanlar.yazar.tarayici',
    ]);
    expect(onayYollari(yapilandirma({ cihaz: c, kip: 'onayli' }), yapilandirma({ cihaz: c }))).toEqual([
      'calisanlar.yazar.tarayici',
    ]);
    expect(onayYollari(yapilandirma({ cihaz: c, sorumluKip: 'kapali' }), yapilandirma({ cihaz: c }))).toEqual([
      'projeler.web.sorumlu.tarayici',
    ]);
    expect(onayYollari(yapilandirma({ cihaz: c, kip: 'serbest' }), yapilandirma({ cihaz: c, kip: 'onayli' }))).toEqual([]);
    expect(onayYollari(yapilandirma({ cihaz: c, kip: 'serbest' }), yapilandirma({ cihaz: c, kip: 'kapali' }))).toEqual([]);
    expect(onayYollari(yapilandirma({ cihaz: c }), yapilandirma({ cihaz: c, sorumluKip: 'onayli' }))).toEqual([]);
  });

  it('chromeCihazi yokken kip değişikliği etkin değeri değiştirmez', () => {
    expect(farkSiniflandir(yapilandirma({ kip: 'kapali' }), yapilandirma({ kip: 'serbest' })).onayGerekli).toEqual([]);
  });

  it('Codex ve agy çalışanında etkin tarayici anahtarı yok', () => {
    const etkin = etkinDegerleriCoz(yapilandirma({ cihaz: CIHAZ }));
    const calisanlar = etkin.calisanlar as Record<string, unknown>[];
    expect(calisanlar.find((c) => c.id === 'yazar')?.tarayici).toBe('serbest');
    expect(calisanlar.find((c) => c.id === 'kodcu')).not.toHaveProperty('tarayici');
    expect(calisanlar.find((c) => c.id === 'gezgin')).not.toHaveProperty('tarayici');
    const projeler = etkin.projeler as Record<string, { sorumlu: Record<string, unknown> }>;
    expect(projeler.web?.sorumlu.tarayici).toBe('serbest');
    expect(projeler.api?.sorumlu).not.toHaveProperty('tarayici');
    expect(etkinDegerleriCoz(yapilandirma()).calisanlar).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'yazar', tarayici: 'kapali' })]),
    );
  });

  it('maskeleme cihazı kaldırır ve şemadan geçer', () => {
    const onayli = yapilandirma();
    const yeni = yapilandirma({ cihaz: CIHAZ });
    const maskeli = onayliIleMaskele(onayli, yeni, farkSiniflandir(onayli, yeni).onayGerekli);
    expect(OfisYamlSemasi.safeParse(maskeli).success).toBe(true);
    expect(maskeli.hesaplar?.find((h) => h.id === 'claude-ana')?.chromeCihazi).toBeUndefined();
    expect(farkSiniflandir(onayli, maskeli).onayGerekli).toEqual([]);
  });

  it('maskeleme kip gevşetmesini geri alır', () => {
    const onayli = yapilandirma({ cihaz: CIHAZ, kip: 'kapali', sorumluKip: 'onayli' });
    const yeni = yapilandirma({ cihaz: CIHAZ });
    const maskeli = onayliIleMaskele(onayli, yeni, farkSiniflandir(onayli, yeni).onayGerekli);
    expect(OfisYamlSemasi.safeParse(maskeli).success).toBe(true);
    expect(maskeli.calisanlar?.find((c) => c.id === 'yazar')?.tarayici).toBe('kapali');
    expect(maskeli.projeler?.web?.sorumlu?.tarayici).toBe('onayli');
  });

  it('ilk kurulumda chromeCihazi risk sayılır ve maskelenir', () => {
    const veri = yapilandirma({ cihaz: CIHAZ });
    const riskler = ilkKurulumRiskleriniBul(veri);
    const yollar = riskler.map((d) => yolMetni(d.yol));
    expect(yollar).toContain('hesaplar.claude-ana.chromeCihazi');
    expect(yollar).toContain('calisanlar.yazar.tarayici');
    const maskeli = ilkKurulumMaskele(veri, riskler);
    expect(maskeli).not.toBeNull();
    expect(maskeli?.hesaplar?.find((h) => h.id === 'claude-ana')?.chromeCihazi).toBeUndefined();
    expect(maskeli?.calisanlar?.find((c) => c.id === 'yazar')?.tarayici).toBe('kapali');
    expect(maskeli?.calisanlar?.find((c) => c.id === 'kodcu')?.tarayici).toBeUndefined();
  });
});
