// Gerçek Codex taşıyıcısı + sahte CLI (tools/sahte-cli) ile orkestrasyon sözleşmesi:
// bozuk JSONL, akış ortası çıkış, turn.failed (M3 kabul 13); takılan koşu zaman aşımında öldürülür ve
// prompt ps çıktısında görünmez (kabul 14); limit → aynı hesapta bekler (kabul 18). Ağ/gerçek sağlayıcı yok.
import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodexAdaptor } from '../../src/adapters/codex/codexAdaptor.js';
import { fixtureSatirlari, SAHTE_CODEX, senaryoYaz } from '../adapters/codex/yardimci.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, type Kurulum } from './yardimci.js';

const exec = promisify(execFile);
let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

function codex(senaryo: string, stdinDosyasi = join(dizin, 'stdin.txt')): CodexAdaptor {
  return new CodexAdaptor({
    bin: SAHTE_CODEX, kosularDizini: join(dizin, 'veri', 'kosular'), iptalBeklemeMs: 500,
    kaynakOrtam: { PATH: process.env['PATH'] },
    ekOrtam: { SAHTE_SENARYO: senaryo, SAHTE_STDIN_DOSYASI: stdinDosyasi },
  });
}

async function kosuBitir(senaryo: string, zamanAsimiDk?: number): Promise<{ id: string; gorevId: string; son: string }> {
  const veri = await ofisYaml(dizin);
  const sorumlu = veri.projeler?.['kukla']?.sorumlu;
  // Şema tam dakika ister; test sözleşmesi için alt dakika süre doğrudan verilir.
  if (sorumlu !== undefined && zamanAsimiDk !== undefined) sorumlu.zamanAsimiDk = zamanAsimiDk;
  k = await kur(dizin, kayit(codex(senaryo)), {}, veri);
  await k.servis.baslat();
  const s = await k.servis.olustur({ calisanId: 'kukla', prompt: 'görev metni' });
  await bekle(() => !['kuyrukta', 'basliyor', 'calisiyor'].includes(durum(k!.db, s.kosuId) ?? ''), 15_000);
  return { id: s.kosuId, gorevId: s.gorevId, son: durum(k.db, s.kosuId) ?? '' };
}

async function raporu(id: string): Promise<string> {
  const yol = k!.db.get<{ report_path: string | null }>('SELECT report_path FROM run WHERE id = ?', id)?.report_path;
  return yol ? readFile(yol, 'utf8') : '';
}

describe('kabul 13: sahte CLI sözleşmesi', () => {
  it('başarılı akış: bitti, token/rapor, raw.jsonl CLI satırlarıyla', async () => {
    const r = await kosuBitir(await senaryoYaz(dizin, 'basit', await fixtureSatirlari('01-kisa-yanit.jsonl')));
    expect(r.son).toBe('bitti');
    expect(k!.db.get('SELECT tok_in IS NOT NULL AS t, session_id IS NOT NULL AS s FROM run WHERE id = ?', r.id)).toEqual({ t: 1, s: 1 });
    expect(await readFile(join(dizin, 'veri', 'kosular', r.id, 'raw.jsonl'), 'utf8')).toContain('thread.started');
  });

  it('bozuk JSONL satırı koşuyu düşürmez; olay tablosuna geçersiz olay girmez', async () => {
    const satirlar = await fixtureSatirlari('01-kisa-yanit.jsonl');
    const r = await kosuBitir(await senaryoYaz(dizin, 'bozuk', [satirlar[0] ?? '', '{"type":"item.completed","item":', 'düz metin', ...satirlar.slice(1)]));
    expect(r.son).toBe('bitti');
    for (const o of k!.olaylar()) expect(() => JSON.parse(o.payload) as unknown).not.toThrow();
  });

  it('akış ortası çıkış (tur tamamlanmadan) → hata, rapor yazılır', async () => {
    const r = await kosuBitir(await senaryoYaz(dizin, 'yarim', await fixtureSatirlari('12-sigterm-yarim-kalan-akis.jsonl')));
    expect(r.son).toBe('hata');
    expect(await raporu(r.id)).toContain('Sonuç: hata');
    expect(k!.db.get('SELECT status FROM task WHERE id = ?', r.gorevId)).toEqual({ status: 'hata' });
  });

  it('turn.failed + çıkış 1 → hata; görev devam ettirilebilir', async () => {
    const r = await kosuBitir(await senaryoYaz(dizin, 'failed', await fixtureSatirlari('11-hata-gecersiz-model.jsonl'), { t: 'cikis', kod: 1 }));
    expect(r.son).toBe('hata');
    expect(k!.olaylar().some((o) => o.type === 'error')).toBe(true);
    expect(await raporu(r.id)).toContain('Hata:');
  });

  it('kabul 18: limit hatası → limit_bekliyor, hesap limitli, başka hesaba geçilmez', async () => {
    const m = "You've hit your usage limit.";
    const r = await kosuBitir(await senaryoYaz(dizin, 'limit', [
      '{"type":"thread.started","thread_id":"t-limit"}', JSON.stringify({ type: 'error', message: m }),
      JSON.stringify({ type: 'turn.failed', error: { message: m } }),
    ], { t: 'cikis', kod: 1 }));
    expect(r.son).toBe('limit_bekliyor');
    expect(k!.servis.kota.uygunMu('codex-ana')).toBe(false);
    expect(k!.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM run')?.n).toBe(1);
  });
});

describe('kabul 14: takılan koşu', () => {
  it('zaman aşımında süreç grubu öldürülür; prompt ps çıktısında görünmez (stdin)', async () => {
    const isaret = `GIZLI-PROMPT-${process.pid}`;
    const senaryo = join(dizin, 'takilan.jsonl');
    await writeFile(senaryo, [
      { t: 'stdinOku' }, { t: 'stdout', veri: '{"type":"thread.started","thread_id":"t-takilan"}' },
      { t: 'stdout', veri: '{"type":"turn.started"}' }, { t: 'sinyalBekle' }, { t: 'sinyalCikis', kod: 143 },
    ].map((a) => JSON.stringify(a)).join('\n'));
    const veri = await ofisYaml(dizin);
    const sorumlu = veri.projeler?.['kukla']?.sorumlu;
    if (sorumlu !== undefined) sorumlu.zamanAsimiDk = 0.02; // 1,2 sn
    const stdin = join(dizin, 'stdin.txt');
    k = await kur(dizin, kayit(codex(senaryo, stdin)), {}, veri);
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'kukla', prompt: `görev ${isaret}` });
    await bekle(() => (k!.db.get<{ pid: number | null }>('SELECT pid FROM run WHERE id = ?', s.kosuId)?.pid ?? null) !== null);
    const pid = k.db.get<{ pid: number }>('SELECT pid FROM run WHERE id = ?', s.kosuId)!.pid;
    const { stdout } = await exec('/bin/ps', ['-axww', '-o', 'pid=,command='], { maxBuffer: 64 * 1024 * 1024 });
    expect(stdout).toContain(String(pid));
    expect(stdout).not.toContain(isaret);
    await bekle(() => durum(k!.db, s.kosuId) === 'hata', 15_000);
    expect(await readFile(stdin, 'utf8')).toContain(isaret); // prompt yalnız stdin'den gitti
    expect(() => process.kill(-pid, 0)).toThrow();
    const hata = k.olaylar().find((o) => o.type === 'adim.hata');
    expect(JSON.parse(hata!.payload)).toMatchObject({ neden: 'zamanAsimi' });
  });
});
