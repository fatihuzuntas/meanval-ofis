import { tlKarsiligi, type OneriGirdisi, type OneriKarti } from '@ofis/contracts';
import { afterEach, expect, it } from 'vitest';
import { BakimServisi } from '../../src/bakim/servis.js';
import { kurKancalari } from '../../src/baslat/oneri.js';
import type { Db } from '../../src/db.js';
import type { Isleyici, IstekBaglami } from '../../src/ipc/tipler.js';
import { KurServisi, type KurGetirici } from '../../src/kur/servis.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { oneriMetotlariKaydet } from '../../src/oneri/rpc.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { OdendiIstegi, OdendiMakbuzu } from '../../src/showcase/odemeYazmaSemasi.js';
import { dbKur, H2, M1, servisKur } from '../oneri/ortak.js';
import { bakimKesiti, gunAni, HEDEF, ODEME } from './ortak.js';

const BUGUN = '2027-01-04';
const BAGLAM: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

let db: Db | undefined;
/** true iken sahte Showcase gövdeyi alır ama yanıt kaybolur (belirsiz). */
let yanitKaybolur = false;
afterEach(() => { db?.kapat(); db = undefined; yanitKaybolur = false; });

/**
 * USD bakım satırı ve 100 $ açık alacak; kesit sürümü `surum`, TCMB kuru 31 Ara (pazartesi için son bülten; 1 Ocak tatil).
 * `guncelDenetimi`: bülten güncelliği (`guncelMi`) önizlemeye bağlanır.
 */
function kur(surum = 6, getir: KurGetirici | null = null, guncelDenetimi = false) {
  const v = dbKur();
  db = v;
  const kesit = bakimKesiti();
  const h = kesit.services.find((s) => s.id === H2);
  if (h === undefined) throw new Error('Bakım satırı eksik');
  Object.assign(h, { currency: 'USD', amount_minor: 10000 });
  kesit.payments.push({ id: ODEME, revision: 1, customer_id: M1, service_id: H2, description: 'Sentetik bakım', status: 'bekliyor',
    due_date: '2027-01-05', paid_date: null, amount_minor: 10000, currency: 'USD', created_at: null, kind: 'bakim',
    period_start: '2027-01-05', period_end: '2028-01-05', split_from_id: null, collection_ref: null });
  kesit.counts.payments = 1;
  const simdi = gunAni(BUGUN);
  const musteri = new MusteriDepo(v);
  musteri.kesitUygula(kesit, HEDEF, simdi);
  v.run('UPDATE yansima_durumu SET kesit_surumu = ?', surum);
  v.run("INSERT INTO doviz_kuru(para, gun, kaynak, kur_e4, cekildi_at) VALUES ('USD', '2026-12-31', 'tcmb', 500000, 1)");
  const kurlar = new KurServisi(v, getir, () => simdi);
  const oneri = servisKur(v);
  const bakim = new BakimServisi(musteri, oneri.servis, () => true, () => simdi,
    { tarife: () => null, kur: (p, g) => kurlar.gecerli(p, g), ...(guncelDenetimi ? { kurGuncel: (b, g) => kurlar.guncelMi(b, g) } : {}) });
  const gonderilen: OdendiIstegi[] = [];
  const uygulayici = new OneriUygulayici({
    db: v, servis: oneri.servis, bakim: () => bakim, saat: () => simdi, esitle: () => undefined,
    bag: { ekle: () => { throw new Error('Bağ işlemi'); } }, yansimaHedefi: () => HEDEF, configOzeti: (s) => s,
    defter: {
      hedef: () => HEDEF, bitis: async () => { throw new Error('Ağ'); }, hizmetGuncelle: async () => { throw new Error('Ağ'); },
      changeset: async () => { throw new Error('Ağ'); },
      odendi: async (id, g, gecerliMi) => {
        if (!gecerliMi()) return { ok: false, kod: 'onizleme_bayat', belirsiz: false, erisimYok: false };
        gonderilen.push(g);
        if (yanitKaybolur) return { ok: false, kod: 'crm_zaman_asimi', belirsiz: true, erisimYok: false };
        const veri: OdendiMakbuzu = {
          replay: false, mutation_key: g.mutation_key, receipt_id: '99999999-9999-4999-8999-999999999999',
          created_at: '2027-01-04T06:00:00.000Z', request_id: '00000000-0000-4000-8000-000000000143',
          result: {
            payment: { id, revision: 2, status: 'odendi', paid_date: g.paid_date, collection_ref: g.collection_ref,
              amount_minor: g.settlement?.covered_minor ?? 10000, currency: 'USD' },
            ...(g.settlement === undefined ? {} : { settlement: g.settlement, remainder: null }),
          },
        };
        return { ok: true, veri };
      },
    },
  });
  const isleyiciler = new Map<string, Isleyici>();
  oneriMetotlariKaydet({ kayitModu: { acik: false }, metotKaydet: (ad, f) => { isleyiciler.set(ad, f); } },
    oneri.servis, uygulayici, kurKancalari(v, () => kurlar, () => simdi, () => bakim));
  const rpc = async (ad: string, p: unknown): Promise<unknown> => isleyiciler.get(ad)?.(p, BAGLAM);
  bakim.tara(simdi, true);
  const kart = oneri.servis.liste({ tur: 'tahsilat' }).kartlar[0];
  if (kart === undefined) throw new Error('Tahsilat kartı eksik');
  return { db: v, kurlar, bakim, oneri, uygulayici, kart, gonderilen, rpc, simdi };
}

const odendi = (tutarKurus: number, kurE4: number | null = null): OneriGirdisi =>
  ({ eylem: 'showcase_odendi', tarih: BUGUN, dekont: 'EFT-1', tahsilat: { tutarKurus, kurE4 } });
const alanlar = (k: ReturnType<typeof kur>, girdi: OneriGirdisi) =>
  Object.fromEntries(k.uygulayici.onizle({ oneriId: k.kart.id, girdi }).degisiklik.alanlar.map((a) => [a.alan, a.yeni]));

it('kartta TL karşılığı: 100 $ kur 50 → 5.000 TL, kur 100 → 10.000 TL', () => {
  const k = kur();
  const veri = (kart: OneriKarti) => (kart.veri.tur === 'tahsilat' ? kart.veri : null);
  const ilk = veri(k.kart);
  expect(ilk?.kur).toEqual({ kurE4: 500000, bultenGunu: '2026-12-31', kaynak: 'tcmb', eski: false });
  expect(tlKarsiligi(ilk?.tutarKurus ?? 0, ilk?.kur?.kurE4 ?? 0)).toBe(500000);
  k.db.run("UPDATE doviz_kuru SET kur_e4 = 1000000");
  k.bakim.tara(k.simdi, true);
  const yeni = veri(k.oneri.servis.kart(k.kart.id));
  expect(tlKarsiligi(yeni?.tutarKurus ?? 0, yeni?.kur?.kurE4 ?? 0)).toBe(1000000);
});

it('TCMB kuruyla tam, %1 içi eksik tam, yarısı kısmi; fazla ödeme ve kursuzluk reddedilir', () => {
  const k = kur();
  expect(alanlar(k, odendi(500000))).toMatchObject({
    settled_try_minor: '500000', fx_rate: '500000', fx_rate_date: '2026-12-31', fx_source: 'tcmb_satis', covered_minor: '10000',
  });
  expect(alanlar(k, odendi(496000))).toMatchObject({ covered_minor: '9920', shortfall_minor: '80' });
  const kismi = alanlar(k, odendi(250000));
  expect(kismi).toMatchObject({ covered_minor: '5000', remainder_minor: '5000' });
  expect(kismi).not.toHaveProperty('shortfall_minor');
  expect(() => alanlar(k, odendi(530000))).toThrow(expect.objectContaining({ kod: 'girdi_gecersiz' }));
  // Kur 100, 5.000 TL → 50 $ kısmi; elle kur kaynağı ve günü ödeme günüdür.
  expect(alanlar(k, odendi(500000, 1000000))).toMatchObject({
    fx_rate: '1000000', fx_rate_date: BUGUN, fx_source: 'elle', covered_minor: '5000', remainder_minor: '5000',
  });
  k.db.run('DELETE FROM doviz_kuru');
  expect(() => alanlar(k, odendi(500000))).toThrow(expect.objectContaining({ kod: 'girdi_gecersiz' }));
  // Tahsilatsız istek bugünküyle aynı.
  expect(Object.keys(alanlar(k, { eylem: 'showcase_odendi', tarih: BUGUN, dekont: null })))
    .toEqual(['status', 'paid_date', 'collection_ref', 'amount_minor', 'currency']);
});

it('faturalı alacakta kısmi, TL alacakta tahsilat ve kesit 5 reddedilir', () => {
  const k = kur();
  k.db.run("UPDATE odeme_yansima SET fatura_id = '00000000-0000-4000-8000-000000000065' WHERE id = ?", ODEME);
  expect(() => alanlar(k, odendi(250000))).toThrow(expect.objectContaining({ kod: 'girdi_gecersiz' }));
  expect(alanlar(k, odendi(500000))).toMatchObject({ covered_minor: '10000' });
  k.db.run("UPDATE odeme_yansima SET para_birimi = 'TRY' WHERE id = ?", ODEME);
  expect(() => alanlar(k, odendi(500000))).toThrow(expect.objectContaining({ kod: 'girdi_gecersiz' }));
  k.db.kapat();
  const eski = kur(5);
  expect(() => alanlar(eski, odendi(500000))).toThrow(expect.objectContaining({ kod: 'yansima_eski' }));
});

it('aynı girdi aynı hash; önizleme ile uygulama arasında kur değişirse onizleme_bayat', async () => {
  const k = kur();
  const ilk = k.uygulayici.onizle({ oneriId: k.kart.id, girdi: odendi(500000) });
  const ikinci = k.uygulayici.onizle({ oneriId: k.kart.id, girdi: odendi(500000) });
  expect(ikinci.hash).toBe(ilk.hash);
  k.db.run("INSERT INTO doviz_kuru(para, gun, kaynak, kur_e4, cekildi_at) VALUES ('USD', '2027-01-01', 'tcmb', 505000, 2)");
  await expect(k.uygulayici.uygula({ oneriId: k.kart.id, onayId: ikinci.onayId ?? '', hash: ikinci.hash ?? '' }))
    .rejects.toMatchObject({ kod: 'onizleme_bayat' });
  expect(k.gonderilen).toEqual([]);
});

it('kursuz önizleme bülteni önce getirir; elle kurlu uygulama yerel kura yazılır', async () => {
  const istenen: string[] = [];
  const k = kur(6, async (url) => { istenen.push(url); return { durum: 404, govde: new Uint8Array() }; });
  k.db.run('DELETE FROM doviz_kuru');
  await expect(k.rpc('oneri.onizle', { oneriId: k.kart.id, girdi: odendi(500000) })).rejects.toMatchObject({ kod: 'girdi_gecersiz' });
  expect(istenen.length).toBeGreaterThan(0);
  istenen.length = 0;
  const p = await k.rpc('oneri.onizle', { oneriId: k.kart.id, girdi: odendi(500000, 500000) }) as { onayId: string; hash: string };
  expect(istenen).toEqual([]);
  await k.rpc('oneri.uygula', { oneriId: k.kart.id, onayId: p.onayId, hash: p.hash });
  expect(k.gonderilen[0]?.settlement).toEqual({
    amount_minor: 500000, currency: 'TRY', fx_rate_e4: 500000, fx_rate_date: BUGUN, fx_source: 'elle', covered_minor: 10000, mode: 'tam',
  });
  expect(k.oneri.servis.kart(k.kart.id).durum).toBe('uygulandi');
  expect(k.kurlar.liste().kurlar).toMatchObject([{ para: 'USD', gun: BUGUN, kaynak: 'elle', kurE4: 500000 }]);
});

it('aynı günün elle kuru kursuz ikinci ödemeye uygulanır; önceki günün elle kuru TCMB kuralını ezmez', () => {
  const k = kur();
  k.kurlar.elleKaydet('USD', BUGUN, 600000);
  expect(alanlar(k, odendi(500000))).toMatchObject({ fx_rate: '600000', fx_rate_date: BUGUN, fx_source: 'elle', remainder_minor: '1667' });
  k.db.run("UPDATE doviz_kuru SET gun = '2027-01-03' WHERE kaynak = 'elle'");
  expect(alanlar(k, odendi(500000))).toMatchObject({ fx_rate: '500000', fx_rate_date: '2026-12-31', fx_source: 'tcmb_satis' });
});

it('arada çekilemeyen bülten varsa eski bülten kullanılmaz (kur elle istenir); kısmi ve sıfır karşılık açıklanır', async () => {
  const k = kur(6, async () => { throw new Error('ağ yok'); }, true);
  k.db.run("UPDATE doviz_kuru SET gun = '2026-12-28'");
  await expect(k.rpc('oneri.onizle', { oneriId: k.kart.id, girdi: odendi(500000) }))
    .rejects.toMatchObject({ kod: 'girdi_gecersiz', message: expect.stringContaining('kuru elle gir') });
  expect(alanlar(k, odendi(500000, 500000))).toMatchObject({ fx_source: 'elle' });
  k.db.run("UPDATE odeme_yansima SET fatura_id = '00000000-0000-4000-8000-000000000065' WHERE id = ?", ODEME);
  expect(() => alanlar(k, odendi(250000, 500000))).toThrow(expect.objectContaining({ message: expect.stringContaining('kısmi') }));
  expect(() => alanlar(k, odendi(1, 100000000))).toThrow(expect.objectContaining({ message: expect.stringContaining('1 kuruştan') }));
});

it('ileri tarihli ödendi önizlemesi ağa çıkmaz', async () => {
  const istenen: string[] = [];
  const k = kur(6, async (url) => { istenen.push(url); return { durum: 404, govde: new Uint8Array() }; });
  await expect(k.rpc('oneri.onizle', { oneriId: k.kart.id, girdi: { ...odendi(500000), tarih: '2027-02-01' } }))
    .rejects.toMatchObject({ kod: 'girdi_gecersiz' });
  expect(istenen).toEqual([]);
});

it('v6 tahsilat yanıtı kaybolup kesit 5e dönerse makbuz denemesi gitmez, anahtar korunur', async () => {
  const k = kur();
  yanitKaybolur = true;
  const o = k.uygulayici.onizle({ oneriId: k.kart.id, girdi: odendi(500000) });
  await k.uygulayici.uygula({ oneriId: k.kart.id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
  const anahtar = k.oneri.servis.satir(k.kart.id)?.mutation_key;
  expect(anahtar).toBeTruthy();
  k.db.run('UPDATE yansima_durumu SET kesit_surumu = 5');
  await expect(k.uygulayici.makbuzAl({ oneriId: k.kart.id })).rejects.toMatchObject({ kod: 'yansima_eski' });
  expect(k.gonderilen).toHaveLength(1);
  expect(k.oneri.servis.satir(k.kart.id)).toMatchObject({ mutation_key: anahtar, durum: 'uygulaniyor', bekleyen_makbuz: 1 });
});

it('önceki dönemin döviz alacağında ihlal kartı "Ödendi" sunmaz (TL ve kur tahsilat kartında)', () => {
  const k = kur();
  k.db.run("UPDATE odeme_yansima SET donem_baslangic = '2025-01-05', donem_bitis = '2026-01-05', vade = '2026-01-05', durum = 'gecikti' WHERE id = ?", ODEME);
  k.db.run('UPDATE hizmet_yansima SET dahil_bitis = NULL, olusturma_at = 0 WHERE id = ?', H2);
  k.bakim.tara(k.simdi, true);
  const ihlal = k.oneri.servis.liste({ tur: 'yillik_ucret_ihlali' }).kartlar.find((c) => c.veri.tur === 'yillik_ucret_ihlali' && c.veri.odemeId === ODEME);
  expect(ihlal?.veri).toMatchObject({ eylem: 'showcase_erteleme', eylemler: ['showcase_erteleme'] });
  expect(k.oneri.servis.liste({ tur: 'tahsilat' }).kartlar.some((c) => c.veri.tur === 'tahsilat' && c.veri.odemeId === ODEME)).toBe(true);
});
