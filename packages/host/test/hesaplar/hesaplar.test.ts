// M10 ek hesaplar: sahte dizinlerle (gerçek login/CLI yok). ~/.claude ve ~/.codex değişmez kanıtı dahil.
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SONUC_SOZLESMELERI, type Metod, type Olay } from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { CLAUDE_SYMLINK_LISTESI, hesapMetotlariKaydet, HesapServisi, type HesapKomutu } from '../../src/hesaplar/index.js';
import { kimlikKaydiYolu } from '../../src/hesaplar/dizin.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { calisanHesapAta } from '../../src/orkestrasyon/hesapAta.js';
import type { OfisYamlBagi } from '../../src/showcase/bag.js';
import { kurulumOnayla } from '../config/kurulum.js';

let dizin: string;
let ev: string;
let veri: string;
let yamlYolu: string;
let yukleyici: ConfigYukleyici;
let bag: OfisYamlBagi;
let girisli: Set<string>;
let cikisCalisir: boolean;
let komutlar: Array<{ bin: string; args: string[]; ek: Record<string, string> }>;
let olaylar: Olay[];
let servis: HesapServisi;

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

/** Sahte CLI: `status` giriş kümesine bakar, `logout` (cikisCalisir ise) kümeden çıkarır. */
const sahteKomut: HesapKomutu = async (bin, args, ek) => {
  komutlar.push({ bin, args: [...args], ek: { ...ek } });
  const home = Object.values(ek)[0] ?? '';
  if (args.includes('status')) return { kod: girisli.has(home) ? 0 : 1, cikti: girisli.has(home) ? 'ok' : 'Not logged in' };
  if (args.includes('logout')) {
    if (cikisCalisir) girisli.delete(home);
    return { kod: cikisCalisir ? 0 : 1, cikti: '' };
  }
  return { kod: -1, cikti: '' };
};

async function agac(kok: string): Promise<string> {
  const satirlar: string[] = [];
  async function gez(yol: string, goreli: string): Promise<void> {
    const b = await lstat(yol);
    if (b.isSymbolicLink()) satirlar.push(`L ${goreli} -> ${await readlink(yol)}`);
    else if (b.isDirectory()) {
      satirlar.push(`D ${goreli} ${(b.mode & 0o777).toString(8)}`);
      for (const ad of (await readdir(yol)).sort()) await gez(join(yol, ad), `${goreli}/${ad}`);
    } else satirlar.push(`F ${goreli} ${createHash('sha256').update(await readFile(yol)).digest('hex')} ${b.mtimeMs}`);
  }
  await gez(kok, '.');
  return satirlar.join('\n');
}

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'hesap-'));
  ev = join(dizin, 'ev');
  veri = join(dizin, 'veri');
  // Sahte ~/.claude (kimlik dosyaları dahil) ve ~/.codex
  await mkdir(join(ev, '.claude', 'agents'), { recursive: true });
  await mkdir(join(ev, '.claude', 'skills'), { recursive: true });
  await writeFile(join(ev, '.claude', 'agents', 'a.md'), 'ajan');
  await writeFile(join(ev, '.claude', 'settings.json'), '{}');
  await writeFile(join(ev, '.claude', 'CLAUDE.md'), 'kurallar');
  await writeFile(join(ev, '.claude.json'), 'KULLANICI-MCP-GIZLI');
  await writeFile(join(ev, '.claude', '.credentials.json'), 'GIZLI-TOKEN');
  await mkdir(join(ev, '.codex'), { recursive: true });
  await writeFile(join(ev, '.codex', 'auth.json'), 'GIZLI-CODEX');
  await writeFile(join(ev, '.codex', 'config.toml'), 'model = "x"\n');

  yamlYolu = join(dizin, 'ofis.yaml');
  await writeFile(yamlYolu, `# ofis
surum: 4
ofis: { ad: Test }
kurumlar:
  meanval: { ad: Meanval }
  kisisel: { ad: Kişisel }
odalar:
  - { id: beyin, ad: Beyin }
hesaplar:
  - { id: claude-ana, saglayici: claude, home: varsayilan }
  - { id: codex-ana, saglayici: codex, home: varsayilan }
calisanlar:
  - id: yazar
    oda: beyin
    rol: Yazar
    saglayici: claude
    model: sonnet
    hesap: claude-ana # elle atanır
    kalkan: kapali
`);
  const yazici = new ConfigYazici();
  yukleyici = new ConfigYukleyici(yamlYolu, { yazici, onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  bag = { dosyaYolu: yamlYolu, yazici, etkinYapilandirma: () => yukleyici.etkinYapilandirma(), onayliOzetAl: () => yukleyici.onayliOzetDegeri() };
  girisli = new Set();
  cikisCalisir = true;
  komutlar = [];
  olaylar = [];
  // Üretimde dosya izleyici yazımdan sonra yukle() çağırır; testte yenile() onu taklit eder.
  servis = new HesapServisi({
    veriDizini: veri, ev, bag, komut: sahteKomut, olayYaz: (o) => olaylar.push(o),
    ikili: (s) => (s === 'claude' ? '/opt/sahte/claude' : '/opt/sahte/codex'),
    yoklamaAraMs: 5, yoklamaEnCokMs: 60,
  });
});
afterEach(async () => {
  servis.durdur();
  await rm(dizin, { recursive: true, force: true });
});

const yamlHesaplari = (): string[] => (yukleyici.etkinYapilandirma()?.hesaplar ?? []).map((h) => h.id);
const yenile = async (): Promise<void> => {
  expect((await yukleyici.yukle()).durum).toBe('hazir');
};
const ekle = async (...a: Parameters<HesapServisi['ekle']>): Promise<Awaited<ReturnType<HesapServisi['ekle']>>> => {
  const s = await servis.ekle(...a);
  await yenile();
  return s;
};
const bekle = async (kosul: () => boolean): Promise<void> => {
  await vi.waitFor(() => expect(kosul()).toBe(true), { timeout: 2000, interval: 5 });
};

describe('hesap.ekle', () => {
  it('Claude: 0700 dizin, yalnız var olan kaynaklar symlink, .claude.json/kimlik yok; .command 0700; yaml kaydı', async () => {
    const s = await ekle({ saglayici: 'claude', etiket: 'İş hesabı' });
    expect(s).toMatchObject({ hesapId: 'claude-ek1', saglayici: 'claude', durum: 'girisBekliyor' });
    const hesapDizini = join(veri, 'hesaplar', 'claude', 'claude-ek1');
    expect((await stat(hesapDizini)).mode & 0o777).toBe(0o700);
    const adlar = (await readdir(hesapDizini)).sort();
    expect(adlar).toEqual(['CLAUDE.md', 'agents', 'settings.json', 'skills']);
    for (const ad of adlar) expect(await readlink(join(hesapDizini, ad))).toBe(join(ev, '.claude', ad));
    expect(CLAUDE_SYMLINK_LISTESI).not.toContain('.claude.json');
    const komut = await readFile(s.komutDosyasi, 'utf8');
    expect((await stat(s.komutDosyasi)).mode & 0o777).toBe(0o700);
    expect(komut).toContain(`env CLAUDE_CONFIG_DIR='${hesapDizini}' '/opt/sahte/claude' 'auth' 'login'`);
    expect(komut).not.toMatch(/GIZLI|TOKEN/);
    const kayit = yukleyici.etkinYapilandirma()?.hesaplar?.find((h) => h.id === 'claude-ek1');
    expect(kayit).toMatchObject({ saglayici: 'claude', etiket: 'İş hesabı', home: hesapDizini, veriNotu: 'bilinmiyor' });
    expect(olaylar).toContainEqual(expect.objectContaining({ type: 'hesap.durum', hesapId: 'claude-ek1', durum: 'oturumYok' }));
  });

  it('Codex: kendi config.toml (dosya kimlik deposu), CODEX_HOME .command; ikinci hesap yeni kimlik alır', async () => {
    const s = await ekle({ saglayici: 'codex', etiket: 'Codex 2' });
    const hesapDizini = join(veri, 'hesaplar', 'codex', 'codex-ek1');
    expect(await readFile(join(hesapDizini, 'config.toml'), 'utf8')).toBe('cli_auth_credentials_store = "file"\n');
    expect(await readFile(s.komutDosyasi, 'utf8')).toContain(`env CODEX_HOME='${hesapDizini}' '/opt/sahte/codex' 'login'`);
    const s2 = await ekle({ saglayici: 'codex', etiket: 'Codex 3' });
    expect(s2.hesapId).toBe('codex-ek2');
    expect(yamlHesaplari()).toEqual(['claude-ana', 'codex-ana', 'codex-ek1', 'codex-ek2']);
  });

  it('agy ikinci hesap reddedilir; ikili yoksa dizin/yaml oluşmaz', async () => {
    await expect(servis.ekle({ saglayici: 'agy' as 'claude', etiket: 'x' })).rejects.toMatchObject({ kod: 'agy_tek_hesap' });
    const yok = new HesapServisi({ veriDizini: veri, ev, bag, komut: sahteKomut, ikili: () => null });
    await expect(yok.ekle({ saglayici: 'claude', etiket: 'x' })).rejects.toMatchObject({ kod: 'ikili_yok' });
    expect(yamlHesaplari()).toEqual(['claude-ana', 'codex-ana']);
    await expect(stat(join(veri, 'hesaplar', 'claude', 'claude-ek1'))).rejects.toThrow();
  });

  it('yaml yazımı başarısız olursa dizin ve komut dosyası geri alınır', async () => {
    await writeFile(yamlYolu, `${await readFile(yamlYolu, 'utf8')}# dış düzenleme\n`);
    await expect(servis.ekle({ saglayici: 'claude', etiket: 'x' })).rejects.toBeTruthy();
    await expect(stat(join(veri, 'hesaplar', 'claude', 'claude-ek1'))).rejects.toThrow();
    await expect(stat(join(veri, 'hesaplar', 'komutlar', 'giris-claude-claude-ek1.command'))).rejects.toThrow();
  });
});

describe('giriş yoklaması', () => {
  it('giriş görülünce hesap.durum hazir yayınlanır ve yoklama durur; boş ofiste yoklama yok', async () => {
    expect(komutlar).toHaveLength(0);
    const s = await ekle({ saglayici: 'claude', etiket: 'x' });
    const hesapDizini = join(veri, 'hesaplar', 'claude', s.hesapId);
    await bekle(() => komutlar.length >= 2);
    expect(olaylar.some((o) => o.type === 'hesap.durum' && o.durum === 'hazir')).toBe(false);
    girisli.add(hesapDizini);
    await bekle(() => olaylar.some((o) => o.type === 'hesap.durum' && o.durum === 'hazir'));
    const sayi = komutlar.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(komutlar.length).toBe(sayi);
    expect(komutlar[0]).toMatchObject({ bin: '/opt/sahte/claude', args: ['auth', 'status'], ek: { CLAUDE_CONFIG_DIR: hesapDizini } });
    expect(await servis.girisYokla(s.hesapId)).toBe(true);
  });

  it('süre dolunca yoklama kendiliğinden durur', async () => {
    await ekle({ saglayici: 'codex', etiket: 'x' });
    await new Promise((r) => setTimeout(r, 150));
    const sayi = komutlar.length;
    await new Promise((r) => setTimeout(r, 40));
    expect(komutlar.length).toBe(sayi);
  });
});

describe('hesap.kaldir', () => {
  it('eski bir hesabın kimliğini kaldırmadan önce kalıcı ayırır', async () => {
    const { hesapId } = await ekle({ saglayici: 'claude', etiket: 'Eski' });
    const ayirmaYolu = kimlikKaydiYolu(veri, 'claude', hesapId);
    await rm(ayirmaYolu);
    await servis.kaldir({ hesapId, mod: 'cikisVeSil' });
    await yenile();
    expect((await stat(ayirmaYolu)).mode & 0o777).toBe(0o600);
    const yeni = await ekle({ saglayici: 'claude', etiket: 'Yeni' });
    expect(yeni.hesapId).toBe('claude-ek2');
  });

  it('kayit: yalnız kayıt kalkar, klasör ve symlink hedefleri durur, çıkış çalışmaz', async () => {
    const s = await ekle({ saglayici: 'claude', etiket: 'x' });
    const r = await servis.kaldir({ hesapId: s.hesapId, mod: 'kayit' });
    await yenile();
    expect(r).toEqual({ hesapId: 'claude-ek1', mod: 'kayit', cikisYapildi: false, klasorSilindi: false });
    expect(yamlHesaplari()).toEqual(['claude-ana', 'codex-ana']);
    expect((await stat(join(veri, 'hesaplar', 'claude', 'claude-ek1'))).isDirectory()).toBe(true);
    expect(komutlar.some((k) => k.args.includes('logout'))).toBe(false);
    await expect(stat(s.komutDosyasi)).rejects.toThrow();
  });

  it('cikisVeSil: giriş varsa resmi çıkış, sonra klasör silinir; symlink hedefleri (~/.claude) kalır', async () => {
    const s = await ekle({ saglayici: 'claude', etiket: 'x' });
    girisli.add(join(veri, 'hesaplar', 'claude', s.hesapId));
    const r = await servis.kaldir({ hesapId: s.hesapId, mod: 'cikisVeSil' });
    await yenile();
    expect(r).toEqual({ hesapId: 'claude-ek1', mod: 'cikisVeSil', cikisYapildi: true, klasorSilindi: true });
    expect(komutlar.some((k) => k.args.join(' ') === 'auth logout')).toBe(true);
    await expect(lstat(join(veri, 'hesaplar', 'claude', 'claude-ek1'))).rejects.toThrow();
    expect(yamlHesaplari()).toEqual(['claude-ana', 'codex-ana']);
    expect(await readFile(join(ev, '.claude', 'settings.json'), 'utf8')).toBe('{}');
    expect(await readFile(join(ev, '.claude', 'agents', 'a.md'), 'utf8')).toBe('ajan');
  });

  it('cikisVeSil: girişsiz hesapta çıkış çağrılmaz; çıkış başarısızsa klasör ve kayıt korunur', async () => {
    const a = await ekle({ saglayici: 'codex', etiket: 'a' });
    const ra = await servis.kaldir({ hesapId: a.hesapId, mod: 'cikisVeSil' });
    await yenile();
    expect(ra).toMatchObject({ cikisYapildi: false, klasorSilindi: true });
    expect(komutlar.some((k) => k.args.includes('logout'))).toBe(false);

    const b = await ekle({ saglayici: 'codex', etiket: 'b' });
    girisli.add(join(veri, 'hesaplar', 'codex', b.hesapId));
    cikisCalisir = false;
    await expect(servis.kaldir({ hesapId: b.hesapId, mod: 'cikisVeSil' })).rejects.toMatchObject({ kod: 'cikis_basarisiz' });
    expect(yamlHesaplari()).toContain(b.hesapId);
    expect((await stat(join(veri, 'hesaplar', 'codex', b.hesapId))).isDirectory()).toBe(true);
  });

  it('D7 servis.ts:156: durum yoklaması zaman aşımına uğrarsa çıkış atlanmaz; kayıt ve klasör korunur', async () => {
    const s = await ekle({ saglayici: 'claude', etiket: 'x' });
    const dizinYolu = join(veri, 'hesaplar', 'claude', s.hesapId);
    girisli.add(dizinYolu);
    const asil = servis;
    servis = new HesapServisi({
      veriDizini: veri, ev, bag, ikili: () => '/opt/sahte/claude',
      komut: async (bin, args, ek) => (args.includes('status') ? { kod: -1, cikti: '' } : sahteKomut(bin, args, ek)),
    });
    await expect(servis.kaldir({ hesapId: s.hesapId, mod: 'cikisVeSil' })).rejects.toMatchObject({ kod: 'cikis_basarisiz' });
    servis = asil;
    expect(yamlHesaplari()).toContain(s.hesapId);
    expect((await stat(dizinYolu)).isDirectory()).toBe(true);
    expect(komutlar.some((k) => k.args.includes('logout'))).toBe(false);
  });

  it('D7 servis.ts:59: silinen hesabın kimliği ve dizini yeni hesaba verilmez; koşudaki hesap silinmez', async () => {
    const a = await ekle({ saglayici: 'codex', etiket: 'a' });
    await servis.kaldir({ hesapId: a.hesapId, mod: 'cikisVeSil' });
    await yenile();
    const b = await ekle({ saglayici: 'codex', etiket: 'b' });
    expect(b.hesapId).not.toBe(a.hesapId);
    await expect(lstat(join(veri, 'hesaplar', 'codex', a.hesapId))).rejects.toThrow();
    const asil = servis;
    servis = new HesapServisi({
      veriDizini: veri, ev, bag, komut: sahteKomut, ikili: () => '/opt/sahte/codex', kosudaMi: (id) => id === b.hesapId,
    });
    await expect(servis.kaldir({ hesapId: b.hesapId, mod: 'kayit' })).rejects.toMatchObject({ kod: 'hesap_kullanimda' });
    servis = asil;
    expect(yamlHesaplari()).toContain(b.hesapId);
  });

  it('varsayılan hesaplar korumalı; kullanımdaki hesap elle atama geri alınmadan kaldırılamaz', async () => {
    for (const mod of ['kayit', 'cikisVeSil'] as const) {
      await expect(servis.kaldir({ hesapId: 'claude-ana', mod })).rejects.toMatchObject({ kod: 'hesap_korumali' });
      await expect(servis.kaldir({ hesapId: 'codex-ana', mod })).rejects.toMatchObject({ kod: 'hesap_korumali' });
    }
    await expect(servis.kaldir({ hesapId: 'yok', mod: 'kayit' })).rejects.toMatchObject({ kod: 'hesap_yok' });

    const s = await ekle({ saglayici: 'claude', etiket: 'x' });
    // Elle atama (§9.2): kalıcı, yoklama/limit tetiklemez.
    await calisanHesapAta(bag, { calisanId: 'yazar', hesapId: s.hesapId });
    await yenile();
    expect(yukleyici.etkinYapilandirma()?.calisanlar?.[0]?.hesap).toBe(s.hesapId);
    await expect(servis.kaldir({ hesapId: s.hesapId, mod: 'kayit' })).rejects.toMatchObject({ kod: 'hesap_kullanimda' });
    await calisanHesapAta(bag, { calisanId: 'yazar', hesapId: 'claude-ana' });
    await yenile();
    expect((await servis.kaldir({ hesapId: s.hesapId, mod: 'kayit' })).hesapId).toBe(s.hesapId);
    await yenile();
  });

  it('home yapılandırmada elle başka yere çevrilmişse kaldırma/silme reddedilir', async () => {
    const dis = join(dizin, 'baska');
    await mkdir(dis);
    await writeFile(join(dis, 'onemli.txt'), 'x');
    await writeFile(yamlYolu, (await readFile(yamlYolu, 'utf8')).replace('hesaplar:\n', `hesaplar:\n  - { id: claude-ek1, saglayici: claude, home: ${dis} }\n`));
    await kurulumOnayla(yukleyici);
    await expect(servis.kaldir({ hesapId: 'claude-ek1', mod: 'cikisVeSil' })).rejects.toMatchObject({ kod: 'hesap_korumali' });
    expect(await readFile(join(dis, 'onemli.txt'), 'utf8')).toBe('x');
  });
});

describe('kimlik dosyalarına dokunulmaz', () => {
  it('tam akış (ekle, giriş, atama, kaldır, çıkış+sil) ~/.claude, ~/.claude.json, ~/.codex içeriğini değiştirmez', async () => {
    const once = [await agac(join(ev, '.claude')), await agac(join(ev, '.codex')), await agac(join(ev, '.claude.json'))];
    const c = await ekle({ saglayici: 'claude', etiket: 'c' });
    const x = await ekle({ saglayici: 'codex', etiket: 'x' });
    girisli.add(join(veri, 'hesaplar', 'claude', c.hesapId));
    await servis.girisYokla(c.hesapId);
    await servis.kaldir({ hesapId: c.hesapId, mod: 'cikisVeSil' });
    await yenile();
    await servis.kaldir({ hesapId: x.hesapId, mod: 'kayit' });
    await yenile();
    const sonra = [await agac(join(ev, '.claude')), await agac(join(ev, '.codex')), await agac(join(ev, '.claude.json'))];
    expect(sonra).toEqual(once);
  });

  it('hesaplar modülü kaynakları kimlik/token dosyası okumaz', async () => {
    for (const ad of await readdir(join(import.meta.dirname, '../../src/hesaplar'))) {
      const kaynak = await readFile(join(import.meta.dirname, '../../src/hesaplar', ad), 'utf8');
      expect(kaynak, ad).not.toMatch(/\breadFile(Sync)?\b|createReadStream/);
    }
  });

  it('limitte otomatik hesap değişimi mantığı yok (hesap yalnız elle atanır)', async () => {
    for (const ad of await readdir(join(import.meta.dirname, '../../src/hesaplar'))) {
      const kaynak = await readFile(join(import.meta.dirname, '../../src/hesaplar', ad), 'utf8');
      expect(kaynak, ad).not.toMatch(/en boş hesap|enBosHesap|hesapDegistir|yedekHesap/i);
    }
  });
});

describe('RPC', () => {
  it('hesap.ekle ve hesap.kaldir yalnız ui rolüyle kayıtlı; sonuçlar sözleşmeye uyar; geçersiz parametre reddedilir', async () => {
    const sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'ipc', 'host.sock'), kayitModu: new KayitModu(), hostVersion: '1' });
    const spy = vi.spyOn(sunucu, 'metotKaydet');
    hesapMetotlariKaydet(sunucu, servis);
    const cagir = async (m: Metod, params: unknown): Promise<unknown> => {
      const k = spy.mock.calls.find(([ad]) => ad === m);
      const sozlesme = SONUC_SOZLESMELERI[m];
      if (!k || !sozlesme) throw new Error(`kayıtlı değil: ${m}`);
      expect(k[2]).toMatchObject({ roller: ['ui'] });
      return sozlesme.sema.parse(await k[1](params, baglam));
    };
    await expect(cagir('hesap.ekle', { saglayici: 'agy', etiket: 'x' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(cagir('hesap.ekle', { saglayici: 'claude', etiket: 'x', home: '/etc' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    const e = await cagir('hesap.ekle', { saglayici: 'claude', etiket: 'x' }) as { hesapId: string };
    await yenile();
    await expect(cagir('hesap.kaldir', { hesapId: e.hesapId, mod: 'sil' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    expect(await cagir('hesap.kaldir', { hesapId: e.hesapId, mod: 'kayit' })).toMatchObject({ klasorSilindi: false });
  });
});

