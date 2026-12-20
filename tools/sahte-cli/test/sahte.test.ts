import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const kok = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(kok, 'bin');
const dizinler: string[] = [];
async function dizin(): Promise<string> {
  const yol = await mkdtemp(join(tmpdir(), 'sahte-cli-'));
  dizinler.push(yol);
  return yol;
}
async function senaryo(yol: string, adimlar: unknown[]): Promise<string> {
  const dosya = join(yol, 'senaryo.jsonl');
  await writeFile(dosya, adimlar.map((adim) => JSON.stringify(adim)).join('\n'));
  return dosya;
}
function baslat(ad: string, dosya: string, ortam: NodeJS.ProcessEnv = {}, cwd?: string): ChildProcessWithoutNullStreams {
  return spawn(join(bin, ad), ['exec', '--json', 'iki sözcük'], {
    cwd, env: { ...process.env, SAHTE_SENARYO: dosya, ...ortam },
  });
}
function bitis(cocuk: ChildProcessWithoutNullStreams): Promise<{ kod: number | null; sinyal: NodeJS.Signals | null; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  cocuk.stdout.setEncoding('utf8').on('data', (veri: string) => { stdout += veri; });
  cocuk.stderr.setEncoding('utf8').on('data', (veri: string) => { stderr += veri; });
  return new Promise((tamamla, reddet) => {
    cocuk.on('error', reddet);
    cocuk.on('close', (kod, sinyal) => tamamla({ kod, sinyal, stdout, stderr }));
  });
}
afterEach(async () => { await Promise.all(dizinler.splice(0).map((yol) => rm(yol, { recursive: true, force: true }))); });

function canli(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
/** Ara süreç sahte CLI'yi ayrı süreç grubunda başlatır ve pid'ini basar; test ara süreci öldürerek "sahip ölümü"nü taklit eder. */
async function aradanBaslat(dosya: string, ortam: NodeJS.ProcessEnv = {}): Promise<{ ara: ChildProcess; pid: number }> {
  const kod = "const c=require('node:child_process').spawn(process.argv[1],['exec'],{detached:true,stdio:'ignore',env:JSON.parse(process.argv[2])});"
    + 'c.once("spawn",()=>console.log(c.pid));setInterval(()=>{},1000)';
  const ara = spawn(process.execPath, ['-e', kod, join(bin, 'codex'), JSON.stringify({ ...process.env, SAHTE_SENARYO: dosya, ...ortam })], { stdio: ['ignore', 'pipe', 'ignore'] });
  const [veri] = (await once(ara.stdout, 'data')) as [Buffer];
  return { ara, pid: Number(veri.toString().trim()) };
}

describe('sahte CLI', () => {
  it('stdout sırasını ve adım gecikmesini korur', async () => {
    const yol = await dizin();
    // Aralık alıcıda ölçülür: yükte ilk parçanın teslimi gecikip aralığı daraltabiliyordu (120 → 86 ms).
    // Gecikme büyütülür, alt sınır ondan 100 ms pay bırakır; gecikmesiz yazımda aralık ~0 ms kalır.
    const dosya = await senaryo(yol, [{ t: 'stdout', veri: 'ilk' }, { t: 'stdout', veri: 'son', gecikmeMs: 300 }, { t: 'cikis', kod: 0 }]);
    const cocuk = baslat('claude', dosya);
    const zamanlar: number[] = [];
    cocuk.stdout.on('data', () => zamanlar.push(Date.now()));
    const sonuc = await bitis(cocuk);
    expect(sonuc).toMatchObject({ kod: 0, stdout: 'ilk\nson\n', stderr: '' });
    expect(zamanlar).toHaveLength(2);
    expect(zamanlar[1]! - zamanlar[0]!).toBeGreaterThanOrEqual(200);
  });

  it('stdin, argv ve yalnız ortam anahtarlarını kaydeder; cwd içinde dosya yazar', async () => {
    const yol = await dizin();
    const dosya = await senaryo(yol, [{ t: 'stdinOku' }, { t: 'dosyaYaz', yol: 'cikti.txt', icerik: 'tamam' }, { t: 'cikis', kod: 0 }]);
    const stdin = join(yol, 'stdin'); const argv = join(yol, 'argv'); const env = join(yol, 'env');
    const cocuk = baslat('codex', dosya, { SAHTE_STDIN_DOSYASI: stdin, SAHTE_ARGV_DOSYASI: argv, SAHTE_ENV_DOSYASI: env, OZEL_ANAHTAR: 'gizli-deger-123' }, yol);
    const sonuc = bitis(cocuk);
    cocuk.stdin.end('merhaba\nikinci satır');
    expect((await sonuc).kod).toBe(0);
    expect(await readFile(stdin, 'utf8')).toBe('merhaba\nikinci satır');
    expect(JSON.parse(await readFile(argv, 'utf8'))).toEqual(['exec', '--json', 'iki sözcük']);
    const ortam = await readFile(env, 'utf8');
    expect(JSON.parse(ortam)).toContain('OZEL_ANAHTAR');
    expect(ortam).not.toContain('gizli-deger-123');
    expect(await readFile(join(yol, 'cikti.txt'), 'utf8')).toBe('tamam');
  });

  it('kanaryayı çocukta değerleri yazmadan inceler', async () => {
    const yol = await dizin();
    const dosya = await senaryo(yol, [{ t: 'stdinOku' }, { t: 'cikis', kod: 0 }]);
    const sonucDosyasi = join(yol, 'kanarya.json');
    const cocuk = baslat('codex', dosya, { SAHTE_KANARYA: 'sentetik-kanarya', SAHTE_KANARYA_DOSYASI: sonucDosyasi, GIZLI: 'sentetik-kanarya' });
    const sonuc = bitis(cocuk);
    cocuk.stdin.end('sentetik-kanarya');
    expect((await sonuc).kod).toBe(0);
    const metin = await readFile(sonucDosyasi, 'utf8');
    expect(JSON.parse(metin)).toEqual({ argv: false, stdin: true, env: true });
    expect(metin).not.toContain('sentetik-kanarya');
  });

  it('argv içindeki kanaryayı da yalnız sonuç olarak kaydeder', async () => {
    const yol = await dizin();
    const dosya = await senaryo(yol, [{ t: 'cikis', kod: 0 }]);
    const sonucDosyasi = join(yol, 'kanarya');
    const cocuk = spawn(join(bin, 'claude'), ['sentetik-kanarya'], {
      env: { PATH: process.env.PATH, SAHTE_SENARYO: dosya, SAHTE_KANARYA: 'sentetik-kanarya', SAHTE_KANARYA_DOSYASI: sonucDosyasi },
    });
    expect((await bitis(cocuk)).kod).toBe(0);
    expect(JSON.parse(await readFile(sonucDosyasi, 'utf8'))).toEqual({ argv: true, stdin: false, env: false });
  });

  it('SIGTERM sonrasında belirtilen kodla çıkar', async () => {
    const cocuk = baslat('agy', resolve(kok, 'senaryolar/uzun-surer.jsonl'));
    const sonuc = bitis(cocuk);
    await new Promise<void>((tamamla, reddet) => {
      cocuk.stdout.once('data', () => { cocuk.kill('SIGTERM'); tamamla(); });
      cocuk.once('error', reddet);
    });
    expect(await sonuc).toMatchObject({ kod: 143, sinyal: null, stdout: 'sentetik: sinyal bekleniyor\n' });
  });

  it('sahibi (ebeveyni) ölen sahte süreç kendini kapatır; yetim kalmaz', async () => {
    const { ara, pid } = await aradanBaslat(resolve(kok, 'senaryolar/uzun-surer.jsonl'));
    try {
      expect(canli(pid)).toBe(true);
      ara.kill('SIGKILL');
      await expect.poll(() => canli(pid), { timeout: 3000, interval: 50 }).toBe(false);
    } finally {
      ara.kill('SIGKILL');
      if (canli(pid)) process.kill(pid, 'SIGKILL');
    }
  });

  it('SAHTE_SAHIP_PID canlıyken ara ebeveyn ölse de yaşar (kasıtlı yetim testi için)', async () => {
    const { ara, pid } = await aradanBaslat(resolve(kok, 'senaryolar/uzun-surer.jsonl'), { SAHTE_SAHIP_PID: String(process.pid) });
    try {
      ara.kill('SIGKILL');
      await once(ara, 'exit');
      await new Promise((tamamla) => setTimeout(tamamla, 800));
      expect(canli(pid)).toBe(true);
    } finally {
      ara.kill('SIGKILL');
      if (canli(pid)) process.kill(pid, 'SIGKILL');
    }
  });

  it('hata çıkış kodunu ve stderr çıktısını iletir', async () => {
    const sonuc = await bitis(baslat('codex', resolve(kok, 'senaryolar/hata-cikisi.jsonl')));
    expect(sonuc).toMatchObject({ kod: 1, stderr: 'sentetik: sağlayıcı hatası\n' });
  });

  it('bozuk veya geçersiz senaryoyu 70 koduyla reddeder', async () => {
    const yol = await dizin();
    const dosya = join(yol, 'bozuk.jsonl');
    for (const icerik of ['{bozuk', '{"t":"bekle","ms":-1}', '{"t":"dosyaYaz","yol":"../dis","icerik":"x"}']) {
      await writeFile(dosya, icerik);
      const sonuc = await bitis(baslat('agy', dosya));
      expect(sonuc.kod).toBe(70);
      expect(sonuc.stderr).toMatch(/Hatalı senaryo: 1\. satır/);
    }
  });

  it('bekle adımını uygular ve sentetik sağlayıcı örneklerini oynatır', async () => {
    const yol = await dizin();
    const dosya = await senaryo(yol, [{ t: 'bekle', ms: 30 }, { t: 'cikis', kod: 7 }]);
    expect((await bitis(baslat('claude', dosya))).kod).toBe(7);
    for (const ad of ['claude', 'codex', 'agy']) {
      const sonuc = await bitis(baslat(ad, resolve(kok, `senaryolar/${ad}-basit.jsonl`)));
      expect(sonuc.kod).toBe(0);
      // agy gerçek biçimi `event` alanını kullanır (fixtures/providers/agy); diğerleri `type`.
      const tur = ad === 'agy' ? 'event' : 'type';
      expect(sonuc.stdout.trim().split('\n').every((satir) => typeof JSON.parse(satir)[tur] === 'string')).toBe(true);
    }
  });
});
