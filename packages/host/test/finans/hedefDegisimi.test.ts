// Bulgu 9: CRM hedefi kaldırılınca/değişince süren finans isteğinin sonucu anlığa yazılmaz;
// kaldırılan hedefin anlığı `eski` olur (vade kuyruğu yalnız `guncel` anlığı kullanır).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { agKur, dinamikAg, showcaseKur } from '../../src/baslat/showcase.js';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { SHOWCASE_OKUMA_ANAHTARI, ShowcaseBellekAnahtarlari } from '../../src/showcase/anahtar.js';
import { ornekOzet } from './s7Yardimci.js';

const URL = 'https://showcase.example';
const simdi = Date.parse('2026-11-22T06:00:00Z');
let db: ReturnType<typeof dbAc>;
let yazici: OlayYazici;

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  yazici = new OlayYazici(db);
});
afterEach(() => {
  yazici.kapat();
  db.kapat();
});

const ayarIlk = (): OfisYaml => OfisYamlSemasi.parse({
  surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
  projeler: { 'crm-vitrin': { kurum: 'meanval' } },
  crm: { kaynak: 'crm-vitrin', sir: 'ofis.showcase.service', url: URL },
});

function kur(fetchFn: typeof fetch, ayar: { deger: OfisYaml }) {
  const dikis = {
    fetchFn, cozumleFn: async () => ['93.184.216.34'], saat: () => simdi,
    showcaseAnahtarlari: new ShowcaseBellekAnahtarlari({ [SHOWCASE_OKUMA_ANAHTARI]: 'sentetik' }),
  };
  const ag = dinamikAg(() => agKur(ayar.deger, dikis));
  const { finans } = showcaseKur({ db, ag: ag.ag, etkin: () => ayar.deger, yazici, gelistirme: false, dikis });
  return { finans, ag };
}

function bekleyenYanit() {
  let coz: (y: Response) => void = () => undefined;
  const yanit = new Promise<Response>((c) => { coz = c; });
  return { yanit, coz };
}

const yeniOzet = () => {
  const o = ornekOzet();
  return { ...o, payments: o.payments.map(p => ({ ...p, source_id: 'eski-kaynaktan' })) };
};

it('CRM kaldırılınca süren isteğin başarılı yanıtı yazılmaz; anlık eski olur', async () => {
  const ayar = { deger: ayarIlk() };
  const ikinci = bekleyenYanit();
  const fetchFn = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(ornekOzet()))
    .mockReturnValueOnce(ikinci.yanit);
  const { finans, ag } = kur(fetchFn, ayar);
  try {
    expect((await finans.yenile({ elle: true })).durum).toBe('guncel');
    const suren = finans.yenile({ elle: true });
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    const yeni = { ...ayar.deger };
    delete yeni.crm;
    ayar.deger = yeni;
    ag.yenile();
    expect(finans.gorunumAl().durum).toBe('eski');
    ikinci.coz(Response.json(yeniOzet()));
    await suren;
    const gorunum = finans.gorunumAl();
    expect(gorunum.durum).toBe('eski');
    expect(gorunum.taksitler.map(t => t.id)).toEqual(['pay-1']);
  } finally {
    ikinci.coz(Response.json(yeniOzet()));
    await finans.kapat();
  }
});

it('hedef adresi değişince eski hedefin süren yanıtı yazılmaz; yeni istek onu paylaşmaz', async () => {
  const ayar = { deger: ayarIlk() };
  const ilk = bekleyenYanit();
  const fetchFn = vi.fn<typeof fetch>()
    .mockReturnValueOnce(ilk.yanit)
    .mockImplementation(async () => Response.json(ornekOzet()));
  const { finans, ag } = kur(fetchFn, ayar);
  try {
    const suren = finans.yenile({ elle: true });
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    const crm = ayar.deger.crm;
    if (crm === undefined) throw new Error('crm yok');
    ayar.deger = { ...ayar.deger, crm: { ...crm, url: 'https://showcase2.example' } };
    ag.yenile();
    const yeniIs = finans.yenile({ elle: true });
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    const yeni = await yeniIs;
    expect(String(fetchFn.mock.calls[1]?.[0])).toContain('showcase2.example');
    expect(yeni.taksitler.map(t => t.id)).toEqual(['pay-1']);
    ilk.coz(Response.json(yeniOzet()));
    await suren;
    expect(finans.gorunumAl().taksitler.map(t => t.id)).toEqual(['pay-1']);
  } finally {
    ilk.coz(Response.json(yeniOzet()));
    await finans.kapat();
  }
});

it('hedefle ilgisiz yapılandırma yenilemesi süren isteği geçersiz kılmaz', async () => {
  const ayar = { deger: ayarIlk() };
  const ilk = bekleyenYanit();
  const fetchFn = vi.fn<typeof fetch>().mockReturnValueOnce(ilk.yanit);
  const { finans, ag } = kur(fetchFn, ayar);
  try {
    const suren = finans.yenile({ elle: true });
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    ayar.deger = { ...ayar.deger, finans: { yenilemeDk: 5 } };
    ag.yenile();
    ilk.coz(Response.json(ornekOzet()));
    expect((await suren).durum).toBe('guncel');
  } finally {
    await finans.kapat();
  }
});
