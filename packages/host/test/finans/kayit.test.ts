import { expect, it, vi } from 'vitest';
import { FinansYenileSonucuSemasi, VadeListeSonucuSemasi } from '@ofis/contracts';
import { dbAc } from '../../src/db.js';
import { finansSnapshotDeposuOlustur } from '../../src/finans/depo.js';
import { finansMetotlariKaydet } from '../../src/finans/kayit.js';
import { FinansServisi } from '../../src/finans/zamanlayici.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';

it('kayıt modu Finans ve Vade RPC sonuçlarındaki adsız sözlük dışı domaini ve sahibini gizler', async () => {
  const db = dbAc(':memory:');
  try {
    migrationUygula(db);
    const simdi = Date.parse('2026-11-22T06:00:00Z');
    const domain = 'kanarya-dogal-alan.example';
    finansSnapshotDeposuOlustur(db).basariliKaydet({
      as_of: '2026-11-22T06:00:00Z', payments: [], services: [],
      domains: [{ domain, domain_owner: 'GERCEK SAHIP', domain_expiry_date: '2026-11-23',
        customer_id: 'crm-kanarya', customer_name: 'GERCEK MUSTERI' }],
    }, simdi);
    const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmayan.sock', token: 'cd'.repeat(32), hostVersion: 'test' });
    const kaydet = vi.spyOn(sunucu, 'metotKaydet');
    const finansServisi = new FinansServisi({ db, saat: () => simdi });
    finansMetotlariKaydet(sunucu, { finansServisi, saat: () => simdi });
    const finans = kaydet.mock.calls.find(([ad]) => ad === 'finans.yenile')?.[1];
    const vade = kaydet.mock.calls.find(([ad]) => ad === 'vade.liste')?.[1];
    if (!finans || !vade) throw new Error('RPC yok');
    const cagri = {
    baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
    kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
  };
    expect(await vade({}, cagri)).toMatchObject({ kalemler: [{ kaynakId: expect.stringContaining(domain), alanAdi: domain }] });
    sunucu.kayitModu.ayarla(true);
    const f = FinansYenileSonucuSemasi.parse(await finans({ elle: false }, cagri));
    const v = VadeListeSonucuSemasi.parse(await vade({}, cagri));
    expect(f.hizmetler).toMatchObject([{ alanAdi: null, domainSahibi: null }]);
    expect(v.kalemler[0]?.kaynakId).toBe(f.hizmetler[0]?.id);
    expect(JSON.stringify([f, v])).not.toMatch(/kanarya|GERCEK/i);
  } finally {
    db.kapat();
  }
});

it('olay sonrasında kullanılan elle:false çağrısı yerel anlığı döndürür ve yenileme çalıştırmaz', async () => {
  const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmayan.sock', token: 'cd'.repeat(32), hostVersion: 'test' });
  const kaydet = vi.spyOn(sunucu, 'metotKaydet');
  const finansServisi = new FinansServisi();
  const yenile = vi.spyOn(finansServisi, 'yenile');
  finansMetotlariKaydet(sunucu, { finansServisi });
  const finans = kaydet.mock.calls.find(([ad]) => ad === 'finans.yenile')?.[1];
  if (!finans) throw new Error('Finans RPC yok');
  const baglam = {
    baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
    kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
  };
  expect(await finans({ elle: false }, baglam)).toEqual(finansServisi.gorunumAl());
  expect(yenile).not.toHaveBeenCalled();
  await finans({ elle: true }, baglam);
  expect(yenile).toHaveBeenCalledOnce();
});

it('17 · Showcase eski veri durumu tüm kurumlarda ve Meanval süzgecinde görünür', async () => {
  const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmayan.sock', token: 'cd'.repeat(32), hostVersion: 'test' });
  const kaydet = vi.spyOn(sunucu, 'metotKaydet');
  const finansServisi = new FinansServisi();
  finansMetotlariKaydet(sunucu, { finansServisi });
  const vade = kaydet.mock.calls.find(([ad]) => ad === 'vade.liste')?.[1];
  if (!vade) throw new Error('Vade RPC yok');
  const baglam = {
    baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
    kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
  };
  const ark = await vade({ kurum: 'ark' }, baglam);
  expect(ark).toMatchObject({ durum: 'guncel', eskiVeriEtiketi: null });
  for (const params of [{}, { kurum: 'meanval' }]) {
    expect(await vade(params, baglam)).toMatchObject({
      durum: 'erisim_yok', eskiVeriEtiketi: expect.stringContaining('finans verisi'),
    });
  }
});

// Canlı tur bulgu 1: genel sunum() 'giu' takma ad deseni `kurum: 'meanval'` literalini "Kurum 1" yapıp şemayı düşürüyordu.
it('kayıt modu finans.yenile çıkış hattından şemaya uygun geçer: kurum sabiti korunur, ad ve tutar gizli', async () => {
  const db = dbAc(':memory:');
  try {
    migrationUygula(db);
    const simdi = Date.parse('2026-11-22T06:00:00Z');
    finansSnapshotDeposuOlustur(db).basariliKaydet({
      as_of: '2026-11-22T06:00:00Z',
      payments: [{ id: 'p1', customer_id: 'crm-1', customer_name: 'Meanval Kanarya Müşteri', label: 'Meanval taksit',
        due_date: '2026-11-25', status: 'bekliyor', amount: 1500, currency: 'TRY', service_id: 's1' }],
      services: [{ id: 's1', customer_id: 'crm-1', customer_name: 'Meanval Kanarya Müşteri', type: 'sunucu',
        label: 'Meanval sunucu', provider: 'Meanval Bulut', period_end: '2026-12-01', is_active: true,
        amount: 900, currency: 'TRY' }],
    }, simdi);
    const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmayan.sock', token: 'cd'.repeat(32), hostVersion: 'test' });
    const kaydet = vi.spyOn(sunucu, 'metotKaydet');
    const finansServisi = new FinansServisi({ db, saat: () => simdi });
    finansMetotlariKaydet(sunucu, { finansServisi, saat: () => simdi });
    const kayit = kaydet.mock.calls.find(([ad]) => ad === 'finans.yenile');
    const finans = kayit?.[1];
    const sozlesme = kayit?.[2]?.sonuc;
    if (!finans || !sozlesme) throw new Error('Finans RPC yok');
    const cagri = {
      baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
      kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
    };
    const mod = new KayitModu({ takmaAdlar: () => ({ Meanval: 'Kurum 1', 'Meanval Ofis': 'Ofis' }) });
    mod.ayarla(true);
    sunucu.kayitModu.ayarla(true);
    const result = await finans({ elle: false }, cagri);
    const y = cikisaHazirla({
      tur: 'yanit', yanit: { id: 'r1', ok: true, result }, baslangic: mod.anlik(),
      adIcermez: sozlesme.adIcermez, sunum: sozlesme.sunum,
    }, mod);
    if (!y.ok) throw new Error(`Çıkış hata verdi: ${y.hata.kod}`);
    const f = FinansYenileSonucuSemasi.parse(y.result);
    expect(f.kurum).toBe('meanval');
    expect(f.taksitler).toMatchObject([{ kurum: 'meanval', musteriAd: 'Müşteri 1', tutarKurus: null }]);
    expect(f.hizmetler).toMatchObject([{ kurum: 'meanval', hizmetTuru: 'sunucu', saglayici: null, tutarKurus: null }]);
    expect(JSON.stringify(f)).not.toMatch(/Kanarya|Bulut|Meanval /);
    // Kayıt görünümünden geçmemiş ham gövde yapı bilen sunumdan çıkamaz (fail-closed).
    const ham = await (sunucu.kayitModu.ayarla(false), finans({ elle: false }, cagri));
    const hamYanit = cikisaHazirla({
      tur: 'yanit', yanit: { id: 'r2', ok: true, result: ham }, baslangic: mod.anlik(),
      adIcermez: sozlesme.adIcermez, sunum: sozlesme.sunum,
    }, mod);
    expect(hamYanit.ok).toBe(false);
    expect(JSON.stringify(hamYanit)).not.toMatch(/Kanarya|Bulut/);
  } finally {
    db.kapat();
  }
});
