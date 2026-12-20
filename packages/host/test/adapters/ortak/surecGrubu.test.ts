import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { surecBaslat, type SurecKaydi, type SurecSecenekleri } from '../../../src/adapters/ortak/surecGrubu.js';
import { sahipNobetiKodu } from '../../yardimci/sahipNobeti.js';

const SAHTE = fileURLToPath(new URL('../../../../../tools/sahte-cli/bin/sahte.mjs', import.meta.url));
const SENARYO_DIZINI = fileURLToPath(new URL('../../../../../tools/sahte-cli/senaryolar/', import.meta.url));

let dizin: string;
beforeEach(async () => { dizin = await mkdtemp(join(tmpdir(), 'surec-grubu-')); });
afterEach(async () => { await rm(dizin, { recursive: true, force: true }); });

function sahte(senaryo: string, ek: Partial<SurecSecenekleri> & { ortamEk?: NodeJS.ProcessEnv } = {}): { satirlar: string[]; sec: SurecSecenekleri } {
  const satirlar: string[] = [];
  const { ortamEk, ...gerisi } = ek;
  const sec: SurecSecenekleri = {
    bin: process.execPath, args: [SAHTE, 'claude'], cwd: dizin, stdin: 'görev metni',
    kaynakOrtam: { PATH: process.env['PATH'] },
    ortam: { ek: { SAHTE_SENARYO: senaryo, ...ortamEk } },
    onSatir: s => satirlar.push(s),
    ...gerisi,
  };
  return { satirlar, sec };
}

function node(kod: string, ek: Partial<SurecSecenekleri> = {}): { satirlar: string[]; sec: SurecSecenekleri } {
  const satirlar: string[] = [];
  const sec: SurecSecenekleri = {
    // Nöbet: koşu kesilirse (işçi ölür) ayrık gruptaki çocuk yetim kalmaz.
    bin: process.execPath, args: ['-e', sahipNobetiKodu() + kod], cwd: dizin, stdin: '', kaynakOrtam: { PATH: process.env['PATH'] },
    onSatir: s => satirlar.push(s), ...ek,
  };
  return { satirlar, sec };
}

function ilkSatirlaBaslat(sec: SurecSecenekleri) {
  const satir = Promise.withResolvers<string>();
  const surec = surecBaslat({ ...sec, onSatir: s => { sec.onSatir(s); satir.resolve(s); } });
  const hazir = Promise.race([satir.promise, surec.bitti.then(() => { throw new Error('Süreç ilk satırı yazmadan kapandı'); })]);
  return { surec, hazir };
}

function yokOldu(pid: number | undefined): void {
  expect(pid).toBeDefined();
  expect(() => process.kill(pid!, 0)).toThrow(/ESRCH/);
}

describe('süreç grubu', () => {
  it('satırları okur, prompt stdin’den gider ve argv’de görünmez', async () => {
    const senaryo = join(dizin, 's.jsonl');
    const stdinDosyasi = join(dizin, 'stdin');
    const argvDosyasi = join(dizin, 'argv');
    await writeFile(senaryo, ['{"t":"stdinOku"}', '{"t":"stdout","veri":"bir"}', '{"t":"stdout","veri":"iki"}', '{"t":"cikis","kod":0}'].join('\n'));
    const { satirlar, sec } = sahte(senaryo, { ortamEk: { SAHTE_STDIN_DOSYASI: stdinDosyasi, SAHTE_ARGV_DOSYASI: argvDosyasi } });
    const sonuc = await surecBaslat(sec).bitti;
    expect(sonuc).toMatchObject({ neden: 'cikti', kod: 0, sinyal: null });
    expect(satirlar).toEqual(['bir', 'iki']);
    expect(await readFile(stdinDosyasi, 'utf8')).toBe('görev metni');
    expect(await readFile(argvDosyasi, 'utf8')).not.toContain('görev metni');
  });

  it('çıkış kodunu ve stderr kuyruğunu verir', async () => {
    const { sec } = sahte(join(SENARYO_DIZINI, 'hata-cikisi.jsonl'));
    const sonuc = await surecBaslat(sec).bitti;
    expect(sonuc.neden).toBe('cikti');
    expect(sonuc.kod).not.toBe(0);
  });

  it('ortam temizdir: sağlayıcı anahtarları ve gizli değişkenler çocuğa geçmez', async () => {
    const senaryo = join(dizin, 's.jsonl');
    const envDosyasi = join(dizin, 'env');
    await writeFile(senaryo, '{"t":"cikis","kod":0}');
    const { sec } = sahte(senaryo, {
      kaynakOrtam: { PATH: process.env['PATH'], ANTHROPIC_API_KEY: 'x', DB_PASSWORD: 'x', OFIS_TOKEN: 'x', ALAKASIZ: 'x' },
      ortamEk: { SAHTE_ENV_DOSYASI: envDosyasi, CLAUDE_CONFIG_DIR: '/hesap' },
    });
    await surecBaslat(sec).bitti;
    const adlar = JSON.parse(await readFile(envDosyasi, 'utf8')) as string[];
    expect(adlar).toContain('CLAUDE_CONFIG_DIR');
    for (const yasak of ['ANTHROPIC_API_KEY', 'DB_PASSWORD', 'OFIS_TOKEN', 'ALAKASIZ']) expect(adlar).not.toContain(yasak);
  });

  it('uzun-surer: iptal SIGTERM ile bitirir, grupta süreç kalmaz', async () => {
    const { sec } = sahte(join(SENARYO_DIZINI, 'uzun-surer.jsonl'));
    const { surec, hazir } = ilkSatirlaBaslat(sec);
    expect(surec.pid).toBeGreaterThan(0);
    await hazir;
    expect(() => process.kill(-surec.pid!, 0)).not.toThrow();
    await surec.iptal();
    const sonuc = await surec.bitti;
    expect(sonuc.neden).toBe('iptal');
    expect(sonuc.kod).toBe(143);
    yokOldu(-surec.pid!);
    await surec.iptal(); // ikinci çağrı güvenli
  });

  it('iptal torun süreçleri de öldürür (aynı süreç grubu)', async () => {
    // Torun da nöbetli: koşu kesilirse lider çıkar, torun yetim kalmaz.
    const torunKodu = JSON.stringify(`${sahipNobetiKodu()}setInterval(()=>{},1000)`);
    const kod = `const c=require('child_process').spawn(process.execPath,['-e',${torunKodu}],{stdio:'ignore'});console.log(c.pid);setInterval(()=>{},1000)`;
    const { surec, hazir } = ilkSatirlaBaslat(node(kod).sec);
    const torun = Number(await hazir);
    expect(() => process.kill(torun, 0)).not.toThrow();
    await surec.iptal();
    yokOldu(-surec.pid!);
    yokOldu(torun);
  });

  it('SIGTERM’i yok sayan grup beklemeden sonra SIGKILL ile öldürülür', async () => {
    const kod = `
      process.on('SIGTERM', () => {});
      const c = require('node:child_process').spawn(process.execPath,
        ['-e', "${sahipNobetiKodu()}process.on('SIGTERM', () => {}); process.send('hazir'); setInterval(() => {}, 1000)"],
        { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      c.once('message', () => console.log(c.pid));
      setInterval(() => {}, 1000);
    `;
    const sec = node(kod, { iptalBeklemeMs: 300 }).sec;
    const { surec, hazir } = ilkSatirlaBaslat(sec);
    const torun = Number(await hazir);
    const gonder = vi.spyOn(process, 'kill');
    try {
      await surec.iptal();
      expect(await surec.bitti).toMatchObject({ neden: 'iptal', sinyal: 'SIGKILL' });
      expect(gonder.mock.calls.filter(([pid, sinyal]) => pid === -surec.pid! && sinyal !== 0))
        .toEqual([[-surec.pid!, 'SIGTERM'], [-surec.pid!, 'SIGKILL']]);
      yokOldu(-surec.pid!);
      yokOldu(torun);
    } finally {
      gonder.mockRestore();
    }
  });

  it('zaman aşımında grubu öldürür', async () => {
    const zamanAsimiMs = 400;
    const { sec } = sahte(join(SENARYO_DIZINI, 'uzun-surer.jsonl'), { zamanAsimiMs });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { surec, hazir } = ilkSatirlaBaslat(sec);
    try {
      await hazir;
      await vi.advanceTimersByTimeAsync(zamanAsimiMs);
      expect(await surec.bitti).toMatchObject({ neden: 'zamanAsimi', kod: 143 });
    } finally {
      vi.useRealTimers();
      await surec.iptal();
    }
    yokOldu(-surec.pid!);
  });

  it('onay beklerken zaman aşımı duraklar; son onay çözülünce kalan süre işler', async () => {
    const zamanAsimiMs = 400;
    const { sec } = sahte(join(SENARYO_DIZINI, 'uzun-surer.jsonl'), { zamanAsimiMs });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { surec, hazir } = ilkSatirlaBaslat(sec);
    let bitti = false;
    void surec.bitti.then(() => { bitti = true; });
    try {
      await hazir;
      surec.zamanAsimiBekle('git', true);
      await vi.advanceTimersByTimeAsync(zamanAsimiMs * 3);
      expect(bitti).toBe(false);
      surec.zamanAsimiBekle('git', false);
      await vi.advanceTimersByTimeAsync(zamanAsimiMs);
      expect(await surec.bitti).toMatchObject({ neden: 'zamanAsimi' });
    } finally {
      vi.useRealTimers();
      await surec.iptal();
    }
    yokOldu(-surec.pid!);
  });

  it('1 MB satır sınırı aşılınca süreci durdurur', async () => {
    const kod = "process.stdout.write('ok\\n' + 'x'.repeat(5000));setInterval(()=>{},1000)";
    const { satirlar, sec } = node(kod, { satirSiniri: 1024 });
    const surec = surecBaslat(sec);
    const sonuc = await surec.bitti;
    expect(sonuc.neden).toBe('satirSiniri');
    expect(sonuc.hata).toContain('sınırını aştı');
    expect(satirlar).toEqual(['ok']);
    await surec.iptal();
    yokOldu(-surec.pid!);
  });

  it('varsayılan sınır 1 MB: 1 MB’a sığan satır geçer', async () => {
    const kod = "process.stdout.write('y'.repeat(1000000)+'\\n')";
    const { satirlar, sec } = node(kod);
    const sonuc = await surecBaslat(sec).bitti;
    expect(sonuc.neden).toBe('cikti');
    expect(satirlar[0]?.length).toBe(1000000);
  });

  it('sonu newline’sız son satırı akış bitince verir', async () => {
    const { satirlar, sec } = node("process.stdout.write('a\\nyarim')");
    await surecBaslat(sec).bitti;
    expect(satirlar).toEqual(['a', 'yarim']);
  });

  it('başlatılamayan ikili baslatilamadi döner', async () => {
    const { sec } = node('');
    const sonuc = await surecBaslat({ ...sec, bin: '/yok/olmayan-ikili' }).bitti;
    expect(sonuc.neden).toBe('baslatilamadi');
    expect(sonuc.hata).toBeTruthy();
  });

  it('pid ve başlangıç zamanı kaydı geri çağrılır; pgid = pid', async () => {
    const kayit = Promise.withResolvers<SurecKaydi>();
    const { sec } = sahte(join(SENARYO_DIZINI, 'uzun-surer.jsonl'), { onBasla: kayit.resolve });
    const t0 = Date.now();
    const { surec, hazir } = ilkSatirlaBaslat(sec);
    const [bilgi] = await Promise.all([kayit.promise, hazir]);
    await surec.iptal();
    expect(bilgi).toMatchObject({ pid: surec.pid, pgid: surec.pid });
    expect(Math.abs(bilgi.baslangicMs - t0)).toBeLessThan(5000);
  });
});
