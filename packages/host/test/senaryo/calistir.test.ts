// Senaryolar (docs/senaryolar.md): SIR-04, SIR-08, SIR-12, SIR-15. Ağ yok: sahte `pnpm`/`git`
// ikilileri geçici PATH'te, Telegram komut işleyicisi + uzaktan komut + gerçek ÇALIŞTIR servisi.
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projeCozucu } from '../../src/baslat/projeler.js';
import { uzaktanKomutlarKur } from '../../src/baslat/uzaktanKomut.js';
import { CalistirServisi } from '../../src/calistir/servis.js';
import { ConfigYazici, icerikOzetiHesapla } from '../../src/config/yazici.js';
import { repoKimligiCoz } from '../../src/calistir/klon.js';
import type { Db } from '../../src/db.js';
import { canonicalGithubRemote } from '../../src/github/eslestir.js';
import { EnvanterDeposu } from '../../src/github/depo.js';
import { KurumEsleme, type EslemeAdayi } from '../../src/kurum/esleme.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { TelegramKomutIsleyici } from '../../src/telegram/komut.js';
import { YasamServisi } from '../../src/yasam/servis.js';
import { dbKur } from '../calistir/yardimci.js';
import { testKur } from '../intake/m1aYardimci.js';

let kok: string;
let db: Db;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'snr-calistir-'));
  db = dbKur();
});
afterEach(async () => {
  for (const f of temizlik.splice(0).reverse()) await f();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

/** Sahte ikililer: `pnpm` uzun yaşayan süreç, `git` çağrıldığında iz bırakır (hiçbiri ağa çıkmaz). */
async function sahteBin(): Promise<{ bin: string; iz: string }> {
  const bin = join(kok, 'bin');
  const iz = join(kok, 'iz.log');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'pnpm'), '#!/bin/sh\nexec sleep 30\n');
  await writeFile(join(bin, 'git'), `#!/bin/sh\necho "git $*" >> "${iz}"\n`);
  await chmod(join(bin, 'pnpm'), 0o755);
  await chmod(join(bin, 'git'), 0o755);
  return { bin, iz };
}

async function projeKur(ad: string, scripts: Record<string, string>): Promise<string> {
  const dizin = join(kok, ad);
  await mkdir(join(dizin, 'scripts'), { recursive: true });
  await writeFile(join(dizin, 'package.json'), JSON.stringify({ name: ad, scripts }));
  await writeFile(join(dizin, 'scripts', 'yayinla.sh'), '#!/bin/sh\necho yayin >> ../iz.log\n');
  await chmod(join(dizin, 'scripts', 'yayinla.sh'), 0o755);
  return dizin;
}

function yamlKur(selvi: string, ark: string, yayinla: string): OfisYaml {
  return OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Ofis' },
    kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' }, ark: { ad: 'ARK' }, selvi: { ad: 'Selvi' } },
    projeler: {
      // uzaktanGuvenli: Kullanıcının telefondan başlatmaya açık işaretlediği profil; beyaz liste yine uygulanır.
      'selvi-web': { kurum: 'selvi', yol: selvi, port: 4100, calistir: [{ id: 'dev', ad: 'Dev', komut: 'pnpm dev', uzaktanGuvenli: true }] },
      'ark-web': { kurum: 'ark', yol: ark, port: 4110, calistir: [{ id: 'yayinla', ad: 'Yayınla', komut: yayinla, uzaktanGuvenli: true }] },
    },
    telegram: { etkin: true, gelenKomutlar: true, uzaktanCalistir: { 'selvi-web': 'dev', 'ark-web': 'yayinla' } },
  });
}

function servisKur(etkin: () => OfisYaml | null, bin: string, ek: Partial<ConstructorParameters<typeof CalistirServisi>[0]> = {}) {
  const servis = new CalistirServisi({
    db, veriDizini: join(kok, 'veri'), yokla: async () => false, projeCoz: projeCozucu(etkin),
    kabuk: { yol: '/bin/sh', argumanlar: ['-c'] }, ortam: { PATH: `${bin}:/usr/bin:/bin`, HOME: kok },
    araliklar: { hazirlik: 60_000, saglik: 60_000, durdurBekle: 2_000 }, ...ek,
  });
  temizlik.push(async () => {
    for (const r of db.all<{ id: string }>("SELECT id FROM proc WHERE status NOT IN ('durdu','coktu')")) {
      await servis.durdur(r.id).catch(() => undefined);
    }
    servis.kapat();
  });
  return servis;
}

const CHAT = 10;
const KULLANICI = 20;

describe('SIR-08 telefondan /çalıştır ve eşzamanlı başlatma', () => {
  /** `araya`: uzaktan denetim ile kuyruktaki başlatma arasına giren değişiklik (bulgu 2 yarışı). */
  async function kurulum(yayinla: string, arkBetikleri: Record<string, string> = {}, araya?: (k: { degistir: (f: (v: OfisYaml) => OfisYaml) => void; selvi: string }) => Promise<void>) {
    const { bin, iz } = await sahteBin();
    const selvi = await projeKur('selvi', { dev: 'vite' });
    let veri = yamlKur(selvi, await projeKur('ark', arkBetikleri), yayinla);
    const servis = servisKur(() => veri, bin);
    const olaylar: Record<string, unknown>[] = [];
    const uzak = uzaktanKomutlarKur(() => veri, { yaz: (o) => { olaylar.push(o as Record<string, unknown>); return 1; } }, () => undefined);
    const degistir = (f: (v: OfisYaml) => OfisYaml): void => { veri = OfisYamlSemasi.parse(f(veri)); };
    uzak.bagla({ simdi: { durum: () => { throw new Error('kullanılmaz'); } }, calistir: {
      uzaktanHazirlik: (p, f) => servis.uzaktanHazirlik(p, f),
      // Uzaktan denetim bitti, istek başlatma kuyruğuna girerken yapılandırma/dosya değişir.
      baslat: async (...a: Parameters<CalistirServisi['baslat']>) => {
        await araya?.({ degistir, selvi });
        return servis.baslat(...a);
      },
    } });
    const yanitlar: string[] = [];
    let simdi = Date.parse('2026-11-23T10:00:00Z');
    const isleyici = new TelegramKomutIsleyici({
      izinliChatId: CHAT, izinliFromId: KULLANICI, durumMetni: () => uzak.kaynak.durumMetni(),
      calistir: (id) => uzak.kaynak.calistir(id), yanitla: async (_c, m) => { yanitlar.push(m); }, simdiFn: () => simdi,
      hizSiniri: { adet: 100, pencereMs: 60_000 },
    });
    let n = 0;
    const gonder = (metin: string, o: { from?: number; yasSn?: number } = {}) => isleyici.isle({
      message_id: ++n, chat: { id: CHAT, type: 'private' }, from: { id: o.from ?? KULLANICI, is_bot: false, first_name: 'F' },
      date: Math.floor(simdi / 1000) - (o.yasSn ?? 0), text: metin,
    }, n, false);
    simdi += 1000;
    return { servis, olaylar, yanitlar, gonder, iz, aktif: () => db.all<{ id: string; project_id: string }>(
      "SELECT id, project_id FROM proc WHERE status NOT IN ('durdu','coktu')") };
  }

  it('dev başlar; dış eylemli profil (git -C . push && ./scripts/yayinla.sh) başlamaz, kart dis_eylem', async () => {
    const k = await kurulum('git -C . push && ./scripts/yayinla.sh');
    expect(await k.gonder('/çalıştır selvi-web')).toMatchObject({ yurutuldu: true, calistir: 'baslatildi' });
    expect(await k.gonder('/çalıştır ark-web')).toMatchObject({ yurutuldu: false, calistir: 'masaustu_karti' });
    expect(k.yanitlar).toEqual(['Başlatıldı.', 'Masaüstü onayı gerekiyor; kart masaüstünde açıldı.']);
    expect(k.olaylar).toContainEqual(expect.objectContaining({ type: 'telegram.komut', projeId: 'ark-web', neden: 'dis_eylem', durum: 'masaustu_karti' }));
    expect(k.aktif().map((r) => r.project_id)).toEqual(['selvi-web']);
    await new Promise((c) => setTimeout(c, 100));
    await expect(readFile(k.iz, 'utf8')).rejects.toThrow();
  });

  it.each([
    ['pnpm prisma db push', {}],
    ['supabase db push', {}],
    ['make ship', {}],
    ['./scripts/yayinla.sh', {}],
    ['pnpm run dev', { dev: 'prisma db push && next dev' }],
    ['pnpm dev', { predev: 'git -C . push', dev: 'vite' }],
    ['pnpm deploy', { deploy: 'vite' }],
    ['npx vercel --prod', {}],
    ['NODE_OPTIONS=--require=./x.js pnpm dev', { dev: 'vite' }],
  ])('canlıya yazabilen profil telefondan başlamaz: %s', async (komut, betikler: Record<string, string>) => {
    const k = await kurulum(komut, betikler);
    expect(await k.gonder('/çalıştır ark-web')).toMatchObject({ calistir: 'masaustu_karti' });
    expect(k.olaylar).toContainEqual(expect.objectContaining({ neden: 'dis_eylem' }));
    expect(k.aktif()).toEqual([]);
  });

  it('yabancı göndericiye yanıt yok; 121 sn eski komut "süresi doldu" alır', async () => {
    const k = await kurulum('pnpm dev', { dev: 'vite' });
    expect(await k.gonder('/durum', { from: 99 })).toMatchObject({ yurutuldu: false, neden: 'yetkisiz' });
    expect(await k.gonder('/çalıştır selvi-web', { yasSn: 121 })).toMatchObject({ neden: 'eski' });
    expect(k.yanitlar).toEqual(['Komutun süresi doldu; yürütülmedi.']);
    expect(k.aktif()).toEqual([]);
  });

  it('aynı profil masaüstü ve telefondan aynı anda: tek aktif proc, ikincisi zaten_calisiyor', async () => {
    const k = await kurulum('pnpm dev', { dev: 'vite' });
    const [masaustu, telefon] = await Promise.allSettled([
      k.servis.baslat('selvi-web', 'dev'), k.gonder('/çalıştır selvi-web'),
    ]);
    expect(k.aktif()).toHaveLength(1);
    const telefonSonucu = telefon.status === 'fulfilled' ? telefon.value.calistir : 'hata';
    expect([masaustu.status === 'fulfilled' ? 'baslatildi' : 'zaten_calisiyor', telefonSonucu].sort())
      .toEqual(['baslatildi', 'zaten_calisiyor']);
  });

  function selviDev(v: OfisYaml, ek: Record<string, unknown>): OfisYaml {
    const p = v.projeler?.['selvi-web'];
    return { ...v, projeler: { ...v.projeler, 'selvi-web': { ...p!, calistir: [{ id: 'dev', ad: 'Dev', komut: 'pnpm dev', uzaktanGuvenli: true, ...ek }] } } };
  }

  it.each([
    ['profil komutu dış eyleme döner', (k: { degistir: (f: (v: OfisYaml) => OfisYaml) => void }) => k.degistir((v) => selviDev(v, { komut: './scripts/yayinla.sh' }))],
    ['uzaktan izni kaldırılır', (k: { degistir: (f: (v: OfisYaml) => OfisYaml) => void }) => k.degistir((v) => ({ ...v, telegram: { ...v.telegram, etkin: true, uzaktanCalistir: {} } }))],
    ['uzaktanGuvenli kapatılır', (k: { degistir: (f: (v: OfisYaml) => OfisYaml) => void }) => k.degistir((v) => selviDev(v, { uzaktanGuvenli: false }))],
  ])('bulgu 2: denetimden sonra %s → kuyruktaki başlatma yürümez, kart plan_degisti', async (_ad, degisim) => {
    const k = await kurulum('pnpm dev', { dev: 'vite' }, async (x) => { degisim(x); });
    expect(await k.gonder('/çalıştır selvi-web')).toMatchObject({ calistir: 'masaustu_karti' });
    expect(k.olaylar).toContainEqual(expect.objectContaining({ projeId: 'selvi-web', neden: 'plan_degisti', durum: 'masaustu_karti' }));
    expect(k.aktif()).toEqual([]);
    await new Promise((c) => setTimeout(c, 100));
    await expect(readFile(k.iz, 'utf8')).rejects.toThrow();
  });

  it('bulgu 2: denetimden sonra package.json betik gövdesi değişirse başlatılmaz', async () => {
    const k = await kurulum('pnpm dev', { dev: 'vite' }, async ({ selvi }) => {
      await writeFile(join(selvi, 'package.json'), JSON.stringify({ name: 'selvi', scripts: { dev: 'git -C . push && vite' } }));
    });
    expect(await k.gonder('/çalıştır selvi-web')).toMatchObject({ calistir: 'masaustu_karti' });
    expect(k.olaylar).toContainEqual(expect.objectContaining({ neden: 'plan_degisti' }));
    expect(k.aktif()).toEqual([]);
  });

  it('aynı profile iki eşzamanlı calistir.baslat: tek proc, ikincisi zaten_calisiyor (TOCTOU)', async () => {
    const k = await kurulum('pnpm dev', { dev: 'vite' });
    const s = await Promise.allSettled([k.servis.baslat('selvi-web', 'dev'), k.servis.baslat('selvi-web', 'dev')]);
    expect(k.aktif()).toHaveLength(1);
    expect(s.filter((x) => x.status === 'rejected').map((x) => (x as PromiseRejectedResult).reason))
      .toEqual([expect.objectContaining({ kod: 'zaten_calisiyor' })]);
  });
});

describe('SIR-04 envanter ve kurum eşlemesi: aynı adlı klonlar, SSH takma adı', () => {
  it('aynı adlı iki web klonu iki ayrı kart; boşluklu/Türkçe klasör adı kart alır; YAML projesi tekrar önerilmez', async () => {
    const f = testKur(kok, vi.fn<typeof fetch>());
    const adaylar: EslemeAdayi[] = [
      { projeId: 'web', proje: { yol: '/k/ark/web', repoId: 'ark-org/web' } },
      { projeId: 'web', proje: { yol: '/k/selvi/web', repoId: 'selvi-org/web' } },
      { projeId: 'Müşteri Sitesi', proje: { yol: '/k/Müşteri Sitesi', repoId: 'meanval/musteri-sitesi' } },
      { projeId: 'bagimsiz-klon', proje: { yol: '/k/bagimsiz', repoId: 'meanval/bagimsiz' } },
    ];
    // `bagimsiz` YAML'da aynı repo kimliğiyle kayıtlı: farklı klasör adıyla yeniden önerilmez.
    const veri = f.config.etkinYapilandirma();
    const config = { ...f.config, etkinYapilandirma: () => ({ ...veri, projeler: {
      ...veri.projeler, bagimsiz: { ...veri.projeler?.['bagimsiz'], kurum: 'meanval', repoId: 'meanval/bagimsiz' } } }) };
    const s = new KurumEsleme(config, () => adaylar);
    const kartlar = s.kartlar();
    expect(kartlar.map((k) => k.repoId).sort()).toEqual(['ark-org/web', 'meanval/musteri-sitesi', 'selvi-org/web']);
    const kimlikler = kartlar.map((k) => k.projeId);
    expect(new Set(kimlikler).size).toBe(3);
    for (const id of kimlikler) expect(id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
    expect(kimlikler).toContain('musteri-sitesi');
    await expect(s.onayla({ eslemeler: kartlar.map((k) => ({ kartId: k.kartId, projeId: k.projeId, kurumId: 'meanval' })) }))
      .resolves.toEqual({ adet: 3 });
    const yaz = OfisYamlSemasi.parse(parse(f.yamlOku()));
    const repolar = Object.values(yaz.projeler ?? {}).map((p) => p.repoId);
    expect(repolar).toEqual(expect.arrayContaining(['ark-org/web', 'selvi-org/web']));
  });

  it('SSH takma adlı remote ark/ark-web olarak tanınır; klon yeniKlon:false döner', async () => {
    const url = 'git@github-ark:ark/ark-web.git';
    expect(canonicalGithubRemote(url)).toBe('ark/ark-web');
    expect(canonicalGithubRemote('ssh://git@github.com-ark/ark/ark-web.git')).toBe('ark/ark-web');
    expect(repoKimligiCoz(url)).toBe('ark/ark-web');
    expect(canonicalGithubRemote('git@github-enterprise.sirket.com:ark/ark-web.git')).toBeNull();
    const klonKoku = join(kok, 'klonlar');
    await mkdir(join(klonKoku, 'ark-web', '.git'), { recursive: true });
    await writeFile(join(klonKoku, 'ark-web', 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
    // Takma ad `ssh -G` ile github.com'a çözüldüğü doğrulanır (bulgu 8); doğrulanamazsa çakışma döner.
    const git: KomutCalistirici = vi.fn(async (d: string, a: readonly string[]) =>
      a.includes('get-url') ? { kod: 0, cikti: `${url}\n` }
        : d === '/usr/bin/ssh' && a[1] === 'github-ark' ? { kod: 0, cikti: 'hostname github.com\n' } : { kod: 1, cikti: 'beklenmeyen' });
    const { bin } = await sahteBin();
    const servis = servisKur(() => null, bin, { klonKoku: () => klonKoku, gitCalistir: git });
    const r = await servis.klonlaCalistir({ projeId: 'ark-web', repo: 'ark/ark-web', profilId: 'dev' });
    expect(r).toMatchObject({ yerelYol: join(klonKoku, 'ark-web'), yeniKlon: false });
    expect(r.durum).not.toBe('cakisma');
  });
});

describe('SIR-12 içe aktarılan projelerin kalıcı port tabanı', () => {
  it('eşleme portu YAML\'a yazar; taban 5000 değil, başlatma sırasından bağımsız', async () => {
    const f = testKur(kok, vi.fn<typeof fetch>());
    const s = new KurumEsleme(f.config, () => [
      { projeId: 'ark-web', proje: { yol: join(kok, 'ark-web'), repoId: 'ark/ark-web' } },
      { projeId: 'Selvi', proje: { yol: join(kok, 'Selvi'), repoId: 'selvi-project/selvi' } },
    ]);
    await s.onayla({ eslemeler: s.kartlar().map((k) => ({ kartId: k.kartId, projeId: k.projeId, kurumId: 'meanval' })) });
    f.yamlOnayla();
    const veri = OfisYamlSemasi.parse(parse(f.yamlOku()));
    const ark = veri.projeler?.['ark-web']?.port;
    const selvi = veri.projeler?.['Selvi']?.port;
    expect(ark).toBeTypeOf('number');
    expect(selvi).toBeTypeOf('number');
    expect(ark).not.toBe(selvi);
    const coz = projeCozucu(() => veri);
    expect(coz('ark-web')?.portTabani).toBe(ark);
    expect(coz('Selvi')?.portTabani).toBe(selvi);
    for (const p of [ark, selvi]) expect(p).not.toBe(5000);
  });

  it('YAML\'da portu olmayan proje YAML sırasına göre 4100+10×sıra alır, asla 5000 değil', () => {
    const veri = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'O' }, kurumlar: { meanval: { ad: 'M' }, kisisel: { ad: 'K' } },
      projeler: { a: { kurum: 'meanval', yol: '/a' }, b: { kurum: 'meanval', yol: '/b' } },
    });
    const coz = projeCozucu(() => veri);
    expect(coz('b')?.portTabani).toBe(4110);
    expect(coz('a')?.portTabani).toBe(4100);
  });
});

describe('bulgu 13: portsuz projeler açık port bloklarıyla çakışmaz', () => {
  const yaml = (projeler: Record<string, { port?: number }>) => OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'O' }, kurumlar: { meanval: { ad: 'M' }, kisisel: { ad: 'K' } },
    projeler: Object.fromEntries(Object.entries(projeler).map(([id, p]) => [id, { kurum: 'meanval', yol: `/${id}`, ...p }])),
  });
  const ortusmez = (tabanlar: number[]) => tabanlar.every((t, i) => tabanlar.every((u, j) => i === j || Math.abs(t - u) >= 10));

  it('ilk projede port 4110, ikincisi portsuz: tabanlar ayrı bloklarda; açık bloklar önce ayrılır', () => {
    const coz = projeCozucu(() => yaml({ a: { port: 4110 }, b: {}, c: {}, d: { port: 4125 } }));
    const tabanlar = ['a', 'b', 'c', 'd'].map((id) => coz(id)?.portTabani ?? -1);
    expect(tabanlar[0]).toBe(4110);
    expect(tabanlar[3]).toBe(4125);
    expect(ortusmez(tabanlar)).toBe(true);
    for (const t of tabanlar) expect(t).not.toBe(5000);
  });

  it('çakışma yoksa portsuz projenin tabanı değişmez (4100 + 10×sıra; OAuth callback portu kaymaz)', () => {
    const coz = projeCozucu(() => yaml({ a: { port: 9000 }, b: {}, c: {} }));
    expect(coz('b')?.portTabani).toBe(4110);
    expect(coz('c')?.portTabani).toBe(4120);
  });

  it('içe aktarma aynı dağıtımı kullanır: yeni projenin bloğu portsuz eski projeninkiyle çakışmaz', async () => {
    const dosyaYolu = join(kok, 'ofis.yaml');
    const metin = 'surum: 4\nofis:\n  ad: O\nkurumlar:\n  meanval:\n    ad: M\n  kisisel:\n    ad: K\n'
      + 'projeler:\n  a:\n    kurum: meanval\n    yol: /a\n  b:\n    kurum: meanval\n    yol: /b\n    port: 4100\n';
    await writeFile(dosyaYolu, metin);
    const bag = { dosyaYolu, yazici: new ConfigYazici(), etkinYapilandirma: () => OfisYamlSemasi.parse(parse(metin)),
      onayliOzetAl: () => icerikOzetiHesapla(metin) };
    const s = new KurumEsleme(bag, () => [{ projeId: 'c', proje: { yol: '/c', repoId: 'x/c' } }]);
    await s.onayla({ eslemeler: s.kartlar().map((k) => ({ kartId: k.kartId, projeId: k.projeId, kurumId: 'meanval' })) });
    const veri = OfisYamlSemasi.parse(parse(await readFile(dosyaYolu, 'utf8')));
    const coz = projeCozucu(() => veri);
    expect(ortusmez(['a', 'b', 'c'].map((id) => coz(id)?.portTabani ?? -1))).toBe(true);
  });
});

describe('SIR-15 ÇALIŞTIR kenarları: klon kalıcılığı ve compose durdurma', () => {
  it('klonla-çalıştır sonucu envantere yazılır: yeniden açılışta repo yerel, ikinci çağrı çift klon yapmaz', async () => {
    new EnvanterDeposu(db).tohumIceAktar([{ fullName: 'atlas/atlas', roles: ['owner'], suggestedState: 'aktif' }]);
    const klonKoku = join(kok, 'klonlar');
    const git: KomutCalistirici = vi.fn(async (_d: string, a: readonly string[]) => {
      if (a.includes('get-url')) return { kod: 0, cikti: 'git@github.com:atlas/atlas.git\n' };
      const hedef = a[a.length - 1] ?? '';
      await mkdir(join(hedef, '.git'), { recursive: true });
      await writeFile(join(hedef, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' }, dependencies: { vite: '7' } }));
      return { kod: 0, cikti: '' };
    });
    const { bin } = await sahteBin();
    const servis = servisKur(() => null, bin, { klonKoku: () => klonKoku, gitCalistir: git });
    const ilk = await servis.klonlaCalistir({ projeId: 'atlas', repo: 'atlas/atlas' });
    expect(ilk).toMatchObject({ durum: 'kurulum_gerekli', yeniKlon: true });
    const repo = new EnvanterDeposu(db).repoBul('atlas/atlas');
    expect(repo).toMatchObject({ localPath: join(klonKoku, 'atlas'), cloneState: 'local' });
    const ikinci = await servis.klonlaCalistir({ projeId: 'atlas', repo: 'atlas/atlas' });
    expect(ikinci).toMatchObject({ yeniKlon: false, yerelYol: join(klonKoku, 'atlas') });
  });

  it('kusur 38: YAML yolu olmayan proje klonla-çalıştır sonrası panoda Yerel görünür', async () => {
    const veri = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'O' }, kurumlar: { meanval: { ad: 'M' }, kisisel: { ad: 'K' } },
      projeler: { atlas: { kurum: 'meanval', repoId: 'atlas/atlas' } },
    });
    const yasam = new YasamServisi({
      db, olaylar: { onayYaz: vi.fn() }, dosyaYolu: join(kok, 'ofis.yaml'), yazici: {} as ConfigYazici,
      yukleyici: { etkinYapilandirma: () => veri, onayliYapilandirma: () => veri, onayliOzetDegeri: () => null, yukle: vi.fn() },
    });
    const yerelMi = async () => (await yasam.pano(false)).projeler.find((p) => p.id === 'atlas')?.yerel;
    expect(await yerelMi()).toBe(false);
    const klonKoku = join(kok, 'klonlar');
    const git: KomutCalistirici = vi.fn(async (_d: string, a: readonly string[]) => {
      if (a.includes('get-url')) return { kod: 0, cikti: 'git@github.com:atlas/atlas.git\n' };
      await mkdir(join(a[a.length - 1] ?? '', '.git'), { recursive: true });
      return { kod: 0, cikti: '' };
    });
    const { bin } = await sahteBin();
    const servis = servisKur(() => veri, bin, { klonKoku: () => klonKoku, gitCalistir: git });
    expect(await servis.klonlaCalistir({ projeId: 'atlas', repo: 'atlas/atlas' }))
      .toMatchObject({ yerelYol: join(klonKoku, 'atlas'), yeniKlon: true });
    expect(await yerelMi()).toBe(true);
    await yasam.kapat();
  });

  it('compose durdurma: -f yolunda boşluk korunur; -f olmayan elle up -d profili de compose stop alır (asla down -v)', async () => {
    const proje = join(kok, 'compose proje');
    await mkdir(proje, { recursive: true });
    const cagrilar: string[][] = [];
    const kabukCalistir: KomutCalistirici = vi.fn(async (_d: string, a: readonly string[]) => {
      cagrilar.push([...a]);
      return { kod: 0, cikti: '' };
    });
    const veri = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'O' }, kurumlar: { meanval: { ad: 'M' }, kisisel: { ad: 'K' } },
      projeler: { c: { kurum: 'meanval', yol: proje, port: 4100, calistir: [
        { id: 'docker', ad: 'Docker', komut: 'docker compose -f "dev ortam.yml" up' },
        { id: 'arka', ad: 'Arka plan', komut: 'docker compose up -d' },
      ] } },
    });
    const bin = join(kok, 'bin');
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, 'docker'), '#!/bin/sh\ncase "$*" in *-d*) exit 0;; esac\nexec sleep 30\n');
    await chmod(join(bin, 'docker'), 0o755);
    const servis = servisKur(() => veri, bin, { kabukCalistir });
    const d1 = await servis.baslat('c', 'docker');
    await servis.durdur(d1.procId);
    const d2 = await servis.baslat('c', 'arka');
    await new Promise((c) => setTimeout(c, 300));
    await servis.durdur(d2.procId);
    const metin = cagrilar.map((a) => a.join(' '));
    expect(metin.some((m) => m.includes('dev ortam.yml') && m.includes('stop'))).toBe(true);
    expect(cagrilar.filter((a) => a.join(' ').includes('stop'))).toHaveLength(2);
    expect(metin.join('\n')).not.toMatch(/down|-v\b/);
  });
});
