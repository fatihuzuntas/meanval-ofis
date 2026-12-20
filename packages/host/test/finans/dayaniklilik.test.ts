import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { fetchSarmalOlustur } from '../../src/ag/fetchSarmal.js';
import { agKur, dinamikAg, showcaseKur } from '../../src/baslat/showcase.js';
import { dbAc } from '../../src/db.js';
import { finansSnapshotDeposuOlustur } from '../../src/finans/depo.js';
import { FinansIstemcisi } from '../../src/finans/istemci.js';
import { FinansServisi } from '../../src/finans/zamanlayici.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { SHOWCASE_OKUMA_ANAHTARI, ShowcaseBellekAnahtarlari } from '../../src/showcase/anahtar.js';
import { finansYanitiniDonustur, ShowcaseFinansYanitSemasi } from '../../src/showcase/finansSemasi.js';
import { birlestir } from '../../src/vade/birlestir.js';
import { uretici } from '../../src/vade/uretici.js';
import { ornekOzet } from './s7Yardimci.js';

const URL = 'https://showcase.example';
const TOKEN = 'sentetik-finans-tokeni';
const ILK_AN = Date.parse('2026-11-22T06:00:00Z');
let simdi: number;
let db: ReturnType<typeof dbAc>;
const saat = () => simdi;

beforeEach(() => {
  simdi = ILK_AN;
  db = dbAc(':memory:');
  migrationUygula(db);
});
afterEach(() => {
  vi.useRealTimers();
  db.kapat();
});

function servis(fetchFn: typeof fetch) {
  const istemci = new FinansIstemcisi({
    fetchSarmal: fetchSarmalOlustur({ showcaseUrl: URL, fetchFn, cozumleFn: async () => ['93.184.216.34'] }),
    okumaTokeniAl: () => TOKEN,
    saat,
  });
  return new FinansServisi({ db, istemci, saat });
}

it('7 · uzun hata istek kimliği iki başarısız yenilemede de son özeti korur', async () => {
  const istekId = 'r'.repeat(300);
  const finans = servis(vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(ornekOzet()))
    .mockImplementation(async () => Response.json({ request_id: istekId }, { status: 502 })));
  const ilk = await finans.yenile({ elle: true });
  for (let i = 0; i < 2; i++) {
    simdi += 1000;
    const sonuc = await finans.yenile({ elle: true });
    expect(sonuc).toMatchObject({
      durum: 'eski', sonBasariliYenilemeMs: ILK_AN, taksitler: ilk.taksitler,
    });
    expect(sonuc.hatalar).toHaveLength(i + 1);
    expect(sonuc.hatalar.at(-1)?.istekId).toBe(istekId.slice(0, 200));
    expect(finansSnapshotDeposuOlustur(db).oku()?.ozet?.payments).toHaveLength(1);
  }
});

it('7 · eski uzun istek kimlikli kayıt okunur, yanıta yansıyan token gizlenir', async () => {
  const finans = servis(vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(ornekOzet()))
    .mockResolvedValueOnce(Response.json({ request_id: TOKEN }, { status: 502 })));
  await finans.yenile({ elle: true });
  const ozet = finansSnapshotDeposuOlustur(db).oku();
  if (ozet === null) throw new Error('Finans anlığı yok');
  db.run("UPDATE env_snapshot SET data_json = ? WHERE kind = 'finance'", JSON.stringify({
    ...ozet, hatalar: [{ zamanMs: simdi, kod: 'http_hatasi', istekId: 'r'.repeat(300), mesaj: 'HTTP 502' }],
  }));
  const sonuc = await finans.yenile({ elle: true });
  expect(sonuc.taksitler).toHaveLength(1);
  expect(sonuc.hatalar).toHaveLength(2);
  expect(JSON.stringify(sonuc.hatalar)).not.toContain(TOKEN);
});

it('18 · bilinmeyen hizmetler tek uyarıyla atlanır, yeni bilinen kalemler kaydedilir', async () => {
  const ozet = ornekOzet();
  const hizmet = ozet.services[0]!;
  const finans = servis(vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(ozet))
    .mockResolvedValueOnce(Response.json({
      ...ozet,
      services: [
        { ...hizmet, source_id: 'yeni' },
        { ...hizmet, source_id: 'bilinmeyen-1', service_type: 'bulut' },
        { ...hizmet, source_id: 'bilinmeyen-2', service_type: 'eposta' },
      ],
    })));
  await finans.yenile({ elle: true });
  const sonuc = await finans.yenile({ elle: true });
  expect(sonuc.durum).toBe('guncel');
  expect(sonuc.taksitler).toHaveLength(1);
  expect(sonuc.hizmetler.map(h => h.id)).toEqual(['yeni']);
  expect(sonuc.uyarilar).toMatchObject([{ mesaj: expect.stringMatching(/bilinmeyen hizmet/i) }]);
  expect(finans.gorunumAl().uyarilar).toEqual(sonuc.uyarilar);
});

it('19 · GBP ve geçersiz para kodu toplamda kaybolmaz, TRY ayrı toplanır', async () => {
  const ozet = ornekOzet();
  const taksit = ozet.payments[0]!;
  const finans = servis(async () => Response.json({
    ...ozet,
    payments: [taksit, { ...taksit, source_id: 'gbp', currency: 'GBP' }, { ...taksit, source_id: 'tl', currency: 'tl' }],
  }));
  const sonuc = await finans.yenile({ elle: true });
  expect(sonuc.taksitler.map(t => t.paraBirimi)).toEqual(['GBP', 'TRY', 'XXX']);
  expect(sonuc.tahsilatToplami).toMatchObject({ TRY: { adet: 1, toplamKurus: 2500000 }, eksikTutarAdedi: 2 });
  expect(birlestir({ finans: sonuc, simdiMs: simdi }).toplamlar.tahsil).toEqual(sonuc.tahsilatToplami);
});

it('37 · Retry-After yeni servisle korunur ve süre bitince yenileme açılır', async () => {
  const fetchFn = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(ornekOzet()))
    .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { 'Retry-After': '3600' } }))
    .mockImplementation(async () => Response.json(ornekOzet()));
  const ilk = servis(fetchFn);
  await ilk.yenile({ elle: true });
  simdi += 1000;
  const sinirli = await ilk.yenile({ elle: true });
  expect(sinirli.hatalar.at(-1)?.kod).toBe('hiz_siniri');
  ilk.durdur();
  const yeni = servis(fetchFn);
  await yeni.yenile({ elle: true });
  expect(fetchFn).toHaveBeenCalledTimes(2);
  simdi += 3600_000;
  expect((await yeni.yenile({ elle: true })).durum).toBe('guncel');
  expect(fetchFn).toHaveBeenCalledTimes(3);
});

it('37 · onaylı ayar yenilenince finans aralığı değişir ve CRM kaldırılınca zamanlayıcı durur', async () => {
  vi.useFakeTimers();
  let ayar: OfisYaml = OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    projeler: { 'crm-vitrin': { kurum: 'meanval' } },
    crm: { kaynak: 'crm-vitrin', sir: 'ofis.showcase.service', url: URL },
    finans: { yenilemeDk: 15 },
  });
  const fetchFn = vi.fn<typeof fetch>(async () => Response.json(ornekOzet()));
  const dikis = {
    fetchFn, cozumleFn: async () => ['93.184.216.34'], saat,
    showcaseAnahtarlari: new ShowcaseBellekAnahtarlari({ [SHOWCASE_OKUMA_ANAHTARI]: TOKEN }),
  };
  const ag = dinamikAg(() => agKur(ayar, dikis));
  const yazici = new OlayYazici(db);
  const { finans } = showcaseKur({ db, ag: ag.ag, etkin: () => ayar, yazici, gelistirme: false, dikis });
  try {
    await finans.baslat();
    expect(fetchFn).toHaveBeenCalledOnce();
    ayar = { ...ayar, finans: { yenilemeDk: 1 } };
    ag.yenile();
    simdi += 60_000;
    await vi.advanceTimersByTimeAsync(60_000);
    expect.soft(fetchFn).toHaveBeenCalledTimes(2);
    ayar = { ...ayar };
    delete ayar.crm;
    ag.yenile();
    expect.soft(finans.calisiyor).toBe(false);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  } finally {
    await finans.kapat();
    yazici.kapat();
  }
});

it('46 · bir müşterinin farklı domain vadeleri sıra değişse de ayrı bildirimlere dönüşür', async () => {
  const uyarilar = ['2026-11-23', '2026-11-24'].map(domain_expiry_date => ({
    code: 'domain_match_required', customer_id: 'cust-1',
    service_id: null, service_period_end: null, domain_expiry_date,
  }));
  const ozet = ornekOzet();
  const fetchFn = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ...ozet, warnings: uyarilar }))
    .mockResolvedValueOnce(Response.json({ ...ozet, warnings: [...uyarilar].reverse() }));
  const finans = servis(fetchFn);
  const ilk = await finans.yenile({ elle: true });
  const ikinci = await finans.yenile({ elle: true });
  const ilkDomain = ilk.hizmetler.filter(h => h.kaynak === 'project_domain');
  expect(ikinci.hizmetler.filter(h => h.kaynak === 'project_domain')).toEqual(ilkDomain);
  expect(new Set(ilkDomain.map(h => h.id)).size).toBe(2);
  const { kalemler } = birlestir({ finans: ikinci, simdiMs: simdi });
  const { adaylar } = uretici({ kalemler, simdiMs: simdi });
  expect(adaylar.filter(a => a.kaynak === 'project_domain').map(a => a.vadeTarihi)).toEqual(['2026-11-23', '2026-11-24']);
  const tekil = finansYanitiniDonustur(ShowcaseFinansYanitSemasi.parse({ ...ozet, warnings: [uyarilar[0], uyarilar[0]] }));
  expect(tekil?.domains).toHaveLength(1);
});
