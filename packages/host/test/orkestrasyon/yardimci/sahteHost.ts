// Ayrı süreçte "host": sahte Codex koşusu başlatır, pid kaydı yazılınca {runId,pid} basar ve bekler
// (kill -9 testi). Kullanım: node --experimental-transform-types --conditions=@ofis/kaynak
//   --import ts-kanca.mjs sahteHost.ts <dizin> <db> <senaryo>
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CodexAdaptor } from '../../../src/adapters/codex/codexAdaptor.js';
import { SAHTE_CODEX } from '../../adapters/codex/yardimci.js';
import { kayit, kur, testDb } from '../yardimci.js';

const [dizin = '', dbYolu = '', senaryo = ''] = process.argv.slice(2);
// Sahip test işçisidir: bu host kill -9 ile kasıtlı ölse de sahte Codex işçi yaşadıkça bekler,
// işçi ölünce kendini kapatır (sahte.mjs nöbeti).
const sahip = process.ppid;
let grupPid: number | null = null;
// İşçi IPC'yi koparınca (test bitti ya da koşu kesildi) başlatılan AI grubunu öldür ve çık.
process.once('disconnect', () => {
  if (grupPid !== null && grupPid > 1) {
    try { process.kill(-grupPid, 'SIGKILL'); } catch { /* grup yok */ }
  }
  process.exit(0);
});
const codex = new CodexAdaptor({
  bin: SAHTE_CODEX, kosularDizini: join(dizin, 'veri', 'kosular'),
  kaynakOrtam: { PATH: process.env['PATH'] }, ekOrtam: { SAHTE_SENARYO: senaryo, SAHTE_SAHIP_PID: String(sahip) },
});
const k = await kur(dizin, kayit(codex), {}, undefined, testDb(dbYolu));
await k.servis.baslat();
const s = await k.servis.olustur({ calisanId: 'kukla', prompt: 'uzun görev' });
const pidDosyasi = join(dizin, 'veri', 'kosular', s.kosuId, 'pid.json');
const zamanlayici = setInterval(() => {
  const pid = k.db.get<{ pid: number | null; session_id: string | null }>('SELECT pid, session_id FROM run WHERE id = ?', s.kosuId);
  if (pid?.pid != null) grupPid = pid.pid;
  if (!existsSync(pidDosyasi) || pid?.pid == null || pid.session_id === null) return;
  clearInterval(zamanlayici);
  process.stdout.write(`${JSON.stringify({ runId: s.kosuId, pid: pid.pid })}\n`);
}, 20);
setInterval(() => undefined, 1_000);
