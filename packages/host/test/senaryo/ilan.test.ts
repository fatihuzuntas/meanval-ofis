// İş ilanı senaryosu: kişisel kompozisyon (kisiselMk) üzerinden Başlat → TALIMAT.md → sonuc.jsonl → liste → bitiş.
// Sahte terminal, geçici dizin, test kasası; ağ ve PTY yok.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  IlanDurumSonucuSemasi, IlanListeSonucuSemasi, IlanSurenSemasi, OfisYamlSemasi, type Metod, type Olay,
} from '@ofis/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { kisiselMkKaydet } from '../../src/baslat/kisiselMk.js';
import { MacKanali } from '../../src/bildirim/macKanali.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc } from '../../src/db.js';
import { GOOGLE_AG_HEDEFLERI } from '../../src/google/oauth.js';
import { BellekGoogleSirDeposu } from '../../src/google/sirDeposu.js';
import { IpcSunucusu, type IstekBaglami } from '../../src/ipc/sunucu.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { kasaAc } from '../../src/kisisel/kasa.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { ILAN_HESAPLARI, ilanSatiri, sahteIlanTerminali } from '../kisisel/ilan/sahteTerminal.js';
import { ISTEMCI_SIRRI, SahteEventKit } from '../kisisel/takvim/kurulum.js';

const TEMIZLIK: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const t of TEMIZLIK.splice(0).reverse()) await t(); });

function kur(ilanAcik = true) {
  const veri = mkdtempSync(join(tmpdir(), 'ofis-ilan-sn-'));
  const db = dbAc(join(veri, 'ofis.db'));
  migrationUygula(db);
  const gercekYazici = new OlayYazici(db);
  const kasa = kasaAc({ yollar: { veri }, anahtarSaglayici: new BellekAnahtarSaglayici() });
  TEMIZLIK.push(() => rmSync(veri, { force: true, recursive: true }), () => db.kapat(), () => gercekYazici.kapat(), () => kasa.kapat());
  const o = { an: Date.parse('2026-11-28T09:00:00Z') };
  const saat = () => o.an;
  const kayitModu = new KayitModu({ takmaAdlar: () => ({}) });
  const sunucu = new IpcSunucusu({ soketYolu: join(veri, 'h.sock'), token: 'e'.repeat(64), hostVersion: '1', kayitModu });
  const metotlar = vi.spyOn(sunucu, 'metotKaydet');
  const ayar = OfisYamlSemasi.parse({ surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    hesaplar: ILAN_HESAPLARI,
    kisisel: { ilan: ilanAcik ? { etkin: true, arama: { anahtarKelimeler: ['TypeScript'] }, olcutler: ['TypeScript', 'React'] } : { etkin: false } } });
  const olaylar: Olay[] = [];
  const loglar: string[] = [];
  const katman = kisiselMkKaydet({
    sunucu, kasa: { al: () => kasa }, etkin: () => ayar, yollar: { gelistirme: true }, gorevOlustur: () => undefined,
    macKanali: new MacKanali({ kayitModuAcik: () => kayitModu.acik, saat }), saat, eventKit: new SahteEventKit().calistir,
    googleSirlar: new BellekGoogleSirDeposu(ISTEMCI_SIRRI), log: (s) => loglar.push(s),
    ag: new FetchSarmal({ hedefler: GOOGLE_AG_HEDEFLERI, fetchFn: async () => { throw new Error('ağ yok'); } }),
    yazici: { yaz: (x) => { gercekYazici.yaz(x); olaylar.push(x); } },
  });
  TEMIZLIK.push(() => katman.kapat());
  const kok = join(veri, 'kisisel');
  mkdirSync(kok, { mode: 0o700 });
  const sahte = sahteIlanTerminali(kok);
  katman.ilanBagla(sahte.terminal);
  const baglam: IstekBaglami = { rol: 'ui', runId: null, baglantiNo: 1, cerceveGonder: () => true,
    kapaninca: () => undefined, yanittanSonra: () => undefined, olayGonder: () => 'gonderildi' };
  async function cagir(metod: Metod, p: unknown = {}): Promise<unknown> {
    const kayit = metotlar.mock.calls.find(([ad]) => ad === metod);
    if (kayit === undefined) throw new Error(`RPC kayıtlı değil (${metod})`);
    return kayit[1](p, baglam);
  }
  return { o, kok, katman, sahte, cagir, olaylar, loglar, kasa };
}

it('Başlat → TALIMAT.md → sonuc.jsonl → puanlı tekil liste → terminal bitince tarama biter, vade ötelenir', async () => {
  const t = kur();
  expect(IlanDurumSonucuSemasi.parse(await t.cagir('ilan.durum'))).toMatchObject({ vadesiGeldi: true, suren: null });
  const suren = IlanSurenSemasi.parse(await t.cagir('ilan.baslat'));
  const dizin = join(t.kok, 'is-arama');
  expect(readFileSync(join(dizin, 'tarama', suren.taramaId, 'TALIMAT.md'), 'utf8')).toMatch(/CAPTCHA/);

  writeFileSync(join(dizin, 'tarama', suren.taramaId, 'sonuc.jsonl'),
    ilanSatiri({ tur: 'ilan', url: 'https://www.kariyer.net/is-ilani/42', baslik: 'TypeScript geliştirici', aciklama: 'React ekibi' })
    + ilanSatiri({ tur: 'ilan', url: 'https://kariyer.net/is-ilani/42', baslik: 'Aynı ilan', aciklama: 'x' }));
  await t.katman.tik(t.o.an);
  const { ilanlar } = IlanListeSonucuSemasi.parse(await t.cagir('ilan.liste', {}));
  expect(ilanlar).toHaveLength(1);
  expect(ilanlar[0]).toMatchObject({ kaynak: 'kariyer_net', puan: 100, durum: 'uygun' });

  t.sahte.durumlar.set(suren.termId, 'bitti');
  t.o.an += 60_000;
  await t.katman.tik(t.o.an);
  const son = IlanDurumSonucuSemasi.parse(await t.cagir('ilan.durum'));
  expect(son).toMatchObject({ suren: null, vadesiGeldi: false, sayilar: { uygun: 1 } });
  expect(t.kasa.ilan().db.get<{ durum: string }>('SELECT durum FROM ilan_tarama')?.durum).toBe('bitti');
  expect(t.olaylar.filter(x => x.type === 'ilan.guncellendi').length).toBeGreaterThan(0);
  expect(JSON.stringify(t.olaylar)).not.toContain('TypeScript geliştirici');
  expect(t.loglar).not.toContain('ilan olayı yazılamadı');
});

it('ilan kapalıyken durum etkin değil, başlatma ilan_kapali; terminal açılmaz', async () => {
  const t = kur(false);
  expect(await t.cagir('ilan.durum')).toMatchObject({ etkin: false, vadesiGeldi: false });
  await expect(t.cagir('ilan.baslat')).rejects.toMatchObject({ kod: 'ilan_kapali' });
  await t.katman.tik(t.o.an);
  expect(t.sahte.baslatilan).toHaveLength(0);
});
