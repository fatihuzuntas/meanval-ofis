// Nötr kalibrasyon taslağı rakam taşımaz; sahibe özgü ön doldurma host'tan (`onDolgu`) gelir ve taslağı ezer.
import { KalibrasyonGirdisiSemasi, KalibrasyonTaslagiSemasi } from '@ofis/contracts';
import type { KalibrasyonTaslagi } from '@ofis/contracts';
import { expect, it } from 'vitest';
import { KALIBRASYON_TASLAGI } from '../../src/renderer/sekmeler/finans/kalibrasyonTaslagi.js';
import { formuDoldur, girdiKur, kdvBazPuani } from '../../src/renderer/sekmeler/finans/kalibrasyonFormu.js';

const ON_DOLGU: KalibrasyonTaslagi = {
  saatlikKurus: 50_000, yuvarlamaKurus: 10_000, bazYil: 2030,
  siteBantlari: { backendsiz: { altKurus: 1_000_000, ustKurus: 2_000_000 }, backendli: { altKurus: 3_000_000, ustKurus: 4_000_000 } },
  bakimTarifesi: { paraBirimi: 'TRY', backendsizKurus: 100_000, backendliKurus: 200_000 },
};

it('nötr taslak geçerli bir taslaktır ve tarife rakamı taşımaz', () => {
  KalibrasyonTaslagiSemasi.parse(KALIBRASYON_TASLAGI);
  for (const k of ['saatlikKurus', 'yuvarlamaKurus', 'siteBantlari', 'bazYil']) expect(k in KALIBRASYON_TASLAGI).toBe(false);
  expect(KALIBRASYON_TASLAGI.bakimTarifesi).toBeNull();
  const d = formuDoldur(null);
  // Ön dolgusuz boş formda "Ön doldurulmuş taslak" şeridi çıkmaz.
  expect(d.taslaktan).toBe(false);
  expect(formuDoldur(null, {}).taslaktan).toBe(false);
  expect(d.form).toMatchObject({ saat: '', basamak: '', bsAlt: '', yil: '', tarifeYok: '', para: 'TRY', yon: 'yukari' });
});

it('onDolgu taslağı ezer, kayıtlı alan onDolgu\'yu ezer; form → girdi gidiş-dönüşü korunur', () => {
  const d = formuDoldur(null, ON_DOLGU);
  expect(d).toMatchObject({ taslaktan: true, form: { saat: '500,00', basamak: '100,00', yil: '2030', tarifeYok: '1000,00' } });
  const tam = KalibrasyonGirdisiSemasi.parse(girdiKur(d));
  expect(tam).toMatchObject({ saatlikKurus: 50_000, bazYil: 2030, siteBantlari: ON_DOLGU.siteBantlari });
  const kayitli = formuDoldur({ ...tam, saatlikKurus: 80_000 }, ON_DOLGU);
  expect(kayitli).toMatchObject({ taslaktan: false, form: { saat: '800,00' } });
});

it('alt ≥ üst bant ve geçersiz KDV gönderilmez (host eksik der); boş KDV ve tarife null', () => {
  const d = formuDoldur(null, ON_DOLGU);
  const g = girdiKur({ ...d, form: { ...d.form, bsAlt: '50000', kdv: '%20' } });
  expect('siteBantlari' in g).toBe(false);
  expect('kdvOraniBp' in g).toBe(false);
  const bos = girdiKur({ ...d, form: { ...d.form, tarifeYok: '', tarifeVar: '', kdv: '' } });
  expect(bos).toMatchObject({ bakimTarifesi: null, kdvOraniBp: null });
  expect(kdvBazPuani('20')).toBe(2000);
  expect(kdvBazPuani('101')).toBeNull();
});
