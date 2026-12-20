// Canlı tur 11c: kayıt modunda Finans ve Vadeler kalem etiketi ham tür (taksit, alan_adi) değil Türkçe etikettir.
import { expect, it, vi } from 'vitest';
import { FinansYenileSonucuSemasi, VadeListeSonucuSemasi, type SonucSozlesmesi } from '@ofis/contracts';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc } from '../../src/db.js';
import { finansSnapshotDeposuOlustur } from '../../src/finans/depo.js';
import { finansMetotlariKaydet } from '../../src/finans/kayit.js';
import { FinansServisi } from '../../src/finans/zamanlayici.js';
import type { Isleyici } from '../../src/ipc/tipler.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { migrationUygula } from '../../src/migrations/index.js';

const HAM_TUR = /^(taksit|alan_adi|sunucu|sms|mail|reklam|bakim)$/;
const cagri = {
  baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
  kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
};

it('11c · kayıt modunda Finans hizmet ve Vadeler kalem etiketi Türkçe; çıkış hattından şemaya uygun geçer', async () => {
  const db = dbAc(':memory:');
  try {
    migrationUygula(db);
    const simdi = Date.parse('2026-11-22T06:00:00Z');
    finansSnapshotDeposuOlustur(db).basariliKaydet({
      as_of: '2026-11-22T06:00:00Z',
      payments: [{ id: 'p1', customer_id: 'crm-1', customer_name: 'Kanarya Müşteri', label: 'Kanarya taksit',
        due_date: '2026-11-25', status: 'bekliyor', amount: 1500, currency: 'TRY', service_id: null }],
      services: [
        { id: 's1', customer_id: 'crm-1', customer_name: 'Kanarya Müşteri', type: 'alan_adi',
          label: 'kanarya-alan.example', provider: 'Kanarya Kayıt', period_end: '2026-12-01', is_active: true,
          amount: 300, currency: 'TRY' },
        { id: 's2', customer_id: 'crm-1', customer_name: 'Kanarya Müşteri', type: 'sunucu',
          label: 'Kanarya sunucu', provider: 'Kanarya Bulut', period_end: '2026-12-02', is_active: true,
          amount: 900, currency: 'TRY' },
      ],
    }, simdi);
    const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmayan.sock', token: 'cd'.repeat(32), hostVersion: 'test' });
    const kaydet = vi.spyOn(sunucu, 'metotKaydet');
    finansMetotlariKaydet(sunucu, { finansServisi: new FinansServisi({ db, saat: () => simdi }), saat: () => simdi });
    const bul = (ad: string): [Isleyici, SonucSozlesmesi] => {
      const k = kaydet.mock.calls.find(([a]) => a === ad);
      if (!k?.[2]?.sonuc) throw new Error(`${ad} yok`);
      return [k[1], k[2].sonuc];
    };
    const mod = new KayitModu({ takmaAdlar: () => ({ Meanval: 'Kurum 1' }) });
    mod.ayarla(true);
    sunucu.kayitModu.ayarla(true);
    const cik = async (ad: string, params: unknown): Promise<unknown> => {
      const [isleyici, sozlesme] = bul(ad);
      const result = await isleyici(params, cagri);
      const y = cikisaHazirla({
        tur: 'yanit', yanit: { id: 'r', ok: true, result }, baslangic: mod.anlik(),
        adIcermez: sozlesme.adIcermez, sunum: sozlesme.sunum,
      }, mod);
      if (!y.ok) throw new Error(`Çıkış hata verdi: ${y.hata.kod}`);
      return y.result;
    };

    const f = FinansYenileSonucuSemasi.parse(await cik('finans.yenile', { elle: false }));
    expect(f.hizmetler.map(h => [h.hizmetTuru, h.etiket]).sort()).toEqual([
      ['alan_adi', 'Alan adı yenileme'], ['sunucu', 'Sunucu yenileme'],
    ]);
    expect(f.taksitler.map(t => t.etiket)).toEqual(['Taksit #1']);

    const v = VadeListeSonucuSemasi.parse(await cik('vade.liste', {}));
    const etiketler = v.kalemler.map(k => k.etiket ?? '');
    expect(etiketler.sort()).toEqual(['Alan adı yenileme', 'Sunucu yenileme', 'Taksit']);
    for (const e of [...etiketler, ...f.hizmetler.map(h => h.etiket)]) expect(e).not.toMatch(HAM_TUR);
    expect(JSON.stringify([f, v])).not.toMatch(/Kanarya|kanarya/);
  } finally {
    db.kapat();
  }
});
