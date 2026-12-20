// M3 kabul 7: host kill -9 → açılışta koşu `interrupted`, bu ofisin doğrulanmış AI süreç grubu
// sonlandırılır, bekleyen onay `expired`; "devam ettir" aynı hesapla oturumdan sürer ve biter.
import { fork, type ChildProcess } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CodexAdaptor } from '../../src/adapters/codex/codexAdaptor.js';
import { fixtureSatirlari, SAHTE_CODEX, senaryoYaz } from '../adapters/codex/yardimci.js';
import { bekle, durum, geciciDizin, kayit, kur, testDb, type Kurulum } from './yardimci.js';

const KOK = fileURLToPath(new URL('../..', import.meta.url));
const KANCA = join(KOK, 'test', 'yardimci', 'ts-kanca.mjs');
const SAHTE_HOST = join(KOK, 'test', 'orkestrasyon', 'yardimci', 'sahteHost.ts');
const temizlik: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of temizlik.splice(0).reverse()) await f();
});

function hostBaslat(arg: string[]): Promise<{ cocuk: ChildProcess; runId: string; pid: number }> {
  const cocuk = fork(SAHTE_HOST, arg, {
    execArgv: ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', '--conditions=@ofis/kaynak', '--import', KANCA],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  // Temizlik hemen kaydedilir: host hiç hazır olmazsa (zaman aşımı) da süreç kalmaz.
  temizlik.push(() => { if (cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill('SIGKILL'); });
  return new Promise((coz, reddet) => {
    let cikti = '';
    let hata = '';
    cocuk.stderr?.on('data', (v: Buffer) => { hata += v.toString(); });
    cocuk.stdout?.on('data', (v: Buffer) => {
      cikti += v.toString();
      const satir = cikti.split('\n')[0];
      if (cikti.includes('\n') && satir) coz({ cocuk, ...(JSON.parse(satir) as { runId: string; pid: number }) });
    });
    cocuk.once('exit', (kod) => reddet(new Error(`sahte host çıktı (${kod}): ${hata}`)));
  });
}

function grupCanli(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function uzunSenaryo(dizin: string): Promise<string> {
  const uzun = join(dizin, 'uzun.jsonl');
  await writeFile(uzun, [
    { t: 'stdinOku' }, { t: 'stdout', veri: '{"type":"thread.started","thread_id":"oturum-kesik"}' },
    { t: 'stdout', veri: '{"type":"turn.started"}' }, { t: 'sinyalBekle' }, { t: 'sinyalCikis', kod: 143 },
  ].map((a) => JSON.stringify(a)).join('\n'));
  return uzun;
}

describe('sahte host sahibini kaybedince (test işçisi öldü)', () => {
  it('IPC kopunca sahte host ve başlattığı AI grubu kapanır; yetim kalmaz', async () => {
    const dizin = await geciciDizin();
    temizlik.push(() => rm(dizin, { recursive: true, force: true }));
    const dbYolu = join(dizin, 'ofis.db');
    testDb(dbYolu).kapat();
    const { cocuk, pid } = await hostBaslat([dizin, dbYolu, await uzunSenaryo(dizin)]);
    temizlik.push(() => { if (grupCanli(pid)) process.kill(-pid, 'SIGKILL'); });
    expect(grupCanli(pid)).toBe(true);
    const cikti = new Promise((r) => cocuk.once('exit', r));
    cocuk.disconnect();
    await cikti;
    await bekle(() => !grupCanli(pid), 3000);
  }, 20_000);
});

describe('kabul 7: host kill -9 → interrupted → devam', () => {
  it('yetim grup sonlandırılır, onay expired, kosu.devam aynı oturum ve hesapla biter', async () => {
    const dizin = await geciciDizin();
    temizlik.push(() => rm(dizin, { recursive: true, force: true }));
    const dbYolu = join(dizin, 'ofis.db');
    testDb(dbYolu).kapat();
    const { cocuk, runId, pid } = await hostBaslat([dizin, dbYolu, await uzunSenaryo(dizin)]);
    temizlik.push(() => { if (grupCanli(pid)) process.kill(-pid, 'SIGKILL'); });
    cocuk.kill('SIGKILL');
    await new Promise((r) => cocuk.once('exit', r));
    // AI süreci kendi grubunda: host ölünce yetim kalır.
    expect(grupCanli(pid)).toBe(true);

    const db = testDb(dbYolu);
    expect(durum(db, runId)).toBe('calisiyor');
    db.run(`INSERT INTO approval(id, run_id, kind, summary, input_json, status, requested_at)
      VALUES ('onay-1', ?, 'dis_eylem', 'push', '{}', 'bekliyor', 1)`, runId);

    const argv = join(dizin, 'argv.json');
    const devam = await senaryoYaz(dizin, 'devam', await fixtureSatirlari('01-kisa-yanit.jsonl'));
    const codex = new CodexAdaptor({
      bin: SAHTE_CODEX, kosularDizini: join(dizin, 'veri', 'kosular'),
      kaynakOrtam: { PATH: process.env['PATH'] }, ekOrtam: { SAHTE_SENARYO: devam, SAHTE_ARGV_DOSYASI: argv },
    });
    const k: Kurulum = await kur(dizin, kayit(codex), { grupSonlandirma: { beklemeMs: 2000 } }, undefined, db);
    temizlik.push(async () => { await k.servis.durdur(); k.yazici.kapat(); db.kapat(); });

    // Senkron kurtarma: RPC'lerden önce.
    expect(k.servis.kesilenSayisi).toBe(1);
    expect(durum(db, runId)).toBe('interrupted');
    expect(db.get('SELECT status FROM approval WHERE id = ?', 'onay-1')).toEqual({ status: 'expired' });
    await k.servis.baslat();
    await bekle(() => !grupCanli(pid), 8000);

    const d = await k.servis.kosuDevam({ kosuId: runId });
    expect(d.oncekiKosuId).toBe(runId);
    await bekle(() => durum(db, d.kosuId) === 'bitti', 10_000);
    const yeni = db.get<{ attempt: number; account_id: string; session_id: string; config_hash: string }>(
      'SELECT attempt, account_id, session_id, config_hash FROM run WHERE id = ?', d.kosuId)!;
    const eski = db.get<{ config_hash: string }>('SELECT config_hash FROM run WHERE id = ?', runId)!;
    expect(yeni).toMatchObject({ attempt: 2, account_id: 'codex-ana' });
    expect(yeni.config_hash).toBe(eski.config_hash);
    const args = JSON.parse(await readFile(argv, 'utf8')) as string[];
    expect(args.slice(0, 3)).toEqual(['exec', 'resume', 'oturum-kesik']);
    expect(k.olaylar().some((o) => o.type === 'adim.hata' && o.payload.includes('"interrupted"'))).toBe(true);
    expect(db.get('SELECT status FROM task WHERE id = (SELECT task_id FROM step WHERE id = (SELECT step_id FROM run WHERE id = ?))', runId))
      .toEqual({ status: 'bitti' });
  }, 40_000);
});
