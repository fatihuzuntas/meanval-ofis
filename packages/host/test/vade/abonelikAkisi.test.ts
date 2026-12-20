import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AbonelikKaydetParamsSemasi, AbonelikYazimSonucuSemasi, VadeListeSonucuSemasi, YanitSemasi, type Metod,
} from '@ofis/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchSarmalOlustur } from '../../src/ag/fetchSarmal.js';
import { finansSnapshotDeposuOlustur } from '../../src/finans/depo.js';
import { FinansIstemcisi } from '../../src/finans/istemci.js';
import { FinansServisi } from '../../src/finans/zamanlayici.js';
import { cekirdekMetotlariKaydet } from '../../src/ipc/metotlar.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { kasaAc, type Kasa } from '../../src/kisisel/kasa.js';
import { ozetKaynagiOlustur } from '../../src/ozet/anlik.js';
import { birlestir } from '../../src/vade/birlestir.js';
import { vadeleriKuyrugaAl } from '../../src/vade/kuyruk.js';
import { uretici, vadeAdaylariniGrupla } from '../../src/vade/uretici.js';
import { BASLANGIC, SOHBET, kur, telegramBasari } from '../outbox/kurulum.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

vi.mock('node:child_process', { spy: true });

const FATURA = {
  kurum: 'kisisel', tur: 'ev', dongu: 'tek', vade: '2026-11-24', etiket: 'FATURA-KANARYA-7f3a',
  tutarKurus: 678987, saglayici: 'SAGLAYICI-KANARYA-7f3a', fqdn: 'fatura-kanarya-7f3a.example',
} as const;
const KANARYALAR = [FATURA.etiket, FATURA.saglayici, FATURA.fqdn, String(FATURA.tutarKurus), 'KANARYA-ILAC-7f3a'];
const SHOWCASE = 'https://showcase.example';
const token = 'cd'.repeat(32);
let kasa: Kasa;
let veri: string;
let ortam: ReturnType<typeof kur>;
let sunucu: IpcSunucusu | undefined;
let istekler: string[];

beforeEach(() => {
  vi.clearAllMocks();
  veri = mkdtempSync(join(tmpdir(), 'ofis-vade-'));
  kasa = kasaAc({ yollar: { veri }, anahtarSaglayici: new BellekAnahtarSaglayici() });
  istekler = [];
  ortam = kur({
    yol: join(veri, 'ofis.db'), ozelVadeIzinli: () => true,
    fetchFn: async (_url, init) => {
      istekler.push(String(init?.body));
      return telegramBasari(istekler.length);
    },
  });
});

afterEach(async () => {
  await sunucu?.kapat();
  sunucu = undefined;
  ortam.kapat();
  kasa.kapat();
  rmSync(veri, { recursive: true, force: true });
});

async function sahteMainBagla(finans: FinansServisi) {
  const soketYolu = join(veri, 'host.sock');
  sunucu = new IpcSunucusu({ soketYolu, token, hostVersion: 'test', kayitModu: ortam.mod });
  cekirdekMetotlariKaydet({
    sunucu, yayinci: ortam.yazici, hostVersion: 'test', finansServisi: finans,
    abonelik: { kasa, kurumEtkinMi: id => Object.hasOwn(ortam.ayar.kurumlar, id), simdi: () => ortam.durum.simdi },
  });
  await sunucu.dinle();
  const main = await Istemci.ac(soketYolu);
  main.gonder({ protocolVersion: 1, token, rol: 'ui' });
  expect((await main.bekle(1))[0]).toMatchObject({ ok: true });
  let sira = 0;
  return async (method: Metod, params: unknown = {}) => {
    const id = String(++sira);
    main.gonder({ v: 1, id, method, params });
    return YanitSemasi.parse(await main.bul(idIle(id)));
  };
}

function finansAnligiYaz(hizmetTarihi = '2026-11-24') {
  finansSnapshotDeposuOlustur(ortam.db).basariliKaydet({
    as_of: '2026-11-22T06:00:00Z', payments: [], services: [{
      id: 's1', customer_id: 'm1', customer_name: 'Sentetik Müşteri', type: 'alan_adi', domain: 'ornek.example',
      period_end: hizmetTarihi, is_active: true, amount: 20, currency: 'EUR',
    }],
  }, BASLANGIC);
}

function sonucAl(yanit: ReturnType<typeof YanitSemasi.parse>): unknown {
  if (!yanit.ok) throw new Error(yanit.hata.kod);
  return yanit.result;
}

it('09:00 ilişkili vadeleri ayrı anahtarlarla kuyruğa alır ve Telegram’da tek makbuzla iki satır teslim eder', async () => {
  const depo = kasa.abonelik();
  const { deger: { id } } = depo.kaydet(AbonelikKaydetParamsSemasi.parse({ ...FATURA, kurum: 'meanval', tur: 'domain' }));
  depo.bagla({ id, kaynak: 'customer_service', kaynakId: 's1', iliski: 'iliskili', onay: 'onayli' });
  finansAnligiYaz('2026-11-29');
  const finans = new FinansServisi({ db: ortam.db, saat: () => BASLANGIC,
    istemci: new FinansIstemcisi({ fetchSarmal: fetchSarmalOlustur({}), okumaTokeniAl: () => null }) });
  ortam.onayla(['bill_due', 'service_expiring']);
  for (let i = 0; i < 2; i++) vadeleriKuyrugaAl({ ...ortam, kanallar: ['telegram'], finansServisi: finans, kasaKaynak: depo }, BASLANGIC);
  await ortam.calisan.tik();
  expect(istekler.map(s => JSON.parse(s) as unknown)).toEqual([
    { chat_id: SOHBET, text: 'Vade hatırlatması · 2 gün kaldı\nHizmet bitişi · 7 gün kaldı' },
  ]);
  expect(ortam.db.all('SELECT dedupe_key, status, channel_ref FROM notification_outbox ORDER BY rowid')).toEqual([
    { dedupe_key: `vade:bill:${id}:2026-11-24:7:telegram`, status: 'gonderildi', channel_ref: '1' },
    { dedupe_key: 'vade:customer_service:s1:2026-11-29:7:telegram', status: 'gonderildi', channel_ref: '1' },
  ]);
  ortam.yazici.flush();
  // Kusur 8: grup tek makbuzla gider ama her satır kendi `notification.sent` olayını alır.
  expect(ortam.db.get("SELECT COUNT(*) AS n FROM event WHERE type = 'notification.sent'")).toEqual({ n: 2 });
  await ortam.calisan.tik();
  expect(istekler).toHaveLength(1);
});

it('Showcase çevrimdışıyken eski finansı ve yerel faturayı gösterir, kişisel alanları çıkışlara yazmaz', async () => {
  finansAnligiYaz();
  kasa.planEkle({ dilim: 'sabah', zamanlama: {}, saglik: { ad: 'KANARYA-ILAC-7f3a' } });
  const simdi = () => ortam.durum.simdi;
  const fetchFn = vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 }));
  const finans = new FinansServisi({ db: ortam.db, saat: simdi, istemci: new FinansIstemcisi({
    fetchSarmal: fetchSarmalOlustur({ showcaseUrl: SHOWCASE, fetchFn, cozumleFn: async () => ['203.0.113.1'] }),
    okumaTokeniAl: () => 'sahte-showcase-token', saat: simdi,
  }) });
  await finans.yenile({ elle: true });
  expect(fetchFn).toHaveBeenCalledOnce();
  const cagir = await sahteMainBagla(finans);
  expect(await cagir('abonelik.kaydet', { ...FATURA, vade: '2026-02-30' })).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  const { deger: { id } } = AbonelikYazimSonucuSemasi.parse(sonucAl(await cagir('abonelik.kaydet', FATURA)));
  const liste = VadeListeSonucuSemasi.parse(sonucAl(await cagir('vade.liste')));
  expect(liste).toMatchObject({ durum: 'eski', eskiVeriEtiketi: expect.stringContaining('2026-11-22') });
  expect(liste.kalemler).toMatchObject([
    { kaynak: 'bill', kaynakId: id, etiket: FATURA.etiket, sinif: 'ozel', kalanGun: 2 },
    { kaynak: 'customer_service', kaynakId: 's1', sinif: 'is' },
  ]);
  expect(liste.toplamlar.ode.TRY.toplamKurus).toBe(FATURA.tutarKurus);
  expect(sonucAl(await cagir('vade.liste', { kurum: 'kisisel' }))).toMatchObject({ kalemler: [expect.objectContaining({ kaynakId: id })] });
  expect(await cagir('abonelik.bagla', { id, kaynak: 'payment', kaynakId: 'p1', iliski: 'ayni' })).toMatchObject({ ok: false });

  const depo = kasa.abonelik();
  const vadeKasa = () => ({ faturalar: depo.faturalar(), baglar: depo.baglar() });
  ortam.onayla(['bill_due']);
  vadeleriKuyrugaAl({ ...ortam, kanallar: ['telegram'], finansServisi: finans, kasaKaynak: depo }, simdi());
  await ortam.calisan.tik();
  expect(istekler.map(s => JSON.parse(s) as unknown)).toEqual([{ chat_id: SOHBET, text: 'Vade hatırlatması' }]);
  expect(ortam.db.all('SELECT payload_json, status FROM notification_outbox')).toEqual([
    { payload_json: JSON.stringify({ kimlik: id }), status: 'gonderildi' },
  ]);
  const yedek = join(veri, 'ofis-yedek.db');
  await ortam.db.backup(yedek);
  for (const dosya of [join(veri, 'ofis.db'), join(veri, 'ofis.db-wal'), yedek]) {
    const icerik = readFileSync(dosya);
    for (const kanarya of KANARYALAR) expect(icerik.includes(kanarya), dosya).toBe(false);
  }

  ortam.mod.ayarla(true);
  const kayitModu = VadeListeSonucuSemasi.parse(sonucAl(await cagir('vade.liste')));
  expect(kayitModu.kalemler.map(k => k.kaynak)).toEqual(['customer_service']);
  expect(kayitModu.toplamlar.ode.TRY.toplamKurus).toBe(0);
  for (const kanarya of KANARYALAR) expect(JSON.stringify(kayitModu)).not.toContain(kanarya);
  expect(await cagir('abonelik.sil', { id })).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
  ortam.mod.ayarla(false);

  const ozet = ozetKaynagiOlustur({ db: ortam.db, etkin: () => ortam.ayar, vadeKasa });
  const pencere = { ilkGun: '2026-11-22', sonGun: '2026-11-22' };
  expect(ozet(pencere)?.find(k => k.id === 'kisisel')?.vade).toBe(1);
  sonucAl(await cagir('abonelik.odendi', { id, vade: FATURA.vade }));
  expect(ozet(pencere)?.find(k => k.id === 'kisisel')?.vade).toBe(0);
  sonucAl(await cagir('abonelik.sil', { id }));
  expect(spawn).not.toHaveBeenCalled();
  expect(spawnSync).not.toHaveBeenCalled();
});

it('bağlı yenilemeyi tekilleştirir ve ilişkili iki tarih için iki ayrı aday üretir', async () => {
  finansAnligiYaz('2026-11-29');
  const finans = new FinansServisi({ db: ortam.db, saat: () => ortam.durum.simdi, yenilemeDk: 20_000 });
  const cagir = await sahteMainBagla(finans);
  const { deger: { id } } = AbonelikYazimSonucuSemasi.parse(sonucAl(await cagir('abonelik.kaydet', {
    ...FATURA, kurum: 'meanval', tur: 'domain', vade: '2026-11-29', fqdn: 'ornek.example',
  })));
  const bag = { id, kaynak: 'customer_service', kaynakId: 's1' };
  sonucAl(await cagir('abonelik.bagla', { ...bag, iliski: 'ayni' }));
  const depo = kasa.abonelik();
  const kalemler = () => birlestir({ finans: finans.gorunumAl(), faturalar: depo.faturalar(), baglar: depo.baglar(), simdiMs: BASLANGIC }).kalemler;
  expect(kalemler().map(k => k.kaynakId)).toEqual(['s1']);
  const ayni = uretici({ kalemler: kalemler(), simdiMs: BASLANGIC, kanallar: ['telegram', 'mac'] });
  expect(ayni.adaylar.map(a => a.dedupeKey)).toEqual([
    'vade:customer_service:s1:2026-11-29:7:telegram', 'vade:customer_service:s1:2026-11-29:7:mac',
  ]);
  const telegramRevizyonu = ortam.onayla(['service_expiring']);
  const macRevizyonu = ortam.onayla(['service_expiring'], 'mac');
  for (const a of ayni.adaylar) {
    const policyRevision = a.channel === 'mac' ? macRevizyonu : telegramRevizyonu;
    expect(ortam.depo.olaylaEkle(ortam.yazici, { ...a, policyRevision }, BASLANGIC)).not.toBeNull();
    expect(ortam.depo.olaylaEkle(ortam.yazici, { ...a, policyRevision }, BASLANGIC)).toBeNull();
  }
  expect(ortam.db.all('SELECT channel, COUNT(*) AS adet FROM notification_outbox GROUP BY channel ORDER BY channel')).toEqual([
    { channel: 'mac', adet: 1 }, { channel: 'telegram', adet: 1 },
  ]);

  sonucAl(await cagir('abonelik.bagla', { ...bag, iliski: 'iliskili' }));
  sonucAl(await cagir('abonelik.kaydet', { ...FATURA, id, kurum: 'meanval', tur: 'domain' }));
  const ilgili = kalemler();
  expect(ilgili.map(k => k.vade)).toEqual(['2026-11-24', '2026-11-29']);
  expect(ilgili[0]?.grup).toBe(ilgili[1]?.grup);
  const adaylar = uretici({ kalemler: ilgili, simdiMs: BASLANGIC }).adaylar;
  expect(vadeAdaylariniGrupla(adaylar).map(g => g.map(a => a.topic))).toEqual([['bill_due', 'service_expiring']]);
  ortam.onayla(['bill_due', 'service_expiring']);
  for (const gun of ['2026-11-24', '2026-11-29']) {
    ortam.durum.simdi = Date.parse(`${gun}T06:00:00Z`);
    vadeleriKuyrugaAl({ ...ortam, kanallar: ['telegram'], finansServisi: finans, kasaKaynak: depo, vadePencereGun: () => [0] }, ortam.durum.simdi);
    await ortam.calisan.tik();
  }
  expect(istekler.map(s => JSON.parse(s) as unknown)).toEqual([
    { chat_id: SOHBET, text: 'Vade hatırlatması · Bugün' },
    { chat_id: SOHBET, text: 'Hizmet bitişi · Bugün' },
  ]);
});

it('dönem başına teslim yapar, eski bekleyen tarihi iptal eder ve M1a satırını korur', async () => {
  const depo = kasa.abonelik();
  const fatura = AbonelikKaydetParamsSemasi.parse({ ...FATURA, dongu: 'aylik', vade: '2027-01-15' });
  const { deger: { id } } = depo.kaydet(fatura);
  const simdi = (gun: string) => Date.parse(`${gun}T06:00:00Z`);
  ortam.durum.simdi = simdi('2026-12-16');
  const policyRevision = ortam.onayla(['bill_due', 'payment_due']);
  const m1a = ortam.depo.ekle({
    dedupeKey: 'vade:payment:p1:2027-01-15:30:telegram', channel: 'telegram', topic: 'payment_due', refId: 'p1',
    policyRevision, sensitivity: 'is', payload: { kalanGun: 30 },
  }, ortam.durum.simdi)!;
  const kuyrukla = () => vadeleriKuyrugaAl({ ...ortam, kanallar: ['telegram'], kasaKaynak: depo }, ortam.durum.simdi);
  async function teslimEt(gun: string) {
    ortam.durum.simdi = simdi(gun);
    kuyrukla();
    await ortam.calisan.tik();
  }
  for (const gun of ['2026-12-16', '2027-01-08', '2027-01-15']) await teslimEt(gun);
  depo.odendi({ id, vade: '2027-01-15' }, ortam.durum.simdi);
  for (const gun of ['2027-01-16', '2027-02-08', '2027-02-15']) await teslimEt(gun);
  depo.odendi({ id, vade: '2027-02-15' }, ortam.durum.simdi);
  expect(istekler).toHaveLength(7);
  expect(ortam.depo.al(m1a)?.status).toBe('gonderildi');

  ortam.durum.simdi = simdi('2027-03-08');
  kuyrukla();
  depo.kaydet({ ...fatura, id, vade: '2027-03-16' });
  await teslimEt('2027-03-08');
  expect(istekler).toHaveLength(8);
  expect(ortam.db.all("SELECT dedupe_key, status FROM notification_outbox WHERE dedupe_key LIKE '%2027-03-%' ORDER BY dedupe_key")).toEqual([
    { dedupe_key: `vade:bill:${id}:2027-03-15:7:telegram`, status: 'iptal' },
    { dedupe_key: `vade:bill:${id}:2027-03-16:30:telegram`, status: 'gonderildi' },
  ]);
});
