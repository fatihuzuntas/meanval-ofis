import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { KfinansRaporSemasi } from '@ofis/contracts';
import { dbAc } from '../../../src/db.js';
import { kfinans007 } from '../../../src/kisisel/kfinans/goc.js';
import { kfinansServisiKur, type KfinansKasaBaglantisi } from '../../../src/kisisel/kfinans/servis.js';

function kur() {
  const db = dbAc(':memory:');
  kfinans007.uygula(db);
  const anahtar = randomBytes(32);
  const kasa: KfinansKasaBaglantisi = {
    db,
    sifrele(tablo, id, veri) {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', anahtar, iv);
      c.setAAD(Buffer.from(`${tablo}:${id}`));
      return Buffer.concat([iv, c.update(JSON.stringify(veri)), c.final(), c.getAuthTag()]);
    },
    coz<T>(tablo: string, id: string, veri: Uint8Array, sema: z.ZodType<T>) {
      const b = Buffer.from(veri), c = createDecipheriv('aes-256-gcm', anahtar, b.subarray(0, 12));
      c.setAAD(Buffer.from(`${tablo}:${id}`)); c.setAuthTag(b.subarray(-16));
      const deger: unknown = JSON.parse(Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString());
      return sema.parse(deger);
    },
  };
  return { db, servis: kfinansServisiKur(() => kasa) };
}
const donem = { baslangic: '2026-01-01', bitis: '2026-12-31' };
const hareket = { tarih: '2026-03-01', yon: 'gelir', tutarKurus: 1234567, paraBirimi: 'TRY',
  odeyenKurum: 'ark', kategori: 'gelir', karsiTaraf: 'KANARYA_KARSI_TARAF', not: null, billId: null };
const gider = (tarih: string, kategori: string, tutarKurus: number, paraBirimi = 'TRY') =>
  ({ ...hareket, tarih, yon: 'gider', kategori, tutarKurus, paraBirimi, karsiTaraf: null, odeyenKurum: null });

describe('kişisel finans', () => {
  it('defteri şifreler ve dönem toplamı üretir', () => {
    const { db, servis } = kur();
    servis.kaydet(hareket);
    expect(servis.toplam(donem)).toEqual([{ paraBirimi: 'TRY', gelir: 1234567, gider: 0 }]);
    const satir = db.get<{ veri_enc: Uint8Array }>('SELECT veri_enc FROM ledger_entry');
    expect(Buffer.from(satir!.veri_enc).toString()).not.toContain('KANARYA_KARSI_TARAF');
    db.kapat();
  });

  it('yerel rapor: ay, para birimi ve kategori dökümü; önceki ayla aynı toplam hesabı', () => {
    const { db, servis } = kur();
    try {
      servis.kaydet(gider('2026-03-02', 'Market', 10000));
      servis.kaydet(gider('2026-03-20', 'Market', 2550));
      servis.kaydet(gider('2026-03-31', 'Kira', 500000));
      servis.kaydet(gider('2026-03-15', 'Yazılım', 2000, 'USD'));
      servis.kaydet({ ...hareket, tarih: '2026-03-10' });
      servis.kaydet(gider('2026-02-28', 'Market', 8000));
      servis.kaydet(gider('2026-02-10', 'Ulaşım', 3000));
      servis.kaydet(gider('2026-04-01', 'Market', 99999));
      const rapor = KfinansRaporSemasi.parse(servis.rapor('2026-03'));
      expect(rapor).toMatchObject({ ay: '2026-03', oncekiAy: '2026-02', satirSayisi: 5 });
      expect(rapor.paraBirimleri.map(p => p.paraBirimi)).toEqual(['TRY', 'USD']);
      const tl = rapor.paraBirimleri[0]!;
      // Toplamlar servis.toplam ile birebir aynı.
      expect(tl).toMatchObject({ gelir: 1234567, gider: 512550, oncekiGelir: 0, oncekiGider: 11000 });
      expect(servis.toplam({ baslangic: '2026-03-01', bitis: '2026-03-31' })).toContainEqual({ paraBirimi: 'TRY', gelir: 1234567, gider: 512550 });
      expect(tl.kategoriler).toEqual([
        { kategori: 'Kira', yon: 'gider', tutarKurus: 500000, adet: 1, oncekiKurus: 0 },
        { kategori: 'Market', yon: 'gider', tutarKurus: 12550, adet: 2, oncekiKurus: 8000 },
        { kategori: 'Ulaşım', yon: 'gider', tutarKurus: 0, adet: 0, oncekiKurus: 3000 },
        { kategori: 'gelir', yon: 'gelir', tutarKurus: 1234567, adet: 1, oncekiKurus: 0 },
      ]);
      expect(rapor.paraBirimleri[1]).toMatchObject({ gider: 2000, oncekiGider: 0, kategoriler: [{ kategori: 'Yazılım', tutarKurus: 2000 }] });
      expect(JSON.stringify(rapor)).not.toContain('KANARYA_KARSI_TARAF');
    } finally {
      db.kapat();
    }
  });

  it('ocak raporu önceki yılın aralığını kullanır; geçersiz ay reddedilir', () => {
    const { db, servis } = kur();
    try {
      servis.kaydet(gider('2025-12-31', 'Market', 700));
      const rapor = servis.rapor('2026-01');
      expect(rapor).toMatchObject({ ay: '2026-01', oncekiAy: '2025-12', satirSayisi: 0 });
      expect(rapor.paraBirimleri).toEqual([{ paraBirimi: 'TRY', gelir: 0, gider: 0, oncekiGelir: 0, oncekiGider: 700,
        kategoriler: [{ kategori: 'Market', yon: 'gider', tutarKurus: 0, adet: 0, oncekiKurus: 700 }] }]);
      expect(() => servis.rapor('2026-13')).toThrow();
    } finally {
      db.kapat();
    }
  });
});
