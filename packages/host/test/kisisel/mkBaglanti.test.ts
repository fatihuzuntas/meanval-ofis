import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GOOGLE_KAPSAMLARI, KfinansRaporSemasi, NotListeSonucuSemasi, OfisYamlSemasi, type Metod } from '@ofis/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ClaudeQuery } from '../../src/adapters/claude/sdk.js';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { adaptorKaydiKur } from '../../src/baslat/adaptorler.js';
import { kisiselMkKaydet } from '../../src/baslat/kisiselMk.js';
import { MacKanali } from '../../src/bildirim/macKanali.js';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc } from '../../src/db.js';
import type { LoopbackDonusu } from '../../src/google/loopback.js';
import { GOOGLE_AG_HEDEFLERI } from '../../src/google/oauth.js';
import { BellekGoogleSirDeposu } from '../../src/google/sirDeposu.js';
import { IpcSunucusu, type IstekBaglami } from '../../src/ipc/sunucu.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { kasaAc } from '../../src/kisisel/kasa.js';
import type { GorevOlusturGirdisi } from '../../src/kisisel/notlar/ata.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { GorevDeposu } from '../../src/orkestrasyon/depo.js';
import { orkestraMetotlariKaydet } from '../../src/orkestrasyon/rpc.js';
import { OrkestraServisi } from '../../src/orkestrasyon/servis.js';
import { Zincir } from '../../src/orkestrasyon/zincir.js';
import { OutboxDeposu } from '../../src/outbox/depo.js';
import { aliciOzeti, OutboxPolitikasi } from '../../src/outbox/politika.js';
import { SimdiIsBildirimleri } from '../../src/simdi/bildirim.js';
import { SahteEventKit, ISTEMCI_ID, ISTEMCI_SIRRI } from './takvim/kurulum.js';

const TEMIZLIK: (() => void | Promise<void>)[] = [];
const SHOWCASE = 'https://showcase.example.test';
afterEach(async () => { for (const temizle of TEMIZLIK.splice(0).reverse()) await temizle(); });

function kur() {
  const veri = mkdtempSync(join(tmpdir(), 'ofis-mk-'));
  const db = dbAc(join(veri, 'ofis.db'));
  migrationUygula(db);
  const yazici = new OlayYazici(db);
  const kasa = kasaAc({ yollar: { veri }, anahtarSaglayici: new BellekAnahtarSaglayici() });
  TEMIZLIK.push(() => rmSync(veri, { force: true, recursive: true }), () => db.kapat(), () => yazici.kapat(), () => kasa.kapat());
  const saat = () => Date.parse('2026-11-22T06:00:00Z');
  const kayitModu = new KayitModu({ takmaAdlar: () => ({}) });
  const sunucu = new IpcSunucusu({ soketYolu: join(veri, 'h.sock'), token: 'a'.repeat(64), hostVersion: '1', kayitModu });
  const ek = new SahteEventKit();
  ek.olaylar = [{ takvimId: 'ek-is', id: 'cal1', baslik: 'Toplantı', tumGun: false, iptal: false,
    baslangic: '2026-11-22T08:00:00Z', bitis: '2026-11-22T09:00:00Z' }];
  ek.animsaticilar = [{ listeId: 'ek-liste', id: 'g1', baslik: 'Bağlı görev', tamamlandi: false, vadeGun: '2026-11-22' }];
  const cerceveGonder = vi.fn<(cerceve: { readonly tur: string }) => boolean>(() => true);
  const macKanali = new MacKanali({ kayitModuAcik: () => kayitModu.acik, saat });
  macKanali.abone({ baglantiNo: 1, cerceveGonder, kapaninca: () => undefined });
  const baglam: IstekBaglami = { rol: 'ui', runId: null, baglantiNo: 1, cerceveGonder,
    kapaninca: () => undefined, yanittanSonra: () => undefined, olayGonder: () => 'gonderildi' };
  const metotlar = vi.spyOn(sunucu, 'metotKaydet');
  const ayar = OfisYamlSemasi.parse({ surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }],
    kisisel: { takvim: { etkin: true, googleIstemciId: ISTEMCI_ID }, notlar: { etkin: true }, finans: { etkin: true } } });
  const etkin = () => ayar;
  const query = vi.fn<ClaudeQuery>(() => ({
    async *[Symbol.asyncIterator]() {
      yield { type: 'result', subtype: 'success', is_error: false, session_id: 'OTURUM-KANARYA', result: 'YANIT-KANARYA',
        total_cost_usd: 0.01, usage: { input_tokens: 4, output_tokens: 2 } };
    }, close() {},
  }));
  const adaptorler = adaptorKaydiKur({ etkin, runtime: null, kosularDizini: join(veri, 'kosular'), claudeQuery: query });
  const orkestra = new OrkestraServisi({ db, etkin, adaptorler, veriDizini: veri, ofisYamlYolu: join(veri, 'ofis.yaml'),
    olayYaz: o => yazici.yaz(o) });
  orkestraMetotlariKaydet(sunucu, orkestra);
  TEMIZLIK.push(() => orkestra.durdur());
  const gorevOlustur = vi.fn(async (g: GorevOlusturGirdisi) => {
    new GorevDeposu(db).gorevEkle('not-gorevi', g.prompt, g.calisanId, saat(), g.sensitivity);
    return { gorevId: 'not-gorevi' };
  });
  const donus = Promise.withResolvers<LoopbackDonusu>();
  const fetchFn = vi.fn<typeof fetch>(async (girdi) => {
    const url = new URL(String(girdi));
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'sahte-google-erisim', expires_in: 3600,
      refresh_token: 'sahte-google-yenileme', scope: GOOGLE_KAPSAMLARI.join(' ') });
    if (url.pathname.endsWith('/calendars/primary')) return Response.json({ id: 'sahte-birincil' });
    return Response.json({ items: [] });
  });
  const ag = new FetchSarmal({ hedefler: GOOGLE_AG_HEDEFLERI, showcaseUrl: SHOWCASE, fetchFn,
    cozumleFn: async () => ['203.0.113.1'] });
  const googleSirlar = new BellekGoogleSirDeposu(ISTEMCI_SIRRI);
  const katman = kisiselMkKaydet({ sunucu, kasa: { al: () => kasa }, etkin,
    yollar: { gelistirme: true }, macKanali, saat, eventKit: ek.calistir, gorevOlustur: () => gorevOlustur,
    googleSirlar, googleLoopback: async () => ({ redirectUri: 'http://127.0.0.1:12345/oauth2/donus', sonaErme: saat() + 120_000,
      donus: donus.promise, acikMi: () => true, kapat: () => donus.reject(new Error('kapalı')) }),
    ag,
  });
  TEMIZLIK.push(() => katman.kapat());
  async function cagir(metod: Metod, p: unknown = {}) {
    const kayit = metotlar.mock.calls.find(([ad]) => ad === metod);
    if (kayit === undefined) throw new Error(`RPC kayıtlı değil (${metod})`);
    const baslangic = kayitModu.anlik();
    const result: unknown = await kayit[1](p, baglam);
    const yanit = cikisaHazirla({ tur: 'yanit', baslangic, yanit: { ok: true, id: 'test', result } }, kayitModu);
    if (!yanit.ok) throw new Error(yanit.hata.mesaj);
    return yanit.result;
  }
  return { veri, db, yazici, kasa, ek, katman, cagir, query, saat, macKanali, cerceveGonder, kayitModu, fetchFn, donus,
    googleSirlar, orkestra, ag };
}

it('takvim ve notlar ortak kasadan okunur, Mac izni olmadan not bildirimi çıkmaz', async () => {
  const k = kur();
  await k.katman.tik(k.saat());
  expect(await k.cagir('takvim.liste')).toMatchObject({ olaylar: [{ baslik: { deger: 'Toplantı' } }] });
  const not = z.object({ id: z.uuid() }).parse(await k.cagir('not.kaydet', {
    tur: 'yapilacak', sinif: 'ozel', baslik: 'Vade kanaryası', vade: '2026-11-22', vadeSaati: '09:00',
  }));
  expect(NotListeSonucuSemasi.parse(await k.cagir('not.liste')).ogeler.map(o => o.kaynak)).toEqual(['yerel', 'harici']);
  expect(k.katman.ozetBloglari('2026-11-22', false)).toEqual(['Takvim\n• 11:00', 'Yapılacaklar\n• 2 yapılacak']);
  await k.katman.tik(k.saat());
  await k.katman.tik(k.saat());
  expect(k.cerceveGonder).not.toHaveBeenCalled();
  expect(k.ek.cagrilar).toHaveLength(2);
  expect(k.query).not.toHaveBeenCalled();
  const alici = { id: not.id, calisanId: 'c1' };
  const { onizlemeHash } = z.object({ onizlemeHash: z.string() }).parse(await k.cagir('not.ataOnizle', alici));
  await k.cagir('not.ata', { ...alici, onizlemeHash });
  expect(k.db.get("SELECT sensitivity FROM task WHERE id = 'not-gorevi'")).toEqual({ sensitivity: 'ozel' });
});

it('Google onayı izinli ağ hedeflerini ve kasa bağlantısını kullanır', async () => {
  const k = kur();
  const baglanti = z.object({ url: z.url() }).parse(await k.cagir('google.baglan'));
  const url = new URL(baglanti.url);
  expect(url.origin).toBe('https://accounts.google.com');
  expect(url.searchParams.get('scope')?.split(' ')).toEqual(GOOGLE_KAPSAMLARI);
  k.donus.resolve({ kod: 'sahte-kod', durum: url.searchParams.get('state') ?? '' });
  await vi.waitFor(() => expect(k.kasa.takvim().db.get('SELECT COUNT(*) AS n FROM google_baglanti')).toEqual({ n: 1 }));
  const { id } = z.object({ id: z.uuid() }).parse(k.kasa.takvim().db.get('SELECT id FROM google_baglanti'));
  expect(k.googleSirlar.jetonOku(id)).toBe('sahte-google-yenileme');
  await k.cagir('takvim.yenile');
  expect(k.fetchFn.mock.calls.map(([girdi]) => new URL(String(girdi)).hostname)).toEqual(
    expect.arrayContaining(['oauth2.googleapis.com', 'www.googleapis.com', 'tasks.googleapis.com']));
});

it('google.baglan bilinmeyen bağlantı kimliğini yeni akış başlatmadan reddeder', async () => {
  const k = kur();
  await expect(k.cagir('google.baglan', { baglantiId: '2ad080e1-edd1-4df9-aedc-a30494e73ff1' }))
    .rejects.toMatchObject({ kod: 'google_baglanti_yok' });
  expect(k.fetchFn).not.toHaveBeenCalled();
});

const FINANS_P = { donem: { baslangic: '2026-11-01', bitis: '2026-11-30' }, soru: 'SORU-KANARYA',
  alici: { saglayici: 'claude', hesap: 'claude-ana', model: 'haiku' } };

it('kfinans sağlayıcı yolu kapalı: eski tek kullanımlık izinle dahi sağlayıcı çağrısı ve görev sıfır', async () => {
  const k = kur();
  await k.cagir('kfinans.kaydet', { tarih: '2026-11-22', yon: 'gider', tutarKurus: 7500, paraBirimi: 'TRY',
    odeyenKurum: 'gizli-kurum', kategori: 'market', karsiTaraf: 'KARSI-TARAF-KANARYA', not: 'NOT-KANARYA', billId: null });
  // Eski MK3 istemcisinin verip tüketmediği izin kasada duruyor.
  const izinId = randomUUID();
  const kasaDb = k.kasa.kfinans().db;
  kasaDb.run('INSERT INTO share_grant(id, preview_hash, soru_hash, alici, created_at) VALUES(?, ?, ?, ?, ?)',
    izinId, 'a'.repeat(43), 'b'.repeat(43), JSON.stringify(FINANS_P.alici), k.saat());
  const istekler: [Metod, unknown][] = [
    ['kfinans.onizle', FINANS_P], ['kfinans.izinVer', { ...FINANS_P, onizlemeHash: 'a'.repeat(43) }],
    ['kfinans.sor', { ...FINANS_P, id: izinId }], ['kfinans.sor', { id: izinId }], ['kfinans.yanit', { id: izinId }],
  ];
  for (const [metod, p] of istekler) await expect(k.cagir(metod, p)).rejects.toMatchObject({ kod: 'finans_yerel' });
  k.kayitModu.ayarla(true);
  await expect(k.cagir('kfinans.sor', { ...FINANS_P, id: izinId })).rejects.toMatchObject({ kod: 'finans_yerel' });
  expect(k.query).not.toHaveBeenCalled();
  expect(k.db.get('SELECT COUNT(*) AS n FROM task')).toEqual({ n: 0 });
  expect(k.db.get('SELECT COUNT(*) AS n FROM run')).toEqual({ n: 0 });
  expect(kasaDb.get('SELECT consumed_at FROM share_grant WHERE id = ?', izinId)).toEqual({ consumed_at: null });
  expect(k.db.get('SELECT COUNT(*) AS n FROM notification_outbox')).toEqual({ n: 0 });
  expect(readdirSync(k.veri)).not.toContain('kfinans-bos');
});

it('kfinans.rapor kasadan yerel döküm verir; kayıt modunda reddedilir', async () => {
  const k = kur();
  for (const [tarih, kategori, tutarKurus] of [['2026-11-03', 'market', 4000], ['2026-11-20', 'market', 1000],
    ['2026-10-12', 'market', 3000]] as const) {
    await k.cagir('kfinans.kaydet', { tarih, yon: 'gider', tutarKurus, paraBirimi: 'TRY', odeyenKurum: null, kategori,
      karsiTaraf: 'KARSI-TARAF-KANARYA', not: null, billId: null });
  }
  const sonuc = z.object({ sinif: z.literal('finans'), deger: KfinansRaporSemasi }).parse(await k.cagir('kfinans.rapor', { ay: '2026-11' }));
  expect(sonuc.deger).toEqual({ ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 2, paraBirimleri: [{
    paraBirimi: 'TRY', gelir: 0, gider: 5000, oncekiGelir: 0, oncekiGider: 3000,
    kategoriler: [{ kategori: 'market', yon: 'gider', tutarKurus: 5000, adet: 2, oncekiKurus: 3000 }] }] });
  expect(JSON.stringify(sonuc)).not.toContain('KARSI-TARAF-KANARYA');
  await expect(k.cagir('kfinans.rapor', { ay: '2026-13' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
  expect(k.query).not.toHaveBeenCalled();
  k.kayitModu.ayarla(true);
  await expect(k.cagir('kfinans.rapor', { ay: '2026-11' })).rejects.toMatchObject({ kod: 'kayit_modu' });
});

/** Öneri 2 öncesinden kalmış, tamamlanmış bir finans koşusu (eski ofis.db satırı). */
function eskiFinansKosusu(k: ReturnType<typeof kur>) {
  const depo = new GorevDeposu(k.db);
  const gorevId = randomUUID(), adimId = randomUUID(), kosuId = randomUUID(), ts = k.saat();
  k.db.tx(() => {
    depo.gorevEkle(gorevId, 'Kişisel finans sorgusu', 'kisisel-finans', ts, 'finans');
    depo.adimEkle(adimId, gorevId, 'kisisel-finans', null, 'Kişisel finans sorgusu', 0, 'calisiyor');
    depo.kosuEkle({ id: kosuId, adimId, deneme: 1, saglayici: 'claude', hesapId: 'claude-ana', model: 'haiku',
      cwd: k.veri, configHash: 'kisisel-finans', yetenekProfili: '{}', kurumId: null, oturumId: null });
    depo.kosuBasladi(kosuId, ts);
    depo.kosuBitti(kosuId, { durum: 'bitti', bitis: ts, tokIn: 4, tokOut: 2, tokCache: null, maliyet: null });
    depo.adimDurumu(adimId, 'bitti');
    depo.gorevDurumu(gorevId, 'bitti');
  });
  return { gorevId, kosuId };
}

it('eski finans görevinin zincir adımını kuyruğa almayı reddeder', async () => {
  const k = kur();
  const zincir = new Zincir({ servis: k.orkestra, db: k.db, olayYaz: o => k.yazici.yaz(o) });
  const { gorevId } = eskiFinansKosusu(k);
  await expect(zincir.onayla(gorevId, true)).rejects.toMatchObject({ kod: 'gorev_yok' });
  const adim = k.orkestra.depo.adimlar(gorevId)[0];
  if (adim === undefined) throw new Error('Finans adımı bulunamadı');
  await expect(k.orkestra.adimKuyrugaAl(gorevId, adim)).rejects.toMatchObject({
    kod: 'devam_edilemez', message: 'Finans koşusu tek çağrıdır',
  });
  expect(k.db.get('SELECT COUNT(*) AS n FROM run')).toEqual({ n: 1 });
  expect(k.query).not.toHaveBeenCalled();
});

it.each(['kosu.devam', 'kosu.hariciYap', 'gorev.devamEt', 'gorev.yanitla'] as const)(
  'eski finans görevinde %s çağrısını reddeder',
  async (metod) => {
    const k = kur();
    const { gorevId, kosuId } = eskiFinansKosusu(k);
    await expect(k.cagir(metod, metod === 'gorev.devamEt' ? { gorevId } : metod === 'gorev.yanitla' ? { gorevId, mesaj: 'devam' } : { kosuId })).rejects.toMatchObject({
      kod: 'devam_edilemez', message: 'Finans koşusu tek çağrıdır',
    });
    expect(k.db.all('SELECT id, status FROM run')).toEqual([{ id: kosuId, status: 'bitti' }]);
    expect(k.query).not.toHaveBeenCalled();
  },
);

it('eski finans görevinin görev-bitti olayı işlense bile teslim üretmez', async () => {
  const k = kur();
  const simdi = k.saat();
  const configHash = 'a'.repeat(64);
  const politika = new OutboxPolitikasi(k.db, () => ({ configHash, olaylar: ['task_done'] }));
  politika.kabulEt(k.yazici, { channel: 'telegram', configHash, aliciHash: aliciOzeti('telegram', '123'),
    olaylar: ['task_done'], simdi });
  const bildirim = new SimdiIsBildirimleri(k.db, { depo: new OutboxDeposu(k.db), politika, yazici: k.yazici });
  const { gorevId, kosuId } = eskiFinansKosusu(k);
  const olay = k.yazici.onayYaz({ type: 'gorev.bitti', ts: simdi, gorevId, runId: kosuId,
    calisanId: 'kisisel-finans', durum: 'bitti' });
  bildirim.tik(simdi);
  expect(k.db.get("SELECT observed_at FROM env_snapshot WHERE kind = 'm5_bildirim' AND target = 'is_imleci'"))
    .toEqual({ observed_at: olay.id });
  expect(k.db.get('SELECT COUNT(*) AS n FROM notification_outbox')).toEqual({ n: 0 });
  expect(k.query).not.toHaveBeenCalled();
});

it('ARK geliri yerel deftere eklenirken Showcase isteği sıfırdır', async () => {
  const k = kur();
  await k.ag.cagir(`${SHOWCASE}/api/office/v1/finance-summary`);
  expect(k.fetchFn).toHaveBeenCalledOnce();
  k.fetchFn.mockClear();
  await k.cagir('kfinans.kaydet', { tarih: '2026-11-22', yon: 'gelir', tutarKurus: 7500, paraBirimi: 'TRY',
    odeyenKurum: 'ark', kategori: 'danışmanlık', karsiTaraf: 'ARK', not: null, billId: null });
  const liste = await k.cagir('kfinans.liste', { baslangic: '2026-11-01', bitis: '2026-11-30' });
  expect(liste).toMatchObject({ deger: [{ odeyenKurum: 'ark', tutarKurus: 7500 }] });
  expect(k.fetchFn).toHaveBeenCalledTimes(0);
});
