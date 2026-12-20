// Çalışan iş tanımı: calisanlar/<id>/CLAUDE.md koşu talimatına (yalnız gerektiğinde) eklenir.
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OfisYamlSemasi, type KosuTanimi, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { calisanIsTanimi, cwdTalimatiYuklu, IS_TANIMI_SINIRI_BAYT } from '../../src/orkestrasyon/isTanimi.js';
import { VARSAYILAN_EK_TALIMAT } from '../../src/orkestrasyon/kosu.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;

beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const tamam = () => () => ({
  oturumId: 'o-1',
  olaylar: [{ type: 'started' as const }, { type: 'done' as const, rapor: 'tamam' }],
});
const ACILIS = '<calisan-is-tanimi>';
const KAPANIS = '</calisan-is-tanimi>';
const say = (metin: string, parca: string) => metin.split(parca).length - 1;

const klasor = (id: string) => join(dizin, 'yaml', 'calisanlar', id);
async function isTanimiYaz(id: string, metin = `# ${id} iş tanımı\nYalnız kendi işini yap.`): Promise<void> {
  await mkdir(klasor(id), { recursive: true });
  await writeFile(join(klasor(id), 'CLAUDE.md'), metin);
}

/** Taban ofis + üç sağlayıcının rol çalışanları; `projeli` ise hepsi `kukla`'ya bağlı. */
async function veriKur(projeli: boolean): Promise<OfisYaml> {
  const taban = await ofisYaml(dizin);
  const proje = projeli ? { projeler: ['kukla'] } : {};
  return OfisYamlSemasi.parse({
    ...taban,
    hesaplar: [...taban.hesaplar ?? [], { id: 'agy-ana', saglayici: 'agy', home: 'varsayilan' }],
    calisanlar: [
      ...(taban.calisanlar ?? []),
      { id: 'cl', oda: 'beyin', rol: 'Claude rol', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali', ...proje },
      { id: 'cl-yalin', oda: 'beyin', rol: 'Yalın', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali', ayarlar: 'yalin' },
      { id: 'cx', oda: 'beyin', rol: 'Codex rol', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali', ...proje },
      { id: 'ag', oda: 'beyin', rol: 'Agy rol', saglayici: 'agy', model: 'gemini-4-hydrogen-low', hesap: 'agy-ana', kalkan: 'kapali', ...proje },
    ],
  });
}

interface Ortam { claude: SahteAdaptor; codex: SahteAdaptor; agy: SahteAdaptor }
async function ortam(projeli: boolean): Promise<Ortam> {
  const a = { claude: new SahteAdaptor('claude', tamam()), codex: new SahteAdaptor('codex', tamam()), agy: new SahteAdaptor('agy', tamam()) };
  k = await kur(dizin, kayit(a.claude, a.codex, a.agy), {}, await veriKur(projeli));
  await k.servis.baslat();
  return a;
}

async function kos(a: SahteAdaptor, calisanId: string, projeId?: string): Promise<KosuTanimi> {
  const s = await k!.servis.olustur({ calisanId, prompt: 'iş', ...(projeId === undefined ? {} : { projeId }) });
  await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
  const t = a.tanimlar.at(-1);
  if (t === undefined) throw new Error('tanım yok');
  return t;
}

describe('çalışan iş tanımı koşuya ulaşır', () => {
  it('projeli rol koşusu (claude, codex, agy) bloğu tam bir kez taşır, ofis kuralları yerinde', async () => {
    for (const id of ['cl', 'cx', 'ag']) await isTanimiYaz(id);
    const a = await ortam(true);
    for (const [ad, id] of [['claude', 'cl'], ['codex', 'cx'], ['agy', 'ag']] as const) {
      const t = await kos(a[ad], id, 'kukla');
      expect(t.cwd).not.toBe(klasor(id));
      expect(say(t.ekTalimat, ACILIS)).toBe(1);
      expect(say(t.ekTalimat, KAPANIS)).toBe(1);
      expect(t.ekTalimat).toContain(`# ${id} iş tanımı`);
      expect(t.ekTalimat).toContain(VARSAYILAN_EK_TALIMAT);
    }
  });

  it('projesiz Codex rolünde blok yok (adaptör cwd CLAUDE.md gömüyor)', async () => {
    await isTanimiYaz('cx');
    const a = await ortam(false);
    const t = await kos(a.codex, 'cx');
    expect(t.cwd).toBe(klasor('cx'));
    expect(t.ekTalimat).not.toContain(ACILIS);
  });

  it('projesiz Claude: salt-okunur ve yalın blok taşır, tam + varsayılan taşımaz', async () => {
    for (const id of ['arastirmaci', 'cl-yalin', 'cl']) await isTanimiYaz(id);
    const a = await ortam(false);
    expect(say((await kos(a.claude, 'arastirmaci')).ekTalimat, ACILIS)).toBe(1);
    expect(say((await kos(a.claude, 'cl-yalin')).ekTalimat, ACILIS)).toBe(1);
    expect((await kos(a.claude, 'cl')).ekTalimat).not.toContain(ACILIS);
  });

  it('CLAUDE.md yoksa ya da symlink ise ekTalimat değişmez; uzun dosya kesilir', async () => {
    await mkdir(klasor('cl'), { recursive: true });
    await mkdir(klasor('cx'), { recursive: true });
    const hedef = join(dizin, 'gizli.md');
    await writeFile(hedef, 'GIZLI icerik');
    await symlink(hedef, join(klasor('cx'), 'CLAUDE.md'));
    await isTanimiYaz('ag', 'x'.repeat(IS_TANIMI_SINIRI_BAYT * 2));
    const a = await ortam(true);

    const yok = await kos(a.claude, 'cl', 'kukla');
    expect(yok.ekTalimat).toBe(VARSAYILAN_EK_TALIMAT);
    const bag = await kos(a.codex, 'cx', 'kukla');
    expect(bag.ekTalimat).not.toContain(ACILIS);
    expect(bag.ekTalimat).not.toContain('GIZLI');
    const uzun = await kos(a.agy, 'ag', 'kukla');
    const blok = uzun.ekTalimat.slice(uzun.ekTalimat.indexOf(ACILIS));
    expect(blok.endsWith(KAPANIS)).toBe(true);
    expect(blok.length).toBeLessThanOrEqual(IS_TANIMI_SINIRI_BAYT + ACILIS.length + KAPANIS.length + 2);
    expect(say(blok, 'x')).toBe(IS_TANIMI_SINIRI_BAYT);
  });

  it('repodaki SEO rol şablonu 8 KB içinde, projeli koşuda kesilmeden ve ölçüt tek kez ulaşır', async () => {
    const sablon = await readFile(fileURLToPath(new URL('../../../../docs/sablonlar/seo-rol-sablonu.md', import.meta.url)), 'utf8');
    expect(Buffer.byteLength(sablon, 'utf8')).toBeLessThanOrEqual(IS_TANIMI_SINIRI_BAYT);
    const olcut = sablon.split('\n').find((s) => s.startsWith('**Haftalık teslim ölçütü:**'));
    if (olcut === undefined) throw new Error('haftalık teslim ölçütü yok');
    await isTanimiYaz('cl', sablon);
    const a = await ortam(true);
    const t = await kos(a.claude, 'cl', 'kukla');
    expect(say(t.ekTalimat, ACILIS)).toBe(1);
    expect(t.ekTalimat).toContain(`${ACILIS}\n${sablon.trim()}\n${KAPANIS}`);
    expect(say(t.ekTalimat, olcut)).toBe(1);
  });

  it('repodaki içerik rol şablonu 8 KB içinde, projeli koşuda tam ve tek kez ulaşır', async () => {
    const sablon = await readFile(fileURLToPath(new URL('../../../../docs/sablonlar/icerik-rol-sablonu.md', import.meta.url)), 'utf8');
    expect(Buffer.byteLength(sablon, 'utf8')).toBeLessThanOrEqual(IS_TANIMI_SINIRI_BAYT);
    const olcut = sablon.split('\n').find((s) => s.startsWith('**Teslim ölçütü:**'));
    if (olcut === undefined) throw new Error('teslim ölçütü yok');
    await isTanimiYaz('cl', sablon);
    const a = await ortam(true);
    const t = await kos(a.claude, 'cl', 'kukla');
    expect(say(t.ekTalimat, ACILIS)).toBe(1);
    expect(say(t.ekTalimat, `${ACILIS}\n${sablon.trim()}\n${KAPANIS}`)).toBe(1);
    expect(say(t.ekTalimat, olcut)).toBe(1);
  });

  it('repodaki satış rol şablonu 8 KB içinde, projeli koşuda tam ve tek kez ulaşır', async () => {
    const sablon = await readFile(fileURLToPath(new URL('../../../../docs/sablonlar/satis-rol-sablonu.md', import.meta.url)), 'utf8');
    expect(Buffer.byteLength(sablon, 'utf8')).toBeLessThanOrEqual(IS_TANIMI_SINIRI_BAYT);
    const olcut = sablon.split('\n').find((s) => s.startsWith('**Teslim ölçütü:**'));
    if (olcut === undefined) throw new Error('teslim ölçütü yok');
    await isTanimiYaz('cl', sablon);
    const a = await ortam(true);
    const t = await kos(a.claude, 'cl', 'kukla');
    expect(say(t.ekTalimat, ACILIS)).toBe(1);
    expect(say(t.ekTalimat, `${ACILIS}\n${sablon.trim()}\n${KAPANIS}`)).toBe(1);
    expect(say(t.ekTalimat, olcut)).toBe(1);
  });

  it('repodaki muhasebe rol şablonu 8 KB içinde, projeli koşuda tam ve tek kez ulaşır', async () => {
    const sablon = await readFile(fileURLToPath(new URL('../../../../docs/sablonlar/muhasebe-rol-sablonu.md', import.meta.url)), 'utf8');
    expect(Buffer.byteLength(sablon, 'utf8')).toBeLessThanOrEqual(IS_TANIMI_SINIRI_BAYT);
    const olcut = sablon.split('\n').find((s) => s.startsWith('**Teslim ölçütü:**'));
    if (olcut === undefined) throw new Error('teslim ölçütü yok');
    await isTanimiYaz('cl', sablon);
    const a = await ortam(true);
    const t = await kos(a.claude, 'cl', 'kukla');
    expect(say(t.ekTalimat, ACILIS)).toBe(1);
    expect(say(t.ekTalimat, `${ACILIS}\n${sablon.trim()}\n${KAPANIS}`)).toBe(1);
    expect(say(t.ekTalimat, olcut)).toBe(1);
  });

  it('proje sorumlusu koşusu değişmez (çalışan klasörü yok)', async () => {
    for (const id of ['cl', 'cx', 'ag']) await isTanimiYaz(id);
    const a = await ortam(false);
    const t = await kos(a.codex, 'kukla');
    expect(t.ekDizinler).toEqual([]);
    expect(t.ekTalimat.startsWith(VARSAYILAN_EK_TALIMAT)).toBe(true);
    expect(t.ekTalimat).not.toContain(ACILIS);
  });
});

describe('calisanIsTanimi (saf)', () => {
  const tanim = (ek: Partial<KosuTanimi>): KosuTanimi => ({
    runId: 'r', calisanId: 'yazar', hesapId: 'h', cwd: '/proje', ekDizinler: [], model: 'm', erisim: 'tam',
    kalkan: false, prompt: 'p', ekTalimat: '', tavan: { maxTurns: 1, zamanAsimiDk: 1 }, ...ek,
  });

  it('klasörü yalnız calisanlar/<calisanId> biçiminden bulur', async () => {
    await isTanimiYaz('yazar', 'tanım');
    await isTanimiYaz('baska', 'baska');
    const p = { saglayici: 'claude' };
    expect(await calisanIsTanimi(tanim({ ekDizinler: [klasor('yazar')] }), p))
      .toBe(`${ACILIS}\ntanım\n${KAPANIS}`);
    expect(await calisanIsTanimi(tanim({ ekDizinler: [klasor('baska')] }), p)).toBeNull();
    expect(await calisanIsTanimi(tanim({ ekDizinler: [join(dizin, 'yaml', 'yazar')] }), p)).toBeNull();
    await writeFile(join(klasor('yazar'), 'CLAUDE.md'), '  \n ');
    expect(await calisanIsTanimi(tanim({ ekDizinler: [klasor('yazar')] }), p)).toBeNull();
  });

  it('çift gömme kuralı: cwd klasörse sağlayıcı yüklemiyorsa eklenir', async () => {
    await isTanimiYaz('yazar', 'tanım');
    const cwd = klasor('yazar');
    expect(await calisanIsTanimi(tanim({ cwd }), { saglayici: 'agy' })).toBeNull();
    expect(await calisanIsTanimi(tanim({ cwd }), { saglayici: 'codex' })).toBeNull();
    expect(await calisanIsTanimi(tanim({ cwd, erisim: 'aracsiz' }), { saglayici: 'codex' })).not.toBeNull();
    expect(await calisanIsTanimi(tanim({ cwd }), { saglayici: 'claude' })).toBeNull();
    expect(await calisanIsTanimi(tanim({ cwd }), { saglayici: 'claude', claude: { ayarlar: 'yalin' } })).not.toBeNull();
    expect(await calisanIsTanimi(tanim({ cwd, erisim: 'salt-okunur' }), { saglayici: 'claude' })).not.toBeNull();
    expect(cwdTalimatiYuklu(tanim({}), { saglayici: 'demo' })).toBe(false);
  });

  it('aynı adla biten proje kökü ek dizindeki gerçek çalışan klasörünü gölgelemez', async () => {
    await isTanimiYaz('yazar', 'tanım');
    const cwd = join(dizin, 'depolar', 'calisanlar', 'yazar');
    await mkdir(cwd, { recursive: true });
    await writeFile(join(cwd, 'CLAUDE.md'), 'proje talimatı');
    const t = tanim({ cwd, ekDizinler: [klasor('yazar')] });
    expect(await calisanIsTanimi(t, { saglayici: 'codex' })).toBe(`${ACILIS}\ntanım\n${KAPANIS}`);
    expect(await calisanIsTanimi({ ...t, erisim: 'aracsiz' }, { saglayici: 'codex' })).toBe(`${ACILIS}\ntanım\n${KAPANIS}`);
  });
});
