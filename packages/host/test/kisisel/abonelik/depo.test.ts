import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AbonelikKaydetParamsSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dbAc } from '../../../src/db.js';
import { BellekAnahtarSaglayici } from '../../../src/kisisel/anahtar.js';
import { kasaAc, KasaKilitli, type Kasa } from '../../../src/kisisel/kasa.js';
import { yollariBelirle } from '../../../src/yollar.js';

const simdi = Date.parse('2028-01-31T21:10:00Z');
const ayarlar = AbonelikKaydetParamsSemasi.parse({
  kurum: 'kisisel', tur: 'ev', dongu: 'aylik', vade: '2028-01-31', etiket: 'FATURA-KANARYA-7f3a',
  saglayici: 'SAGLAYICI-KANARYA-7f3a', fqdn: 'fatura-kanarya-7f3a.example', tutarKurus: 734298,
});
let kasa: Kasa;
let veri: string;
let anahtar: BellekAnahtarSaglayici;

beforeEach(() => {
  veri = mkdtempSync(join(tmpdir(), 'ofis-fatura-'));
  anahtar = new BellekAnahtarSaglayici();
  kasa = kasaAc({ yollar: { veri }, anahtarSaglayici: anahtar });
});

afterEach(() => {
  kasa.kapat();
  rmSync(veri, { recursive: true, force: true });
});

it('önceki kasayı verileri koruyarak yükseltir ve alanları yalnız görünümde çözer', async () => {
  const yol = yollariBelirle({ veri }).kisiselDb;
  kasa.planEkle({ dilim: 'sabah', zamanlama: {}, saglik: { ad: 'KANARYA-ILAC-7f3a' } });
  const oku = dbAc(yol);
  try {
    expect(oku.get('PRAGMA user_version')).toEqual({ user_version: 1 });
    const depo = kasa.abonelik();
    const { deger: { id } } = depo.kaydet(ayarlar);
    expect(oku.get('PRAGMA user_version')).toEqual({ user_version: 2 });
    expect(oku.get('SELECT org_id, kind, cycle, next_due, typeof(veri_enc) AS saklama FROM bill WHERE id = ?', id))
      .toEqual({ org_id: 'kisisel', kind: 'ev', cycle: 'aylik', next_due: '2028-01-31', saklama: 'blob' });
    const yedek = join(veri, 'kisisel-yedek.db');
    await kasa.backup(yedek);
    for (const dosya of [yol, `${yol}-wal`, yedek]) {
      const icerik = readFileSync(dosya);
      for (const kanarya of [ayarlar.etiket, ayarlar.saglayici!, ayarlar.fqdn!, '734298', 'KANARYA-ILAC-7f3a']) {
        expect(icerik.includes(kanarya), dosya).toBe(false);
      }
    }
    kasa.kapat();
    kasa = kasaAc({ yollar: { veri }, anahtarSaglayici: anahtar });
    expect(kasa.abonelik().faturalar()).toMatchObject([{ id, etiket: ayarlar.etiket, tutarKurus: 734298 }]);
    expect(kasa.panelGorunumu()[0]?.saglik.deger.ad).toBe('KANARYA-ILAC-7f3a');
    kasa.kapat();
    kasa = kasaAc({ yollar: { veri }, anahtarSaglayici: new BellekAnahtarSaglayici() });
    expect(() => kasa.abonelik()).toThrow(KasaKilitli);
  } finally {
    oku.kapat();
  }
});

it('vade üzerinden idempotent ödeme yapar ve kısa ay sonrası sabit güne döner', () => {
  const depo = kasa.abonelik();
  const { deger: { id } } = depo.kaydet(ayarlar);
  expect(() => depo.odendi({ id, vade: '2028-02-01' }, simdi)).toThrow('açık vade dönemi değişti');
  const ilk = depo.odendi({ id, vade: ayarlar.vade }, simdi);
  expect(depo.odendi({ id, vade: ayarlar.vade }, simdi + 1000)).toEqual(ilk);
  expect(depo.faturalar()).toMatchObject([{ id, nextDue: '2028-02-29', olayDurumu: 'bekliyor' }]);
  depo.kaydet({ ...ayarlar, id, vade: '2028-02-29', etiket: 'Değişen etiket' });
  depo.odendi({ id, vade: '2028-02-29' }, simdi);
  expect(depo.faturalar()).toMatchObject([{ id, nextDue: '2028-03-31' }]);
  expect(() => depo.kaydet({ ...ayarlar, id })).toThrow('açık vade dönemi değişti');
  const db = dbAc(yollariBelirle({ veri }).kisiselDb);
  try {
    expect(db.all('SELECT due_date, paid_at, status FROM bill_occurrence ORDER BY due_date')).toEqual([
      { due_date: '2028-01-31', paid_at: simdi, status: 'odendi' }, { due_date: '2028-02-29', paid_at: simdi, status: 'odendi' },
    ]);
  } finally {
    db.kapat();
  }
});

it('kayıtlı bağı değiştirir, silmeyi tekrar kabul eder ve gelecek vadeyi kapatır', () => {
  const depo = kasa.abonelik();
  const { deger: { id } } = depo.kaydet(ayarlar);
  const bag = { id, kaynak: 'customer_service', kaynakId: 's1', iliski: 'iliskili', onay: 'onayli' } as const;
  depo.bagla(bag);
  depo.bagla({ ...bag, onay: 'ret' });
  expect(depo.baglar()).toEqual([{ billId: id, kaynak: 'customer_service', kaynakId: 's1', iliski: 'iliskili', onay: 'ret' }]);
  expect(depo.sil(id)).toEqual(depo.sil(id));
  expect(depo.faturalar()).toEqual([]);
  expect(depo.baglar()).toEqual([]);
});

it('Showcase dönemini kasa açılışları arasında saklar, bağ reddedilince temizler', () => {
  const depo = kasa.abonelik();
  const { deger: { id } } = depo.kaydet(ayarlar);
  const bag = { id, kaynak: 'customer_service', kaynakId: 's1', iliski: 'ayni', onay: 'onayli' } as const;
  depo.bagla(bag);
  const donem = { yerel: ayarlar.vade, yetkili: '2028-01-26' };
  depo.donemleriYaz(depo.baglar().map(satir => ({ ...satir, sonDonem: donem })));
  kasa.kapat();
  kasa = kasaAc({ yollar: { veri }, anahtarSaglayici: anahtar });
  expect(kasa.abonelik().baglar()).toMatchObject([{ sonDonem: donem }]);
  kasa.abonelik().bagla({ ...bag, onay: 'ret' });
  expect(kasa.abonelik().baglar()[0]?.sonDonem).toBeUndefined();
});
