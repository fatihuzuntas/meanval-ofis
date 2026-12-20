// Ofis kartı bütünlüğü: codex/agy koşusu öncesi kartlar yedeklenir, bitişte değişiklik tek uyarıyla bildirilir.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { lstat, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  kartFarkiBul, kartGoruntusuAl, kartRaporu, KART_YEDEK_DIZINI, uyariBirlestir, UYARI_SINIRI,
} from '../../src/orkestrasyon/kartButunlugu.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum, type SahteSenaryo } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;

beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const kok = () => join(dizin, 'yaml');
const kart = (yol: string) => join(kok(), yol);
const yedekKoku = (runId: string) => join(dizin, 'veri', 'kosular', runId, KART_YEDEK_DIZINI);
const ESKI = '# cx eski iş tanımı';

async function kartYaz(yol: string, metin: string): Promise<void> {
  await mkdir(join(kart(yol), '..'), { recursive: true });
  await writeFile(kart(yol), metin);
}

/** Taban ofis + üç sağlayıcının `kukla` projesine bağlı rol çalışanları. */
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

/** Adaptör başlarken (yedekten sonra) `degistir` çalışır; ardından iş biter. */
function senaryo(degistir: () => void, ek: Partial<SahteSenaryo> = {}) {
  return (): SahteSenaryo => {
    degistir();
    return { oturumId: 'o-1', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'tamam' }], ...ek };
  };
}

async function kos(saglayici: 'claude' | 'codex' | 'agy', degistir: () => void, ek: Partial<SahteSenaryo> = {}) {
  const a = new SahteAdaptor(saglayici, senaryo(degistir, ek));
  k = await kur(dizin, kayit(a), {}, await veriKur());
  await k.servis.baslat();
  const calisanId = { claude: 'cl', codex: 'cx', agy: 'ag' }[saglayici];
  const s = await k.servis.olustur({ calisanId, prompt: 'iş', projeId: 'kukla' });
  // Ofis olayında run_id sütunu boş; koşu kimliği gövdededir.
  const bitisOlayi = () => k!.olaylar().map((o) => ({ type: o.type, ...JSON.parse(o.payload) as { runId?: string; uyari?: string } }))
    .find((o) => o.type === 'adim.bitti' && o.runId === s.kosuId);
  await bekle(() => durum(k!.db, s.kosuId) === 'bitti' && bitisOlayi() !== undefined);
  const olay = bitisOlayi();
  const raporYolu = k.db.get<{ report_path: string | null }>('SELECT report_path FROM run WHERE id = ?', s.kosuId)?.report_path;
  const rapor = raporYolu ? await readFile(raporYolu, 'utf8') : '';
  return { runId: s.kosuId, uyari: olay?.uyari, rapor };
}

const mod = async (yol: string) => (await stat(yol)).mode & 0o777;

describe('ofis kartı bütünlüğü (koşu)', () => {
  it('codex: değişen, silinen, eklenen kart tek uyarı; yedek tam bayt ve 0600/0700', async () => {
    await kartYaz('calisanlar/cx/CLAUDE.md', ESKI);
    await kartYaz('calisanlar/cl/CLAUDE.md', '# cl sabit');
    await kartYaz('kurumlar/meanval/BILGI.md', 'Kitle: veliler.');
    const { runId, uyari, rapor } = await kos('codex', () => {
      writeFileSync(kart('calisanlar/cx/CLAUDE.md'), '# cx yeni');
      rmSync(kart('kurumlar/meanval/BILGI.md'));
      mkdirSync(kart('kurumlar/yeni'), { recursive: true });
      writeFileSync(kart('kurumlar/yeni/BILGI.md'), 'yeni kurum');
    });
    expect(await readFile(kart('calisanlar/cx/CLAUDE.md'), 'utf8')).toBe('# cx yeni');
    const yedek = join(yedekKoku(runId), 'calisanlar', 'cx', 'CLAUDE.md');
    expect(await readFile(yedek, 'utf8')).toBe(ESKI);
    expect(await readFile(join(yedekKoku(runId), 'kurumlar', 'meanval', 'BILGI.md'), 'utf8')).toBe('Kitle: veliler.');
    // Değişmeyen kartın yedeği bitişte silinir.
    await expect(lstat(join(yedekKoku(runId), 'calisanlar', 'cl'))).rejects.toThrow();
    expect(await mod(yedek)).toBe(0o600);
    for (const d of [yedekKoku(runId), join(yedekKoku(runId), 'calisanlar'), join(yedekKoku(runId), 'calisanlar', 'cx')]) {
      expect(await mod(d)).toBe(0o700);
    }
    expect(uyari).toBe('3 ofis kartı koşu sırasında değişti; raporu inceleyip reddedebilirsin');
    expect(rapor).toContain(`değişti: calisanlar/cx/CLAUDE.md · yedek: ${yedek}`);
    expect(rapor).toContain('silindi: kurumlar/meanval/BILGI.md · yedek:');
    expect(rapor).toContain('eklendi: kurumlar/yeni/BILGI.md');
    expect(rapor).toContain('kullanıcı değişikliği reddedebilir');
    expect(rapor).not.toContain('calisanlar/cl/CLAUDE.md');
    expect(rapor).not.toContain(ESKI);
    expect(rapor).not.toMatch(/ajan|codex .*değiştirdi/i);
  });

  it('agy: bekleyen eylem uyarısı korunur, birleşik alan 200 karakteri aşmaz', async () => {
    await kartYaz('calisanlar/ag/CLAUDE.md', 'ag eski');
    const { uyari } = await kos('agy', () => writeFileSync(kart('calisanlar/ag/CLAUDE.md'), 'ag yeni'),
      { sonuc: { reddedilenler: ['run_command:git push origin main'] } });
    expect(uyari).toBe('1 eylem onay bekliyor · 1 ofis kartı koşu sırasında değişti; raporu inceleyip reddedebilirsin');
    expect(uyari!.length).toBeLessThanOrEqual(UYARI_SINIRI);
  });

  it('değişmeyen kartta uyarı yok; koşu öncesi yedek alınır, bitişte silinir', async () => {
    await kartYaz('calisanlar/cx/CLAUDE.md', ESKI);
    let yedekVardi = '';
    const { runId, uyari, rapor } = await kos('codex', () => {
      const kosular = join(dizin, 'veri', 'kosular');
      for (const r of readdirSync(kosular)) {
        const y = join(kosular, r, KART_YEDEK_DIZINI, 'calisanlar', 'cx', 'CLAUDE.md');
        if (existsSync(y)) yedekVardi = readFileSync(y, 'utf8');
      }
    });
    expect(uyari).toBeUndefined();
    expect(rapor).not.toContain('ofis kartı');
    expect(yedekVardi).toBe(ESKI);
    await expect(lstat(yedekKoku(runId))).rejects.toThrow();
  });

  it('sembolik bağlı kart ve klasör izlenmez, yedeklenmez', async () => {
    const disari = join(dizin, 'disari');
    await mkdir(disari, { recursive: true });
    await writeFile(join(disari, 'CLAUDE.md'), 'dis eski');
    await writeFile(join(disari, 'tek.md'), 'tek eski');
    await mkdir(kart('calisanlar/cx'), { recursive: true });
    await symlink(join(disari, 'tek.md'), kart('calisanlar/cx/CLAUDE.md'));
    await symlink(disari, kart('calisanlar/bag'));
    const { runId, uyari } = await kos('codex', () => {
      writeFileSync(join(disari, 'CLAUDE.md'), 'dis yeni');
      writeFileSync(join(disari, 'tek.md'), 'tek yeni');
    });
    expect(uyari).toBeUndefined();
    await expect(lstat(yedekKoku(runId))).rejects.toThrow();
  });

  it('claude koşusunda yedek oluşmaz, uyarı yok', async () => {
    await kartYaz('calisanlar/cl/CLAUDE.md', 'cl eski');
    const { runId, uyari } = await kos('claude', () => writeFileSync(kart('calisanlar/cl/CLAUDE.md'), 'cl yeni'));
    expect(uyari).toBeUndefined();
    await expect(lstat(yedekKoku(runId))).rejects.toThrow();
  });
});

describe('ofis kartı bütünlüğü (saf)', () => {
  it('yazılamayan yedek hazır gösterilmez', async () => {
    await kartYaz('calisanlar/cx/CLAUDE.md', ESKI);
    const kosular = join(dizin, 'kosular');
    await mkdir(join(kosular, 'r1', KART_YEDEK_DIZINI, 'calisanlar', 'cx'), { recursive: true });
    await writeFile(join(kosular, 'r1', KART_YEDEK_DIZINI, 'calisanlar', 'cx', 'CLAUDE.md'), 'onceden');
    const g = await kartGoruntusuAl(kok(), kosular, 'r1');
    await writeFile(kart('calisanlar/cx/CLAUDE.md'), 'yeni');
    const f = await kartFarkiBul(g);
    expect(f.degisen).toEqual(['calisanlar/cx/CLAUDE.md']);
    const r = kartRaporu(f, g);
    expect(r).toContain('değişti: calisanlar/cx/CLAUDE.md · yedek yok');
    expect(r).not.toContain(join(kosular, 'r1'));
  });

  it('geçersiz runId reddedilir; uyarılar 200 karakterle sınırlanır', async () => {
    await expect(kartGoruntusuAl(kok(), join(dizin, 'kosular'), '../x')).rejects.toThrow();
    expect(uyariBirlestir([undefined, ''])).toBeUndefined();
    expect(uyariBirlestir(['a'.repeat(150), 'b'.repeat(150)])).toHaveLength(UYARI_SINIRI);
  });
});
