import { expect, it } from 'vitest';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import { H2, M1 } from '../oneri/ortak.js';
import { bakimKesiti, bekciKur, gunAni } from './ortak.js';

it('20 gün boşlukta açılış 09.00’i beklemez, tek taslak üretir ve aynı gün işi yinelemez', () => {
  const k = bekciKur();
  try {
    expect(k.bakim.tara()).toMatchObject({ acilanAdet: 1 });
    const fiyat = k.oneri.servis.liste({ tur: 'fiyat' }).kartlar[0];
    if (fiyat === undefined) throw new Error('Fiyat eksik');
    k.durum.simdi = gunAni('2026-12-15') - 60_000;
    k.bakim.gunlukTik(k.durum.simdi, true);
    const acik = k.oneri.servis.liste();
    expect(acik.kartlar).toMatchObject([{ tur: 'yenileme_taslagi', hizmetId: H2, veri: { adim: 'taslak' } }]);
    expect(k.oneri.servis.kart(fiyat.id).durum).toBe('gecersiz');
    expect(k.bakim.durum()).toMatchObject({ sonTaramaGunu: '2026-12-15', kacanGun: 19, enAcilOneriId: acik.kartlar[0]?.id });
    expect(k.bakim.tara()).toEqual({ taramaGunu: '2026-12-15', acilanAdet: 0, kapananAdet: 0 });
    expect(k.oneri.servis.liste()).toEqual(acik);
    expect(k.bakim.serit(M1)).toMatchObject({ baslangicAy: '2026-10', aylar: 12, bakim: { hizmetId: H2, kokGun: '2025-01-05' } });
  } finally {
    k.db.kapat();
  }
});

it('bayat ya da v2 yansımada kart açmaz ve açık kartı korur', () => {
  const k = bekciKur();
  try {
    k.durum.guncel = false;
    expect(k.bakim.tara().acilanAdet).toBe(0);
    k.durum.guncel = true;
    k.bakim.tara();
    const acik = k.oneri.servis.liste();
    k.durum.simdi = gunAni('2026-12-08');
    k.durum.guncel = false;
    k.bakim.gunlukTik();
    k.durum.guncel = true;
    k.db.run('UPDATE yansima_durumu SET kesit_surumu = 2');
    k.bakim.gunlukTik();
    expect(k.oneri.servis.liste()).toEqual(acik);
    expect(k.bakim.durum().sonTaramaGunu).toBe('2026-11-25');
  } finally {
    k.db.kapat();
  }
});

it('aynı gün yeni nesilde kapsam dışı kart kapanır, yerel fiyat onayı onaydan önce yazılmaz', async () => {
  const k = bekciKur();
  try {
    k.bakim.tara();
    const fiyat = k.oneri.servis.liste({ tur: 'fiyat' }).kartlar[0];
    if (fiyat === undefined) throw new Error('Fiyat eksik');
    const u = new OneriUygulayici({
      db: k.db, servis: k.oneri.servis, bakim: () => k.bakim, esitle: () => { throw new Error('Yerel karar ağ çağırdı'); },
      defter: { hedef: () => null, bitis: async () => { throw new Error('Ağ çağrısı'); }, hizmetGuncelle: async () => { throw new Error('Ağ çağrısı'); } },
      bag: { ekle: () => { throw new Error('Bağ işlemi'); } }, yansimaHedefi: () => null, configOzeti: () => null,
      saat: () => k.durum.simdi,
    });
    const p = u.onizle({ oneriId: fiyat.id, girdi: { eylem: 'fiyat_onayi', tutar: 700000 } });
    if (p.onayId === null || p.hash === null) throw new Error('Fiyat onayı eksik');
    expect(k.bakim.depo.fiyatKararlari()).toEqual([]);
    await expect(u.uygula({ oneriId: fiyat.id })).rejects.toMatchObject({ kod: 'onizleme_bayat' });
    await expect(u.uygula({ oneriId: fiyat.id, onayId: p.onayId, hash: p.hash })).resolves.toMatchObject({ kart: { durum: 'uygulandi' } });
    expect(k.bakim.depo.fiyatKararlari()).toMatchObject([{ fiyat_kurus: 700000, fiyat_kaynagi: 'elle' }]);
    k.durum.simdi = gunAni('2026-12-06');
    expect(k.bakim.tara().acilanAdet).toBe(1);
    expect(k.oneri.servis.liste().kartlar).toMatchObject([{ veri: { tur: 'yenileme_taslagi', tutarKurus: 700000 } }]);
    const yeni = bakimKesiti();
    yeni.content_hash = 'e'.repeat(64);
    const m = yeni.customers.find((s) => s.id === M1);
    if (m === undefined) throw new Error('Müşteri eksik');
    m.relationship = 'ic_marka';
    k.musteri.kesitUygula(yeni, k.musteri.durum().hedef ?? '', k.durum.simdi);
    expect(k.bakim.tara()).toMatchObject({ acilanAdet: 0, kapananAdet: 1 });
    expect(k.oneri.servis.liste().kartlar).toEqual([]);
  } finally {
    k.db.kapat();
  }
});
