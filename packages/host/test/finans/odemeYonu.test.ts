import { expect, it, vi } from 'vitest';
import { VadeListeSonucuSemasi, type OdemeYonu } from '@ofis/contracts';
import { dbAc } from '../../src/db.js';
import { finansSnapshotDeposuOlustur } from '../../src/finans/depo.js';
import { finansMetotlariKaydet } from '../../src/finans/kayit.js';
import { FinansServisi } from '../../src/finans/zamanlayici.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { migrationUygula } from '../../src/migrations/index.js';

const baglam = {
  baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
  kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
};

it('vade.liste hizmet kalemine ödeme yönünü ekler, kayıt modunda düşürür; toplam dışı boş tutar eksik sayılmaz', async () => {
  const db = dbAc(':memory:');
  try {
    migrationUygula(db);
    const simdi = Date.parse('2026-11-22T06:00:00Z');
    const hizmet = (id: string, type: 'alan_adi' | 'hosting' | 'bakim', amount: number | null, inTotals: boolean) => ({
      id, customer_id: 'c1', customer_name: 'Musteri Bir', type, period_end: '2026-12-01', is_active: true,
      amount, currency: 'TRY', in_totals: inTotals,
    });
    finansSnapshotDeposuOlustur(db).basariliKaydet({
      as_of: '2026-11-22T06:00:00Z', payments: [],
      services: [hizmet('srv-m', 'alan_adi', null, false), hizmet('srv-b', 'bakim', 1000, true), hizmet('srv-h', 'hosting', 500, true)],
    }, simdi);
    const yonler: Readonly<Record<string, OdemeYonu>> = { 'srv-m': 'musteri_oder', 'srv-b': 'tahsil_et' };
    const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmayan.sock', token: 'cd'.repeat(32), hostVersion: 'test' });
    const kaydet = vi.spyOn(sunucu, 'metotKaydet');
    finansMetotlariKaydet(sunucu, {
      finansServisi: new FinansServisi({ db, saat: () => simdi }), saat: () => simdi, odemeYonu: (id) => yonler[id],
    });
    const vade = kaydet.mock.calls.find(([ad]) => ad === 'vade.liste')?.[1];
    if (!vade) throw new Error('Vade RPC yok');
    const v = VadeListeSonucuSemasi.parse(await vade({}, baglam));
    expect(v.kalemler.map((k) => [k.kaynakId, k.tur, k.odemeYonu])).toEqual(expect.arrayContaining([
      ['srv-m', 'alan_adi', 'musteri_oder'], ['srv-b', 'bakim', 'tahsil_et'], ['srv-h', 'hosting', undefined],
    ]));
    expect(v.toplamlar.yenile).toMatchObject({ TRY: { toplamKurus: 150_000, adet: 2 }, eksikTutarAdedi: 0 });
    sunucu.kayitModu.ayarla(true);
    const gizli = VadeListeSonucuSemasi.parse(await vade({}, baglam));
    expect(gizli.kalemler.every((k) => k.odemeYonu === undefined)).toBe(true);
  } finally {
    db.kapat();
  }
});
