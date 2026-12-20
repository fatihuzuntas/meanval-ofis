// Müşteri yansıması senaryosu (sahte Showcase HTTP, dosya DB): eşitle → liste → kaynakta silme → işaretli;
// aynı DB ile ağsız yeniden açılış → liste son kesitle dolu, ağ çağrısı 0.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { KesitIstemcisi } from '../../src/musteri/istemci.js';
import { MusteriServisi } from '../../src/musteri/servis.js';
import { anahtarlar, dbKur, kesitTuret, sahteShowcase } from '../musteri/ortak.js';

let kok: string;
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'musteri-')); });
afterEach(async () => { await rm(kok, { recursive: true, force: true }); });

it('eşitle → kaynakta silme işaretlenir → bağlantısız açılışta liste son kesitle gelir, ağ 0', async () => {
  const yol = join(kok, 'ofis.db');
  const saat = () => Date.parse('2026-11-25T09:00:00.000Z');
  const db = dbKur(yol);
  const sahte = sahteShowcase();
  const servis = new MusteriServisi({ db, istemci: new KesitIstemcisi({ ag: sahte.ag, anahtarlar: anahtarlar(), saat }), saat });
  await servis.esitle();
  expect(servis.liste({ kapsam: 'tumu' }).musteriler).toHaveLength(2);

  sahte.yanit({ govde: kesitTuret((k) => { k.customers.splice(1, 1); }) });
  expect(await servis.esitle()).toMatchObject({ nesil: 2, degisti: true });
  expect(servis.liste().musteriler.map((m) => m.ad)).toEqual(['Ornek Musteri']);
  expect(servis.liste({ kapsam: 'tumu' }).musteriler.map((m) => [m.ad, m.kaynaktaSilindi])).toEqual([
    ['Ic Marka', true], ['Ornek Musteri', false],
  ]);
  db.kapat();

  // Yeniden açılış: hedef ve anahtar yok (bağlantısız); okuma ağsız.
  const db2 = dbKur(yol);
  const ag2 = sahteShowcase(null);
  const servis2 = new MusteriServisi({ db: db2, istemci: new KesitIstemcisi({ ag: ag2.ag, anahtarlar: anahtarlar(null), saat }), saat });
  const liste = servis2.liste({ kapsam: 'tumu' });
  expect(liste).toMatchObject({ nesil: 2, durum: 'eski', kesitAt: saat() });
  expect(liste.musteriler).toHaveLength(2);
  expect(servis2.detay({ musteriId: '11111111-1111-4111-8111-111111111111' }).hizmetler).toHaveLength(2);
  expect(ag2.istekler).toHaveLength(0);
  expect(sahte.istekler).toHaveLength(2);
  db2.kapat();
});
