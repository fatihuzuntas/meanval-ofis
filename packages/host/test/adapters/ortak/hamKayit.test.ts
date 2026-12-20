import { mkdtemp, readFile, rm, stat, writeFile, chmod, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HamKayit } from '../../../src/adapters/ortak/hamKayit.js';

const SIR = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ';
let kok: string;
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'ham-kayit-')); });
afterEach(async () => { await rm(kok, { recursive: true, force: true }); });

async function satirlar(yol: string): Promise<Array<{ ts: number; k: string; v: unknown }>> {
  return (await readFile(yol, 'utf8')).trim().split('\n').map(s => JSON.parse(s) as { ts: number; k: string; v: unknown });
}

describe('ham kayıt', () => {
  it('dosyayı 0600, dizini 0700 açar; eklemeyle sırayla yazar', async () => {
    const k = await HamKayit.ac(join(kok, 'kosular'), 'run-1', () => 7);
    await Promise.all([k.yaz('{"a":1}'), k.yaz('düz metin', 'stderr'), k.yaz('{"a":2}')]);
    await k.kapat();
    expect((await stat(k.yol)).mode & 0o777).toBe(0o600);
    expect((await stat(join(kok, 'kosular', 'run-1'))).mode & 0o777).toBe(0o700);
    expect(await satirlar(k.yol)).toEqual([
      { ts: 7, k: 'stdout', v: { a: 1 } }, { ts: 7, k: 'stderr', v: 'düz metin' }, { ts: 7, k: 'stdout', v: { a: 2 } },
    ]);
    // Yeniden açınca ekler (üzerine yazmaz).
    const k2 = await HamKayit.ac(join(kok, 'kosular'), 'run-1');
    await k2.yaz('{"a":3}');
    await k2.kapat();
    expect(await satirlar(k.yol)).toHaveLength(4);
  });
  it('önceden geniş izinli dosyayı 0600e daraltır', async () => {
    const dizin = join(kok, 'kosular', 'run-2');
    await mkdir(dizin, { recursive: true });
    await writeFile(join(dizin, 'raw.jsonl'), '');
    await chmod(join(dizin, 'raw.jsonl'), 0o644);
    const k = await HamKayit.ac(join(kok, 'kosular'), 'run-2');
    await k.kapat();
    expect((await stat(k.yol)).mode & 0o777).toBe(0o600);
  });
  it('ham dosya ile koşu ve kök dizinin sembolik bağlarını izlemez', async () => {
    const hedef = join(kok, 'hedef');
    const kosular = join(kok, 'kosular');
    await mkdir(join(kosular, 'run-1'), { recursive: true });
    await mkdir(hedef, { mode: 0o755 });
    await chmod(hedef, 0o755);
    const hedefDosya = join(hedef, 'dosya');
    await writeFile(hedefDosya, 'hedef', { mode: 0o644 });
    await chmod(hedefDosya, 0o644);
    await symlink(hedefDosya, join(kosular, 'run-1', 'raw.jsonl'));
    await symlink(hedef, join(kosular, 'run-2'));
    await symlink(hedef, join(kok, 'bagli-kok'));
    for (const [kokDizin, runId] of [[kosular, 'run-1'], [kosular, 'run-2'], [join(kok, 'bagli-kok'), 'run-3']] as const) {
      await expect(HamKayit.ac(kokDizin, runId).then(k => k.kapat())).rejects.toThrow();
    }
    expect(await readFile(hedefDosya, 'utf8')).toBe('hedef');
    expect((await stat(hedefDosya)).mode & 0o777).toBe(0o644);
    expect((await stat(hedef)).mode & 0o777).toBe(0o755);
  });
  it('JSON ve düz metindeki sırları redakte eder', async () => {
    const k = await HamKayit.ac(kok, 'run-3');
    await k.yaz(JSON.stringify({ type: 'text', text: `x ${SIR}`, nested: { token: 'cok-gizli-deger-123456' } }));
    await k.yaz(`ham log ${SIR}`, 'stderr');
    await k.kapat();
    const ham = await readFile(k.yol, 'utf8');
    expect(ham).not.toContain(SIR);
    expect(ham).not.toContain('cok-gizli-deger-123456');
    expect(ham.trim().split('\n')).toHaveLength(2);
  });
  it('kişisel sınıflı içeriği hiç yazmaz', async () => {
    const k = await HamKayit.ac(kok, 'run-4');
    await k.yaz(JSON.stringify({ ilac: { sinif: 'saglik', ad: 'GIZLI-ILAC-ADI' } }));
    await k.yaz(JSON.stringify({ not: { sinif: 'is', ad: 'is-notu' } }));
    await k.kapat();
    const ham = await readFile(k.yol, 'utf8');
    expect(ham).not.toContain('GIZLI-ILAC-ADI');
    expect(ham).toContain('kisiselIcerikAtlandi');
    expect(ham).toContain('is-notu');
  });
  it('yol kaçışlı runId reddedilir; kapalı kayda yazılamaz', async () => {
    await expect(HamKayit.ac(kok, '../kacis')).rejects.toThrow();
    await expect(HamKayit.ac(kok, 'a/b')).rejects.toThrow();
    const k = await HamKayit.ac(kok, 'run-5');
    await k.kapat();
    await expect(k.yaz('{}')).rejects.toThrow();
    await k.kapat();
  });
});
