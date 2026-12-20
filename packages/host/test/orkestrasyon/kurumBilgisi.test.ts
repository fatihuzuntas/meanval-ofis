// Kurum bilgisi: kurumlar/<kurumId>/BILGI.md koşu talimatına <kurum-bilgisi> bloğu olarak eklenir.
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OfisYamlSemasi, type KosuTanimi, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kurumBilgisi, KURUM_BILGISI_SINIRI_BAYT } from '../../src/orkestrasyon/kurumBilgisi.js';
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
const ACILIS = '<kurum-bilgisi>';
const KAPANIS = '</kurum-bilgisi>';
const IS_ACILIS = '<calisan-is-tanimi>';
const say = (metin: string, parca: string) => metin.split(parca).length - 1;

const klasor = (id: string) => join(dizin, 'yaml', 'calisanlar', id);
const bilgiYolu = (kurumId: string) => join(dizin, 'yaml', 'kurumlar', kurumId, 'BILGI.md');
async function bilgiYaz(kurumId: string, metin = `# ${kurumId}\nSes: samimi. Kitle: veliler.`): Promise<void> {
  await mkdir(join(dizin, 'yaml', 'kurumlar', kurumId), { recursive: true });
  await writeFile(bilgiYolu(kurumId), metin);
}

/** Taban ofis + üç sağlayıcının `kukla` projesine bağlı rol çalışanları (kurum: meanval). */
async function veriKur(): Promise<OfisYaml> {
  const taban = await ofisYaml(dizin);
  const proje = { projeler: ['kukla'] };
  return OfisYamlSemasi.parse({
    ...taban,
    hesaplar: [...taban.hesaplar ?? [], { id: 'agy-ana', saglayici: 'agy', home: 'varsayilan' }],
    calisanlar: [
      ...(taban.calisanlar ?? []),
      { id: 'cl', oda: 'beyin', rol: 'Claude rol', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali', ...proje },
      { id: 'cx', oda: 'beyin', rol: 'Codex rol', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali', ...proje },
      { id: 'ag', oda: 'beyin', rol: 'Agy rol', saglayici: 'agy', model: 'gemini-4-hydrogen-low', hesap: 'agy-ana', kalkan: 'kapali', ...proje },
    ],
  });
}

interface Ortam { claude: SahteAdaptor; codex: SahteAdaptor; agy: SahteAdaptor }
async function ortam(klasorlu = true): Promise<Ortam> {
  if (klasorlu) for (const id of ['cl', 'cx', 'ag']) await mkdir(klasor(id), { recursive: true });
  const a = { claude: new SahteAdaptor('claude', tamam()), codex: new SahteAdaptor('codex', tamam()), agy: new SahteAdaptor('agy', tamam()) };
  k = await kur(dizin, kayit(a.claude, a.codex, a.agy), {}, await veriKur());
  await k.servis.baslat();
  return a;
}

async function kos(a: SahteAdaptor, calisanId: string): Promise<KosuTanimi> {
  const s = await k!.servis.olustur({ calisanId, prompt: 'iş', projeId: 'kukla' });
  await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
  const t = a.tanimlar.at(-1);
  if (t === undefined) throw new Error('tanım yok');
  return t;
}

describe('kurum bilgisi koşuya ulaşır', () => {
  it('projeli rol koşusu (claude, codex, agy) bloğu tam bir kez taşır', async () => {
    await bilgiYaz('meanval');
    const a = await ortam();
    for (const [ad, id] of [['claude', 'cl'], ['codex', 'cx'], ['agy', 'ag']] as const) {
      const t = await kos(a[ad], id);
      expect(say(t.ekTalimat, ACILIS)).toBe(1);
      expect(say(t.ekTalimat, KAPANIS)).toBe(1);
      expect(t.ekTalimat).toContain('Kitle: veliler.');
      expect(t.ekTalimat).toContain(VARSAYILAN_EK_TALIMAT);
    }
  });

  it('çalışan klasörü yokken projeli koşu da bloğu ofis kökünden alır', async () => {
    await bilgiYaz('meanval');
    const a = await ortam(false);
    const t = await kos(a.codex, 'cx');
    expect(say(t.ekTalimat, ACILIS)).toBe(1);
    expect(t.ekTalimat).toContain('Kitle: veliler.');
  });

  it('kurum klasörü sembolik bağsa okunmaz', async () => {
    await bilgiYaz('baska', 'BASKA kurum');
    await mkdir(join(dizin, 'yaml', 'kurumlar'), { recursive: true });
    await symlink(join(dizin, 'yaml', 'kurumlar', 'baska'), join(dizin, 'yaml', 'kurumlar', 'meanval'));
    const a = await ortam();
    const t = await kos(a.claude, 'cl');
    expect(t.ekTalimat).not.toContain(ACILIS);
    expect(t.ekTalimat).not.toContain('BASKA');
  });

  it('dosya yoksa blok yok, koşu normal biter', async () => {
    const a = await ortam();
    const t = await kos(a.claude, 'cl');
    expect(t.ekTalimat).not.toContain(ACILIS);
    expect(t.ekTalimat).toBe(VARSAYILAN_EK_TALIMAT);
  });

  it('BILGI.md symlink ise okunmaz', async () => {
    const hedef = join(dizin, 'gizli.md');
    await writeFile(hedef, 'GIZLI icerik');
    await mkdir(join(dizin, 'yaml', 'kurumlar', 'meanval'), { recursive: true });
    await symlink(hedef, bilgiYolu('meanval'));
    const a = await ortam();
    const t = await kos(a.codex, 'cx');
    expect(t.ekTalimat).not.toContain(ACILIS);
    expect(t.ekTalimat).not.toContain('GIZLI');
  });

  it('uzun dosya sınırda kesilir', async () => {
    await bilgiYaz('meanval', 'x'.repeat(KURUM_BILGISI_SINIRI_BAYT * 2));
    const a = await ortam();
    const t = await kos(a.agy, 'ag');
    const blok = t.ekTalimat.slice(t.ekTalimat.indexOf(ACILIS));
    expect(blok.endsWith(KAPANIS)).toBe(true);
    const govde = blok.slice(ACILIS.length + 1, blok.length - KAPANIS.length - 1);
    expect(Buffer.byteLength(govde)).toBeLessThanOrEqual(KURUM_BILGISI_SINIRI_BAYT);
    expect(say(govde, 'x')).toBe(KURUM_BILGISI_SINIRI_BAYT);
  });

  it('iş tanımıyla birlikte: önce iş tanımı, sonra kurum bilgisi', async () => {
    await bilgiYaz('meanval');
    await mkdir(klasor('cl'), { recursive: true });
    await writeFile(join(klasor('cl'), 'CLAUDE.md'), '# cl iş tanımı');
    const a = await ortam();
    const t = await kos(a.claude, 'cl');
    const is = t.ekTalimat.indexOf(IS_ACILIS);
    const kurum = t.ekTalimat.indexOf(ACILIS);
    expect(is).toBeGreaterThan(-1);
    expect(kurum).toBeGreaterThan(is);
  });
});

describe('kurumBilgisi (saf)', () => {
  const tanim = (ek: Partial<KosuTanimi>): KosuTanimi => ({
    runId: 'r', calisanId: 'yazar', hesapId: 'h', cwd: '/proje', ekDizinler: [], model: 'm', erisim: 'tam',
    kalkan: false, prompt: 'p', ekTalimat: '', tavan: { maxTurns: 1, zamanAsimiDk: 1 }, ...ek,
  });

  it('geçersiz kurum ya da kök bulunamazsa null', async () => {
    await bilgiYaz('meanval', 'bilgi');
    await bilgiYaz('kisisel', 'kisisel bilgi');
    const t = tanim({ ekDizinler: [klasor('yazar')] });
    expect(await kurumBilgisi(t, 'meanval')).toBe(`${ACILIS}\nbilgi\n${KAPANIS}`);
    expect(await kurumBilgisi(t, 'kisisel')).toBeNull();
    expect(await kurumBilgisi(t, null)).toBeNull();
    expect(await kurumBilgisi(t, '../x')).toBeNull();
    // Ofis kökü yoksa çalışan klasöründen türetilir; ikisi de yoksa null.
    expect(await kurumBilgisi(tanim({}), 'meanval')).toBeNull();
    expect(await kurumBilgisi(tanim({}), 'meanval', join(dizin, 'yaml'))).toBe(`${ACILIS}\nbilgi\n${KAPANIS}`);
  });

  it('boş dosya null', async () => {
    await bilgiYaz('meanval', '  \n ');
    expect(await kurumBilgisi(tanim({ ekDizinler: [klasor('yazar')] }), 'meanval')).toBeNull();
  });
});
