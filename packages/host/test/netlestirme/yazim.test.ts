import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Olay } from '@ofis/contracts';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { BagDepo } from '../../src/musteri/bagDepo.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { NetlestirmeHatasi } from '../../src/netlestirme/depo.js';
import type { KumeleCoolifyGirdisi } from '../../src/netlestirme/kumele.js';
import { NetlestirmeServisi } from '../../src/netlestirme/servis.js';
import { NetlestirmeYazici } from '../../src/netlestirme/yazim.js';
import { SHOWCASE_DEFTER_YAZMA_ANAHTARI } from '../../src/showcase/anahtar.js';
import { DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';

const HEDEF = 'https://showcase.example';
const TOKEN = 'yazma_token_1234567890';
const M1 = '11111111-1111-4111-8111-111111111111';
const H1 = '44444444-4444-4444-8444-444444444444';
const AN = Date.parse('2026-11-25T09:00:00.000Z');
const ALAN = 'ornek.com';
const KUME = `fqdn:${ALAN}`;

const fixture = (ad: string): Record<string, unknown> => JSON.parse(
  readFileSync(new URL(`../showcase/fixtures/ledger-yazma/${ad}`, import.meta.url), 'utf8'),
) as Record<string, unknown>;

const YANIT_201 = fixture('changeset-yanit-201.json');
const YANIT_200 = fixture('changeset-yanit-200-tekrar.json');
const HATA_409 = fixture('hata-409-revision.json');
const HATA_422 = fixture('hata-422-ownership.json');

const jsonYanit = (durum: number, veri: unknown): Response => new Response(JSON.stringify(veri), {
  status: durum, headers: { 'content-type': 'application/json' },
});

async function hataKodu(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    if (e instanceof NetlestirmeHatasi) return e.kod;
    throw e;
  }
  return 'basarili';
}

let db: Db;
beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
});
afterEach(() => { db.kapat(); });

function tohumlaYansima(aktifDb: Db, sec: { v1?: boolean; eski?: boolean } = {}): void {
  const cekildi = sec.eski ? AN - 4 * 60 * 60_000 : AN;
  aktifDb.run(
    `INSERT INTO yansima_durumu(id, nesil, hedef, kesit_at, cekildi_at, icerik_ozeti, son_deneme_at, kesit_surumu)
      VALUES (1, 2, ?, ?, ?, 'ozet-1', ?, ?)`,
    HEDEF, AN, cekildi, cekildi, sec.v1 ? 1 : 2,
  );
  aktifDb.run(
    `INSERT INTO musteri_yansima(id, slug, ad, sirket, durum, iliski, revizyon, nesil, cekildi_at)
      VALUES (?, 'ornek', 'Örnek Müşteri', NULL, 'aktif', 'dogrudan', ?, 2, ?)`,
    M1, sec.v1 ? null : 3, cekildi,
  );
  aktifDb.run(
    `INSERT INTO hizmet_yansima(id, musteri_id, tur, etiket, saglayici, donem_bitis, donem_yil, para_birimi,
      hesap_sahibi, odeyen, yansitma, aktif, revizyon, nesil, cekildi_at)
      VALUES (?, ?, 'sunucu', 'Sunucu', 'Hetzner', '2027-06-01', 1, 'TRY', 'biz', 'bilinmiyor', 'dogrulanacak', 1, ?, 2, ?)`,
    H1, M1, sec.v1 ? null : 1, cekildi,
  );
}

function kur(fetchFn: typeof globalThis.fetch, configOzetiRef = { deger: 'cfg-ozet-1' as string | null }, coolifyRef = { uygulamalar: [] as KumeleCoolifyGirdisi[] }) {
  const musteriDepo = new MusteriDepo(db);
  const bagDepo = new BagDepo(db);
  const olaylar: Olay[] = [];
  const esitle = vi.fn();
  const ag = new FetchSarmal({
    showcaseUrl: HEDEF, varsayilanTelegram: false, fetchFn,
    cozumleFn: async () => ['93.184.216.34'],
  });
  const defter = new DefterYazmaIstemcisi({
    ag, anahtarlar: { oku: async (ad) => (ad === SHOWCASE_DEFTER_YAZMA_ANAHTARI ? TOKEN : null) },
  });
  const servis = new NetlestirmeServisi({
    db, musteriDepo, bagDepo, yazici: { yaz: (o) => { olaylar.push(o); return 1; } }, saat: () => AN,
    kaynaklar: {
      repolar: () => [], coolify: () => ({ ipler: new Set(), uygulamalar: coolifyRef.uygulamalar }),
      kesif: () => [{
        alan: ALAN, fqdnler: [ALAN], bitisGun: '2027-03-01', bitisKaynagi: 'rdap',
        bitisDogrulamaAt: AN, kayitSirketi: null, aKayitlari: [], cname: null,
      }],
      klasorler: () => [], etkin: () => null, kasaFqdnleri: () => [],
    },
  });
  const yazici = new NetlestirmeYazici({
    db, depo: servis.depo, musteriDepo, defter, configOzeti: () => configOzetiRef.deger,
    kartGorunumu: (k) => servis.kartDetay(k), esitle, olay: () => { servis.olay(); }, saat: () => AN,
  });
  servis.yenile();
  const ilk = servis.kart({ kume: KUME }).kart!;
  // Taslağı ortak fixture ile aynı iki hizmet (1 create + 1 update) olacak şekilde doldur
  const kayit = servis.taslakKaydet({
    kume: KUME, revizyon: ilk.revizyon,
    taslak: {
      kimin: { mod: 'mevcut', musteriId: M1 },
      iliski: 'dogrudan',
      isDurumu: 'canli',
      varliklar: [
        {
          uye: KUME, dahil: true, mevcutHizmetId: null,
          hizmet: {
            tur: 'alan_adi', etiket: ALAN, saglayici: null, tanimlayici: ALAN,
            bitisGun: '2027-03-01', bitisKaynagi: 'rdap', hesapSahibi: 'musteri', odeyen: 'musteri',
            yansitma: 'yok', tutarKurus: null, paraBirimi: 'TRY',
          },
        },
        {
          uye: 'coolify:p1:u1', dahil: true, mevcutHizmetId: H1,
          hizmet: {
            tur: 'sunucu', etiket: 'Sunucu', saglayici: 'Hetzner', tanimlayici: null,
            bitisGun: '2027-06-01', bitisKaynagi: null, hesapSahibi: 'biz', odeyen: 'biz',
            yansitma: 'bakima_dahil', tutarKurus: null, paraBirimi: 'TRY',
          },
        },
      ],
      baglar: [{ tur: 'fqdn', deger: ALAN, dahil: true }],
      sonraSor: ['bedel'],
      not: 'yerel gizli not',
    },
  }).kart;
  return { servis, yazici, bagDepo, esitle, olaylar, revizyon: kayit.revizyon, configOzetiRef, coolifyRef };
}

describe('netleştirme yazım akışı (sahte HTTP + ortak fixture)', () => {
  it('onaysız yazım yok; onay reddi ve yanlış hash/revizyon sıfır HTTP ile reddedilir', async () => {
    tohumlaYansima(db);
    const fetchFn = vi.fn<typeof globalThis.fetch>();
    const { yazici, revizyon } = kur(fetchFn);

    expect(await hataKodu(yazici.yaz({
      kume: KUME, onayId: '11111111-1111-4111-8111-111111111111', hash: 'A'.repeat(43), revizyon,
    }))).toBe('onizleme_bayat');

    const on = yazici.onizle({ kume: KUME, revizyon });
    expect(await hataKodu(yazici.yaz({ kume: KUME, onayId: on.onayId, hash: 'B'.repeat(43), revizyon }))).toBe('onizleme_bayat');
    expect(await hataKodu(yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon: revizyon + 1 }))).toBe('onizleme_bayat');

    db.run("UPDATE approval SET status = 'ret' WHERE id = ?", on.onayId);
    expect(await hataKodu(yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon }))).toBe('onay_gecersiz');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('yansıma eski ya da kesit v1 ise önizleme yansima_eski ile reddedilir', () => {
    const fetchFn = vi.fn<typeof globalThis.fetch>();
    tohumlaYansima(db, { eski: true });
    const k1 = kur(fetchFn);
    expect(() => k1.yazici.onizle({ kume: KUME, revizyon: k1.revizyon })).toThrow(NetlestirmeHatasi);
    try { k1.yazici.onizle({ kume: KUME, revizyon: k1.revizyon }); } catch (e) { expect((e as NetlestirmeHatasi).kod).toBe('yansima_eski'); }

    db.run('UPDATE yansima_durumu SET cekildi_at = ?', AN);
    db.run('UPDATE musteri_yansima SET revizyon = NULL');
    try { k1.yazici.onizle({ kume: KUME, revizyon: k1.revizyon }); } catch (e) { expect((e as NetlestirmeHatasi).kod).toBe('yansima_eski'); }
  });

  it('başarıda tek POST, bağlar onaylı yazılır, kart ve üyeler yazildi, esitle tetiklenir; olay/approval sızıntısız', async () => {
    tohumlaYansima(db);
    let gonderilenGovde: Record<string, unknown> | null = null;
    const fetchFn = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      gonderilenGovde = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonYanit(201, { ...YANIT_201, mutation_key: gonderilenGovde['mutation_key'] });
    });
    const { yazici, bagDepo, esitle, olaylar, revizyon } = kur(fetchFn);

    const on = yazici.onizle({ kume: KUME, revizyon });
    const onay = db.get<{ summary: string; input_json: string; kind: string; action_type: string }>(
      'SELECT summary, input_json, kind, action_type FROM approval WHERE id = ?', on.onayId,
    );
    expect(onay).toMatchObject({ kind: 'dis_eylem', action_type: 'db.canli' });
    expect(`${onay?.summary} ${onay?.input_json}`).not.toContain(ALAN);
    expect(`${onay?.summary} ${onay?.input_json}`).not.toContain('Örnek');

    const { kart } = await yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(gonderilenGovde?.['mutation_key'])).toMatch(/^nl:[0-9a-f]{16}:[A-Za-z0-9_-]{24}$/);
    expect(kart).toMatchObject({ durum: 'yazildi', bekleyenMakbuz: false, musteriId: M1 });
    expect(bagDepo.hepsi()).toMatchObject([{ musteri_id: M1, tur: 'fqdn', deger: ALAN, durum: 'onayli', kaynak: 'netlestirme' }]);
    expect(db.get<{ durum: string }>('SELECT durum FROM netlestirme_adayi WHERE anahtar = ?', KUME)).toEqual({ durum: 'yazildi' });
    expect(esitle).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(olaylar)).not.toContain(ALAN);
    expect(JSON.stringify(olaylar)).not.toContain('Örnek');
  });

  it('409 revision_conflict sonrası kart taslak olur, önizleme kapanır ve hata kartta saklanır', async () => {
    tohumlaYansima(db);
    const fetchFn = vi.fn<typeof globalThis.fetch>(async () => jsonYanit(409, HATA_409));
    const { yazici, bagDepo, revizyon } = kur(fetchFn);
    const on = yazici.onizle({ kume: KUME, revizyon });

    const { kart } = await yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon });
    expect(kart.durum).toBe('taslak');
    expect(kart.onizleme).toBeNull();
    expect(kart.bekleyenMakbuz).toBe(false);
    expect(kart.hata).toMatchObject({ kod: 'revision_conflict', httpDurum: 409 });
    expect(bagDepo.hepsi()).toHaveLength(0);
  });

  it('422 ownership_invalid sonrası kart hata durumuna geçer', async () => {
    tohumlaYansima(db);
    const fetchFn = vi.fn<typeof globalThis.fetch>(async () => jsonYanit(422, HATA_422));
    const { yazici, revizyon } = kur(fetchFn);
    const on = yazici.onizle({ kume: KUME, revizyon });

    const { kart } = await yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon });
    expect(kart.durum).toBe('hata');
    expect(kart.hata).toMatchObject({ kod: 'ownership_invalid', httpDurum: 422 });
  });

  it('belirsiz sonuç (503) sonrası bekleyen_makbuz=1; makbuzAl aynı gövde ve anahtarla tamamlar ve bağları yazar', async () => {
    tohumlaYansima(db);
    const istekler: string[] = [];
    const fetchFn = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      const govdeStr = String(init?.body);
      istekler.push(govdeStr);
      if (istekler.length === 1) return jsonYanit(503, { code: 'transient_conflict', request_id: '77777777-7777-4777-8777-777777777777' });
      const govde = JSON.parse(govdeStr) as Record<string, unknown>;
      return jsonYanit(200, { ...YANIT_200, mutation_key: govde['mutation_key'] });
    });
    const { servis, yazici, bagDepo, revizyon } = kur(fetchFn);
    const on = yazici.onizle({ kume: KUME, revizyon });

    const ilk = await yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon });
    expect(ilk.kart).toMatchObject({ durum: 'yaziliyor', bekleyenMakbuz: true });
    expect(bagDepo.hepsi()).toHaveLength(0);
    // Makbuz beklerken yeniden yazma ve eleme engellenir
    expect(await hataKodu(yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon }))).toBe('makbuz_bekliyor');
    expect(await hataKodu(() => servis.topluEle({ kumeler: [KUME], neden: 'deneme' }))).toBe('makbuz_bekliyor');

    const son = await yazici.makbuzAl({ kume: KUME });
    expect(son.kart).toMatchObject({ durum: 'yazildi', bekleyenMakbuz: false, musteriId: M1 });
    expect(istekler).toHaveLength(2);
    expect(istekler[1]).toBe(istekler[0]);
    expect(bagDepo.hepsi()).toMatchObject([{ musteri_id: M1, tur: 'fqdn', deger: ALAN, durum: 'onayli', kaynak: 'netlestirme' }]);
  });

  it('yapılandırma özeti (showcaseBagiAl) değişince gönderim iptal olur', async () => {
    tohumlaYansima(db);
    const fetchFn = vi.fn<typeof globalThis.fetch>();
    const { yazici, revizyon, configOzetiRef } = kur(fetchFn);
    const on = yazici.onizle({ kume: KUME, revizyon });
    configOzetiRef.deger = 'degisen-ozet';

    expect(await hataKodu(yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon }))).toBe('onizleme_bayat');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('kesit sürümü açıkça 2 değilse (boş v1 kesiti dahil) önizleme yansima_eski verir', () => {
    tohumlaYansima(db);
    const k = kur(vi.fn<typeof globalThis.fetch>());
    for (const surum of [1, null]) {
      db.run('UPDATE yansima_durumu SET kesit_surumu = ?', surum);
      expect(() => k.yazici.onizle({ kume: KUME, revizyon: k.revizyon })).toThrow(expect.objectContaining({ kod: 'yansima_eski' }));
    }
  });

  it('elenen ya da ertelenen kümeden önizleme ve yazım yok; erteleme bekleyen onayı kapatır', async () => {
    tohumlaYansima(db);
    const fetchFn = vi.fn<typeof globalThis.fetch>();
    const { servis, yazici, revizyon } = kur(fetchFn);
    const on = yazici.onizle({ kume: KUME, revizyon });
    servis.topluEle({ kumeler: [KUME], neden: 'deneme' });
    expect(db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', on.onayId)?.status).toBe('expired');
    const rev = servis.kartDetay(KUME).revizyon;
    expect(await hataKodu(() => yazici.onizle({ kume: KUME, revizyon: rev }))).toBe('kart_bayat');

    servis.geriAl({ kumeler: [KUME] });
    const on2 = yazici.onizle({ kume: KUME, revizyon: rev });
    servis.ertele({ kume: KUME });
    expect(db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', on2.onayId)?.status).toBe('expired');
    expect(servis.kartDetay(KUME)).toMatchObject({ durum: 'taslak', onizleme: null });
    expect(await hataKodu(yazici.yaz({ kume: KUME, onayId: on2.onayId, hash: on2.hash, revizyon: rev }))).toBe('onizleme_bayat');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('eşzamanlı makbuz istekleri tek POST paylaşır; geç gelen sonuç başarılı yazımı bozmaz', async () => {
    tohumlaYansima(db);
    let sayac = 0;
    let birak: (() => void) | undefined;
    const fetchFn = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      sayac += 1;
      if (sayac === 1) return jsonYanit(503, { code: 'transient_conflict' });
      await new Promise<void>((coz) => { birak = coz; });
      const govde = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonYanit(200, { ...YANIT_200, mutation_key: govde['mutation_key'] });
    });
    const { yazici, revizyon } = kur(fetchFn);
    const on = yazici.onizle({ kume: KUME, revizyon });
    await yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon });
    const a = yazici.makbuzAl({ kume: KUME });
    const b = yazici.makbuzAl({ kume: KUME });
    await vi.waitFor(() => { expect(birak).toBeDefined(); });
    birak?.();
    const [ra, rb] = await Promise.all([a, b]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(ra.kart).toMatchObject({ durum: 'yazildi', bekleyenMakbuz: false });
    expect(rb.kart).toMatchObject({ durum: 'yazildi', bekleyenMakbuz: false });
  });

  it('makbuz beklerken yeni üye katılsa da sonuç yalnız onaylanan üyelere uygulanır; kart erişilebilir kalır', async () => {
    tohumlaYansima(db);
    let sayac = 0;
    const fetchFn = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      sayac += 1;
      if (sayac === 1) return jsonYanit(503, { code: 'transient_conflict' });
      const govde = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonYanit(200, { ...YANIT_200, mutation_key: govde['mutation_key'] });
    });
    const { servis, yazici, revizyon, coolifyRef } = kur(fetchFn);
    const on = yazici.onizle({ kume: KUME, revizyon });
    await yazici.yaz({ kume: KUME, onayId: on.onayId, hash: on.hash, revizyon });
    // Daha küçük anahtarlı yeni üye: küme anahtarını değiştirirdi.
    coolifyRef.uygulamalar = [{ panelId: 'p1', uuid: 'u1', ad: 'app', fqdnler: [ALAN], repo: null, canli: true }];
    servis.yenile();
    expect(servis.kuyruk({ kapsam: 'acik' }).ogeler).toEqual(expect.arrayContaining([
      expect.objectContaining({ kume: KUME, bekleyenMakbuz: true }),
    ]));
    const son = await yazici.makbuzAl({ kume: KUME });
    expect(son.kart).toMatchObject({ durum: 'yazildi' });
    const durum = (a: string): string | undefined => db.get<{ durum: string }>('SELECT durum FROM netlestirme_adayi WHERE anahtar = ?', a)?.durum;
    expect(durum(KUME)).toBe('yazildi');
    expect(durum('coolify:p1:u1')).toBe('acik');
  });
});
