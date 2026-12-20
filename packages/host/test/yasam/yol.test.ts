// A4 — Proje klasörleri: ofis.projeKoku, klonKoku yedeği, pano klasorDurumu/gizlilik, proje.yolAyarla.
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OfisYamlSemasi, ProjePanoSonucuSemasi, ProjeYolAyarlaSonucuSemasi, SONUC_SOZLESMELERI, type Metod,
} from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { calistirKur, projeCozucu } from '../../src/baslat/projeler.js';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { dbAc, type Db } from '../../src/db.js';
import { EnvanterDeposu } from '../../src/github/depo.js';
import { cekirdekMetotlariKaydet } from '../../src/ipc/metotlar.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { YasamServisi, type YasamSecenekleri } from '../../src/yasam/servis.js';
import { klonKokuDizini, projeKokuDizini } from '../../src/yasam/yol.js';
import { kurulumOnayla } from '../config/kurulum.js';

let dizin: string;
let ev: string;
let veriDizini: string;
let projeKoku: string;
let db: Db;
let olaylar: OlayYazici;
let servis: YasamServisi;
let sec: YasamSecenekleri;

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

function yamlSablonu(kok: string, mevcutKlasor: string, dosyaYolu: string): string {
  return `# Üst yorum
surum: 4
ofis:
  ad: Test Ofis
  projeKoku: ${kok}
kurumlar:
  meanval: {ad: Meanval, takmaAd: Kurum A}
  kisisel: {ad: Kişisel}
projeler:
  alfa:
    kurum: meanval
    ad: Alfa Gizli
    takmaAd: Proje A
    yol: ${mevcutKlasor} # yol yorumu
    durum: aktif
  beta:
    kurum: meanval
    ad: Beta Dosya
    yol: ${dosyaYolu}
    durum: aktif
  gama:
    kurum: meanval
    ad: Gama Uzak
    repoId: org/gama
    durum: beklemede
`;
}

function ipcKur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'ipc', 'host.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  cekirdekMetotlariKaydet({ sunucu, yayinci: olaylar, hostVersion: '1', yasamServisi: servis });
  return async (method: Metod, params: unknown) => {
    const isleyici = kayit.mock.calls.find(([ad]) => ad === method)?.[1];
    const sozlesme = SONUC_SOZLESMELERI[method];
    if (!isleyici || !sozlesme) throw new Error(`RPC kayıtlı değil: ${method}`);
    const baslangic = mod.anlik();
    const result = sozlesme.sema.parse(await isleyici(params, baglam));
    return cikisaHazirla({
      tur: 'yanit',
      yanit: { id: 'yanit', ok: true, result },
      baslangic,
      adIcermez: sozlesme.adIcermez,
      sunum: sozlesme.sunum,
    }, mod);
  };
}

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'yasam-yol-'));
  ev = join(dizin, 'ev');
  veriDizini = join(ev, 'Library', 'Application Support', 'MeanvalOfis');
  projeKoku = join(ev, 'Documents', 'Projelerim');
  await mkdir(veriDizini, { recursive: true });
  await mkdir(projeKoku, { recursive: true });
  const alfaKlasoru = join(projeKoku, 'alfa');
  await mkdir(alfaKlasoru, { recursive: true });
  const betaDosya = join(projeKoku, 'beta-dosya.txt');
  await writeFile(betaDosya, 'dosya');

  db = dbAc(':memory:');
  migrationUygula(db);
  olaylar = new OlayYazici(db);
  const dosyaYolu = join(dizin, 'ofis.yaml');
  await writeFile(dosyaYolu, yamlSablonu(projeKoku, alfaKlasoru, betaDosya));
  const yazici = new ConfigYazici();
  const yukleyici = new ConfigYukleyici(dosyaYolu, { yazici, onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  sec = {
    db, olaylar, yazici, yukleyici, dosyaYolu, veriDizini, ev,
    gitOku: async () => null,
  };
  servis = new YasamServisi(sec);
});

afterEach(async () => {
  await servis?.kapat();
  olaylar.kapat();
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('projeKoku ve klonKoku yedeği', () => {
  it('ofis.projeKoku yoksa ~/Documents/Projelerim varsayar; klonKoku yoksa projeKoku yedeğidir', () => {
    const temel = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'Ofis' },
      kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    });
    expect(projeKokuDizini(temel, ev)).toBe(join(ev, 'Documents', 'Projelerim'));
    expect(klonKokuDizini(temel, ev)).toBe(join(ev, 'Documents', 'Projelerim'));

    const ozel = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'Ofis', projeKoku: '~/Kodlar' },
      kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    });
    expect(projeKokuDizini(ozel, ev)).toBe(join(ev, 'Kodlar'));
    expect(klonKokuDizini(ozel, ev)).toBe(join(ev, 'Kodlar'));

    const klonlu = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'Ofis', projeKoku: '~/Kodlar' },
      kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
      github: { hesap: 'kullanici', klonKoku: '~/Klonlar' },
    });
    expect(klonKokuDizini(klonlu, ev)).toBe(join(ev, 'Klonlar'));
  });

  it('github.klonKoku yokken calistirKur klonla-çalıştır için ofis.projeKoku kullanır', async () => {
    const calistir = calistirKur({
      db, veriDizini,
      ag: new FetchSarmal({ fetchFn: vi.fn<typeof fetch>() }),
      etkin: () => sec.yukleyici.etkinYapilandirma(),
      yazici: olaylar,
      dikis: {},
      ofisYamlYolu: sec.dosyaYolu,
    });
    try {
      // Klon hedefi zaten varsa çakışma/hata değil ofis.projeKoku altında çözümlendiğini doğrula.
      const hedef = join(projeKoku, 'gama');
      await mkdir(hedef, { recursive: true });
      await writeFile(join(hedef, 'dosya.txt'), 'dolu');
      const sonuc = await calistir.klonlaCalistir({ repo: 'org/gama', projeId: 'gama' });
      expect(sonuc.durum).toBe('cakisma');
      expect(sonuc.yerelYol).toBe(hedef);
    } finally {
      calistir.kapat();
    }
  });

  it('projeCozucu YAML yol yoksa envanter localPath yedeğini çözer', async () => {
    const klon = join(projeKoku, 'gama-klon');
    await mkdir(klon, { recursive: true });
    new EnvanterDeposu(db).tohumIceAktar([
      { fullName: 'org/gama', roles: ['owner'], suggestedState: 'aktif', localPath: klon },
    ]);
    const coz = projeCozucu(() => sec.yukleyici.etkinYapilandirma(), sec.dosyaYolu,
      (repoId) => new EnvanterDeposu(db).repoBul(repoId)?.localPath ?? null);
    expect(coz('gama')?.kok).toBe(klon);
  });
});

describe('proje.pano klasör alanları ve kayıt modu', () => {
  it('var, dizin_degil, yok durumlarını ve envanter localPath yolunu raporlar', async () => {
    const pano1 = await servis.pano(false);
    expect(pano1.projeler.find(p => p.id === 'alfa')).toMatchObject({
      yol: realpathSync(join(projeKoku, 'alfa')),
      klasorDurumu: 'var',
    });
    expect(pano1.projeler.find(p => p.id === 'beta')).toMatchObject({
      klasorDurumu: 'dizin_degil',
    });
    expect(pano1.projeler.find(p => p.id === 'gama')).toMatchObject({
      yol: null,
      klasorDurumu: 'yok',
    });

    const gamaKlon = join(projeKoku, 'gama-yerel');
    await mkdir(gamaKlon, { recursive: true });
    new EnvanterDeposu(db).tohumIceAktar([
      { fullName: 'org/gama', roles: ['owner'], suggestedState: 'beklemede', localPath: gamaKlon },
    ]);
    const pano2 = await servis.pano(false);
    expect(pano2.projeler.find(p => p.id === 'gama')).toMatchObject({
      yol: realpathSync(gamaKlon),
      klasorDurumu: 'var',
      yerel: true,
    });
  });

  it('kayıt modunda pano yol alanını gizler (null)', async () => {
    const cagir = ipcKur(new KayitModu({
      baslangicAcik: true,
      takmaAdlar: () => ({ 'Alfa Gizli': 'Proje A', Meanval: 'Kurum A', alfa: 'Proje A', beta: 'Proje B', gama: 'Proje C' }),
    }));
    const yanit = await cagir('proje.pano', {});
    expect(yanit.ok).toBe(true);
    if (!yanit.ok) throw new Error('Pano dönmedi');
    const v = ProjePanoSonucuSemasi.parse(yanit.result);
    expect(v.projeler.every(p => p.yol === null)).toBe(true);
    expect(JSON.stringify(v)).not.toContain(projeKoku);
  });
});

describe('proje.yolAyarla RPC ve doğrulama', () => {
  it('var olan dizini ve ~/ yolunu YAML yorumlarını koruyarak kaydeder', async () => {
    const hedef = join(projeKoku, 'gama-klasor');
    await mkdir(hedef, { recursive: true });
    const cagir = ipcKur();
    const yanit = await cagir('proje.yolAyarla', { projeId: 'gama', yol: '~/Documents/Projelerim/gama-klasor' });
    expect(yanit.ok).toBe(true);
    if (!yanit.ok) throw new Error('yolAyarla başarısız');
    expect(ProjeYolAyarlaSonucuSemasi.parse(yanit.result)).toEqual({
      projeId: 'gama',
      yol: realpathSync(hedef),
      klasorDurumu: 'var',
      olusturuldu: false,
    });
    const dosya = await readFile(sec.dosyaYolu, 'utf8');
    expect(dosya).toContain('# Üst yorum');
    expect(dosya).toContain('# yol yorumu');
    expect(sec.yukleyici.etkinYapilandirma()?.projeler?.['gama']?.yol).toBe(realpathSync(hedef));
  });

  it('olustur:true yalnız projeKoku altında yeni klasör açar; boş olmayanı ezmez; dışarıyı reddeder', async () => {
    const yeni = join(projeKoku, 'yeni-gama');
    const s = await servis.yolAyarla({ projeId: 'gama', yol: yeni, olustur: true });
    expect(s).toEqual({
      projeId: 'gama',
      yol: realpathSync(yeni),
      klasorDurumu: 'var',
      olusturuldu: true,
    });
    expect(existsSync(yeni)).toBe(true);

    const bos = join(projeKoku, 'bos-klasor');
    await mkdir(bos, { recursive: true });
    const sBos = await servis.yolAyarla({ projeId: 'gama', yol: bos, olustur: true });
    expect(sBos.olusturuldu).toBe(false);

    const dolu = join(projeKoku, 'dolu-klasor');
    await mkdir(dolu, { recursive: true });
    await writeFile(join(dolu, 'README.md'), 'içerik');
    await expect(servis.yolAyarla({ projeId: 'gama', yol: dolu, olustur: true }))
      .rejects.toMatchObject({ kod: 'yol_bos_degil' });

    const disari = join(ev, 'Disari', 'yeni');
    await expect(servis.yolAyarla({ projeId: 'gama', yol: disari, olustur: true }))
      .rejects.toMatchObject({ kod: 'yol_kok_disi' });
    expect(existsSync(disari)).toBe(false);

    await expect(servis.yolAyarla({ projeId: 'gama', yol: projeKoku, olustur: true }))
      .rejects.toMatchObject({ kod: 'yol_kok_disi' });
  });

  it('göreli yol, $HOME, uygulama veri dizini, sembolik bağ kaçışı, dosya, olmayan klasör ve çakışmayı reddeder', async () => {
    await expect(servis.yolAyarla({ projeId: 'gama', yol: './goreli' }))
      .rejects.toMatchObject({ kod: 'gecersiz_yol' });
    await expect(servis.yolAyarla({ projeId: 'gama', yol: ev }))
      .rejects.toMatchObject({ kod: 'gecersiz_yol' });
    await expect(servis.yolAyarla({ projeId: 'gama', yol: veriDizini }))
      .rejects.toMatchObject({ kod: 'gecersiz_yol' });
    const veriAlt = join(veriDizini, 'alt');
    await mkdir(veriAlt, { recursive: true });
    await expect(servis.yolAyarla({ projeId: 'gama', yol: veriAlt }))
      .rejects.toMatchObject({ kod: 'gecersiz_yol' });

    const evBagi = join(projeKoku, 'ev-bagi');
    await symlink(ev, evBagi);
    await expect(servis.yolAyarla({ projeId: 'gama', yol: evBagi }))
      .rejects.toMatchObject({ kod: 'gecersiz_yol' });

    const dosya = join(projeKoku, 'tekil-dosya.txt');
    await writeFile(dosya, 'tekil');
    await expect(servis.yolAyarla({ projeId: 'gama', yol: dosya }))
      .rejects.toMatchObject({ kod: 'yol_dizin_degil' });
    await expect(servis.yolAyarla({ projeId: 'gama', yol: join(projeKoku, 'olmayan') }))
      .rejects.toMatchObject({ kod: 'proje_klasoru_yok' });
    await expect(servis.yolAyarla({ projeId: 'gama', yol: join(projeKoku, 'alfa') }))
      .rejects.toMatchObject({ kod: 'yol_cakismasi' });
  });

  it('diskte onaylanmamış dış düzenleme varsa olustur:true açtığı boş dizini geri alır', async () => {
    await writeFile(sec.dosyaYolu, `${await readFile(sec.dosyaYolu, 'utf8')}\n# onaylanmamış\n`);
    const geri = join(projeKoku, 'geri-alinacak');
    await expect(servis.yolAyarla({ projeId: 'gama', yol: geri, olustur: true }))
      .rejects.toMatchObject({ kod: 'proje_yaml_yazilamadi' });
    expect(existsSync(geri)).toBe(false);
  });

  it('kayıt modunda proje.yolAyarla yanıtı yolu gizler ve proje kimliğini takma ada çevirir', async () => {
    const hedef = join(projeKoku, 'gama-gizli');
    await mkdir(hedef, { recursive: true });
    const cagir = ipcKur(new KayitModu({
      baslangicAcik: true,
      takmaAdlar: () => ({ gama: 'Proje C', Meanval: 'Kurum A' }),
    }));
    const yanit = await cagir('proje.yolAyarla', { projeId: 'gama', yol: hedef });
    expect(yanit.ok).toBe(true);
    if (!yanit.ok) throw new Error('yolAyarla başarısız');
    expect(ProjeYolAyarlaSonucuSemasi.parse(yanit.result)).toEqual({
      projeId: 'Proje C',
      yol: null,
      klasorDurumu: 'var',
      olusturuldu: false,
    });
    expect(JSON.stringify(yanit)).not.toContain('gama-gizli');
  });
});
