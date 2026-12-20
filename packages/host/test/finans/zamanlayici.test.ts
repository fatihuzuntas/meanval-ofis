import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FinansYenileSonucuSemasi,
  VadeListeSonucuSemasi,
} from '@ofis/contracts';
import type { Adaptor } from '../../src/adapters/ortak/sozlesme.js';
import { fetchSarmalOlustur } from '../../src/ag/fetchSarmal.js';
import { dbAc, type Db } from '../../src/db.js';
import {
  FINANS_SNAPSHOT_KIND,
  FINANS_SNAPSHOT_TARGET,
  FinansIstemcisi,
  FinansServisi,
  VARSAYILAN_YENILEME_DK,
} from '../../src/finans/index.js';
import { cekirdekMetotlariKaydet } from '../../src/ipc/metotlar.js';
import { IpcSunucusu, PROTOKOL_SURUMU } from '../../src/ipc/sunucu.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { birlestir } from '../../src/vade/birlestir.js';
import { uretici } from '../../src/vade/uretici.js';
import { idIle, Istemci } from '../yardimci/istemci.js';
import { ornekOzet } from './s7Yardimci.js';

const OKUMA_TOKEN = 'ofis-finance-read-token-gizli-9999999999';
const SHOWCASE_URL = 'https://showcase.meanval.test';
const IPC_TOKEN = 'cd'.repeat(32);

function sahteAdaptorOlustur(): { adaptor: Adaptor; spawnSayisi: () => number } {
  let sayac = 0;
  const adaptor: Adaptor = {
    id: 'demo',
    yetenekler: { kosuIciOnay: false, aracOlaylari: false, resume: false, usage: false, kotaYuzdesi: false, osSandbox: false },
    baslat() {
      sayac += 1;
      throw new Error('Finans/vade yolu asla sağlayıcı spawn etmemelidir');
    },
    async yokla() {
      sayac += 1;
      throw new Error('Finans/vade yolu asla sağlayıcı yoklamamalıdır');
    },
  };
  return { adaptor, spawnSayisi: () => sayac };
}

let db: Db;
let yazici: OlayYazici;

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  yazici = new OlayYazici(db);
});

afterEach(() => {
  vi.useRealTimers();
  yazici.kapat();
  db.kapat();
});

describe('FinansServisi — açılış + 15 dk zamanlayıcı, 0 sağlayıcı spawn, env_snapshot', () => {
  it('açılışta ve 15 dk aralıkla yalnız okuma tokenı + GET kullanır; 0 sağlayıcı spawn', async () => {
    vi.useFakeTimers();
    let simdiMs = Date.parse('2026-11-22T06:00:00.000Z'); // İstanbul 09:00
    const istekler: Array<{ url: string; method: string; auth: string | null }> = [];
    const { spawnSayisi } = sahteAdaptorOlustur();

    const fetchFn: typeof globalThis.fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      istekler.push({
        url: String(input),
        method: init?.method ?? 'GET',
        auth: headers.get('authorization'),
      });
      return new Response(JSON.stringify(ornekOzet()), {
        status: 200,
        headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
      });
    };

    const sarmal = fetchSarmalOlustur({ showcaseUrl: SHOWCASE_URL, fetchFn });
    const istemci = new FinansIstemcisi({
      fetchSarmal: sarmal,
      okumaTokeniAl: () => OKUMA_TOKEN,
      saat: () => simdiMs,
    });
    const servis = new FinansServisi({ db, istemci, yayinci: yazici, saat: () => simdiMs });

    const ilk = await servis.baslat();
    expect(ilk.durum).toBe('guncel');
    expect(ilk.elleYenileGerekli).toBe(false);
    expect(ilk.eskiVeriEtiketi).toBeNull();
    expect(istekler).toHaveLength(1);
    expect(istekler[0]).toEqual({
      url: `${SHOWCASE_URL}/api/office/v1/finance-summary`,
      method: 'GET',
      auth: `Bearer ${OKUMA_TOKEN}`,
    });

    // env_snapshot(kind='finance', target='meanval') yazıldı.
    const satir = db.get<{ kind: string; target: string; observed_at: number }>(
      'SELECT kind, target, observed_at FROM env_snapshot WHERE kind = ? AND target = ?',
      FINANS_SNAPSHOT_KIND,
      FINANS_SNAPSHOT_TARGET,
    );
    expect(satir).toEqual({ kind: 'finance', target: 'meanval', observed_at: simdiMs });

    // 15 dk ileri: 2. yenileme tetiklenir.
    simdiMs += VARSAYILAN_YENILEME_DK * 60_000;
    await vi.advanceTimersByTimeAsync(VARSAYILAN_YENILEME_DK * 60_000);
    expect(istekler).toHaveLength(2);

    // Tek vade birleştir + üretici akışı da 0 sağlayıcı spawn.
    const birlesik = birlestir({ finans: servis.gorunumAl(), simdiMs });
    const uret = uretici({ kalemler: birlesik.kalemler, simdiMs });
    expect(uret.adaylar).toHaveLength(2);
    expect(spawnSayisi()).toBe(0);

    // finance.updated olayı müşteri adı veya tutar taşımaz.
    yazici.flush();
    const olay = db.get<{ type: string; payload: string }>('SELECT type, payload FROM event WHERE type = ?', 'finance.updated');
    expect(olay?.type).toBe('finance.updated');
    expect(olay?.payload).not.toContain('Kuzey Teknoloji');
    expect(olay?.payload).not.toContain(OKUMA_TOKEN);

    servis.durdur();
  });

  it('erişim yolu veya okuma tokenı yoksa tünel/onay kartı ASLA üretmez; elle yenile + eski veri etiketi görünür (M1 kabul 14)', async () => {
    let simdiMs = Date.parse('2026-11-22T09:00:00.000Z');
    let fetchCagrisi = 0;
    const fetchFn: typeof globalThis.fetch = async () => {
      fetchCagrisi += 1;
      return new Response('{}', { status: 200 });
    };

    // Token yok → arka plan yenilemesi ağa çıkmaz, approval satırı 0 kalır.
    const sarmal = fetchSarmalOlustur({ showcaseUrl: SHOWCASE_URL, fetchFn });
    const istemci = new FinansIstemcisi({ fetchSarmal: sarmal, okumaTokeniAl: () => null, saat: () => simdiMs });
    const servis = new FinansServisi({ db, istemci, saat: () => simdiMs });

    const sonuc = await servis.baslat();
    expect(sonuc.durum).toBe('erisim_yok');
    expect(sonuc.elleYenileGerekli).toBe(true);
    expect(sonuc.eskiVeriEtiketi).toContain('elle yenile');
    expect(fetchCagrisi).toBe(0);

    const onaySayisi = db.get<{ c: number }>('SELECT COUNT(*) AS c FROM approval')?.c ?? -1;
    expect(onaySayisi).toBe(0);

    servis.durdur();

    // Önceki başarılı snapshot varken token kaybolursa eski veri ve eski tarih etiketi korunur.
    const basariliSarmal = fetchSarmalOlustur({
      showcaseUrl: SHOWCASE_URL,
      fetchFn: async () => new Response(JSON.stringify(ornekOzet()), { status: 200 }),
    });
    const ilkServis = new FinansServisi({
      db,
      istemci: new FinansIstemcisi({ fetchSarmal: basariliSarmal, okumaTokeniAl: () => OKUMA_TOKEN, saat: () => simdiMs }),
      saat: () => simdiMs,
    });
    await ilkServis.yenile({ elle: true });

    const ilkBasariMs = simdiMs;
    simdiMs += 3600_000;
    const tokensizServis = new FinansServisi({
      db,
      istemci: new FinansIstemcisi({ fetchSarmal: sarmal, okumaTokeniAl: () => null, saat: () => simdiMs }),
      saat: () => simdiMs,
    });
    const eski = await tokensizServis.baslat();
    expect(eski.durum).toBe('eski');
    expect(eski.elleYenileGerekli).toBe(true);
    expect(eski.sonBasariliYenilemeMs).toBe(ilkBasariMs);
    expect(eski.eskiVeriEtiketi).toContain('2026-11-22 12:00');
    expect(eski.taksitler).toHaveLength(1);
    expect(db.get<{ c: number }>('SELECT COUNT(*) AS c FROM approval')?.c).toBe(0);
    tokensizServis.durdur();
  });

  it('429/timeout/503 hatalarını redaksiyonla listeler, son başarılı tarihi ileri almaz ve Retry-After bekler (M1 kabul 10)', async () => {
    vi.useFakeTimers();
    let simdiMs = Date.parse('2026-11-22T09:00:00.000Z');
    let mod: 'ok' | '429' | 'timeout' | '503' = 'ok';
    let cagriSayisi = 0;

    const fetchFn: typeof globalThis.fetch = async () => {
      cagriSayisi += 1;
      if (mod === 'ok') {
        return new Response(JSON.stringify(ornekOzet()), { status: 200 });
      }
      if (mod === '429') {
        return new Response(JSON.stringify({ code: 'rate_limited', request_id: 'req-429', message: `Limit ${OKUMA_TOKEN}` }), {
          status: 429,
          headers: { 'retry-after': '1200' }, // 20 dk soğuma
        });
      }
      if (mod === 'timeout') {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      return new Response(JSON.stringify({ code: 'db_unavailable', request_id: 'req-503' }), { status: 503 });
    };

    const sarmal = fetchSarmalOlustur({ showcaseUrl: SHOWCASE_URL, fetchFn });
    const istemci = new FinansIstemcisi({ fetchSarmal: sarmal, okumaTokeniAl: () => OKUMA_TOKEN, saat: () => simdiMs });
    const servis = new FinansServisi({ db, istemci, saat: () => simdiMs });

    const ilk = await servis.baslat();
    const ilkBasariMs = simdiMs;
    expect(ilk.durum).toBe('guncel');

    // 429 hatası
    mod = '429';
    simdiMs += 60_000;
    const h429 = await servis.yenile({ elle: true });
    expect(h429.durum).toBe('eski');
    expect(h429.elleYenileGerekli).toBe(true);
    expect(h429.sonBasariliYenilemeMs).toBe(ilkBasariMs); // ileri alınmadı!
    expect(h429.hatalar.at(-1)).toMatchObject({
      kod: 'hiz_siniri',
      httpDurum: 429,
      retryAfterSn: 1200,
      istekId: 'req-429',
    });
    // Token hata mesajına sızmaz.
    expect(JSON.stringify(h429.hatalar)).not.toContain(OKUMA_TOKEN);

    const cagriElleOnce = cagriSayisi;
    expect(await servis.yenile({ elle: true })).toEqual(h429);
    expect(cagriSayisi).toBe(cagriElleOnce);

    // 15 dk arka plan tiki 20 dk'lık Retry-After içindeyken yeni istek atmaz.
    const cagriOnce = cagriSayisi;
    simdiMs += 15 * 60_000;
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(cagriSayisi).toBe(cagriOnce);

    // Timeout ve 503 hataları da hata listesinde görünür; son başarılı tarih sabit kalır.
    mod = 'timeout';
    simdiMs += 5 * 60_000;
    const hZaman = await servis.yenile({ elle: true });
    expect(hZaman.hatalar.at(-1)?.kod).toBe('zaman_asimi');
    expect(hZaman.sonBasariliYenilemeMs).toBe(ilkBasariMs);

    mod = '503';
    simdiMs += 60_000;
    const h503 = await servis.yenile({ elle: true });
    expect(h503.hatalar.at(-1)).toMatchObject({ kod: 'servis_kullanilamiyor', httpDurum: 503, istekId: 'req-503' });
    expect(h503.hatalar).toHaveLength(3);
    expect(h503.sonBasariliYenilemeMs).toBe(ilkBasariMs);

    const dbObs = db.get<{ observed_at: number }>(
      'SELECT observed_at FROM env_snapshot WHERE kind = ? AND target = ?',
      FINANS_SNAPSHOT_KIND,
      FINANS_SNAPSHOT_TARGET,
    )?.observed_at;
    expect(dbObs).toBe(ilkBasariMs);

    servis.durdur();
  });
});

describe('IPC metotları — finans.yenile ve vade.liste (kayıt modu ve rol sınırı)', () => {
  let dizin: string;
  let sunucu: IpcSunucusu;

  beforeEach(async () => {
    dizin = await mkdtemp(join(tmpdir(), 'of-'));
    sunucu = new IpcSunucusu({
      soketYolu: join(dizin, 'host.sock'),
      token: IPC_TOKEN,
      hostVersion: '1.0.0',
    });
    sunucu.kayitModu.sozlukBagla(() => ({ meanval: 'Kurum A', 'Kuzey Teknoloji': 'Müşteri X' }));
  });

  afterEach(async () => {
    await sunucu.kapat();
    await rm(dizin, { recursive: true, force: true });
  });

  it('finans.yenile ve vade.liste ui rolüne döner, kanca rolüne yetkisiz, kayıt modunda tutar/ad gizlenir', async () => {
    const simdiMs = Date.parse('2026-11-22T09:00:00.000Z');
    const fetchFn = vi.fn(async () => Response.json(ornekOzet()));
    const sarmal = fetchSarmalOlustur({ showcaseUrl: SHOWCASE_URL, fetchFn });
    const finansServisi = new FinansServisi({
      db,
      istemci: new FinansIstemcisi({ fetchSarmal: sarmal, okumaTokeniAl: () => OKUMA_TOKEN, saat: () => simdiMs }),
      yayinci: yazici,
      saat: () => simdiMs,
    });
    cekirdekMetotlariKaydet({
      sunucu,
      yayinci: yazici,
      hostVersion: '1.0.0',
      finansServisi,
    });
    await sunucu.dinle();

    const ui = await Istemci.ac(join(dizin, 'host.sock'));
    try {
      ui.gonder({ protocolVersion: PROTOKOL_SURUMU, token: IPC_TOKEN, rol: 'ui' });
      await ui.bekle(1);

      ui.gonder({ v: 1, id: 'f1', method: 'finans.yenile', params: { elle: true } });
      const fy = (await ui.bul(idIle('f1'))) as { ok: true; result: unknown };
      expect(fy.ok).toBe(true);
      const finansSonuc = FinansYenileSonucuSemasi.parse(fy.result);
      expect(finansSonuc.taksitler[0]?.musteriAd).toBe('Kuzey Teknoloji');
      expect(finansSonuc.tahsilatToplami.TRY.toplamKurus).toBe(2500000);

      ui.gonder({ v: 1, id: 'v1', method: 'vade.liste', params: {} });
      const vy = (await ui.bul(idIle('v1'))) as { ok: true; result: unknown };
      expect(vy.ok).toBe(true);
      const vadeSonuc = VadeListeSonucuSemasi.parse(vy.result);
      expect(vadeSonuc.kalemler).toHaveLength(2);

      ui.gonder({ v: 1, id: 'anlik', method: 'finans.yenile', params: { elle: false } });
      expect(await ui.bul(idIle('anlik'))).toMatchObject({ ok: true, result: finansSonuc });
      expect(fetchFn).toHaveBeenCalledTimes(1);

      // Kayıt modunu aç → müşteri adı ve tutar gizlenir!
      sunucu.kayitModu.ayarla(true);
      ui.gonder({ v: 1, id: 'f2', method: 'finans.yenile', params: { elle: true } });
      const fyKayit = (await ui.bul(idIle('f2'))) as { ok: true; result: unknown };
      expect(fyKayit.ok).toBe(true);
      expect(JSON.stringify(fyKayit.result)).not.toContain('Kuzey Teknoloji');
      expect(JSON.stringify(fyKayit.result)).not.toContain('2500000');

      ui.gonder({ v: 1, id: 'v2', method: 'vade.liste', params: {} });
      const vyKayit = (await ui.bul(idIle('v2'))) as { ok: true; result: unknown };
      expect(vyKayit.ok).toBe(true);
      expect(JSON.stringify(vyKayit.result)).not.toContain('Kuzey Teknoloji');
      expect(JSON.stringify(vyKayit.result)).not.toContain('2500000');
    } finally {
      ui.soket.destroy();
    }

    // Kanca rolü finans.yenile ve vade.liste çağıramaz.
    const kanca = await Istemci.ac(join(dizin, 'host.sock'));
    try {
      const kToken = sunucu.kancaTokenUret('run-1', 60_000);
      kanca.gonder({ protocolVersion: PROTOKOL_SURUMU, token: kToken, rol: 'kanca' });
      await kanca.bekle(1);
      kanca.gonder({ v: 1, id: 'k1', method: 'finans.yenile', params: {} });
      kanca.gonder({ v: 1, id: 'k2', method: 'vade.liste', params: {} });
      expect(await kanca.bul(idIle('k1'))).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
      expect(await kanca.bul(idIle('k2'))).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    } finally {
      kanca.soket.destroy();
    }
  });
});

it('S7 eşleşme uyarısından tek vade çıkarır ve bağlı hizmeti ikinci kez toplamaz', async () => {
  const ozet = ornekOzet();
  const sarmal = fetchSarmalOlustur({
    showcaseUrl: SHOWCASE_URL,
    fetchFn: async () => Response.json({
      ...ozet,
      services: ozet.services.map(s => ({ ...s, linked_payment_ids: ['daha-sonra'], in_totals: false })),
      warnings: [{
        code: 'domain_date_mismatch', customer_id: 'must-2', service_id: 'pencere-disi-hizmet',
        service_period_end: '2027-01-22', domain_expiry_date: '2026-11-23',
      }],
    }),
  });
  const saat = () => Date.parse('2026-11-22T06:00:00Z');
  const istemci = new FinansIstemcisi({ fetchSarmal: sarmal, okumaTokeniAl: () => OKUMA_TOKEN, saat });
  const servis = new FinansServisi({ db, istemci, saat });
  const gorunum = await servis.yenile({ elle: true });
  expect(gorunum.durum).toBe('guncel');
  expect(gorunum.hizmetler).toMatchObject([
    { kaynak: 'project_domain', vadeTarihi: '2026-11-23' },
    { kaynak: 'customer_service', bagliTaksitIdleri: ['daha-sonra'] },
  ]);
  expect(gorunum.uyarilar).toMatchObject([{
    kod: 'domain_tarih_uyusmazligi', hizmetBitisTarihi: '2027-01-22', domainBitisTarihi: '2026-11-23',
  }]);
  expect(gorunum.yenilemeToplami.USD).toEqual({ adet: 0, toplamKurus: 0 });
  const vadeler = birlestir({ finans: gorunum, simdiMs: saat() });
  expect(vadeler.kalemler.find(k => k.kaynak === 'project_domain')).toMatchObject({
    vade: '2026-11-23', ekTarih: '2027-01-22',
  });
  expect(vadeler.toplamlar.yenile.USD).toEqual({ adet: 0, toplamKurus: 0 });
});
