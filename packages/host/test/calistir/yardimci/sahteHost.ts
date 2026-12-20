// Ayrı süreçte "host": kukla uygulamayı başlatır, procId'yi yazar ve bekler (kill -9 testi için).
// Kullanım: node --experimental-transform-types --conditions=@ofis/kaynak --import ts-kanca.mjs sahteHost.ts <veri> <db> <kök> <taban>
import { dbKur, proje, servisKur } from '../yardimci.js';

const [veri = '', dbYolu = '', kok = '', taban = '0'] = process.argv.slice(2);
let grupPid: number | null = null;
// Test işçisi IPC'yi koparınca (test bitti ya da koşu kesildi) uygulama grubunu öldür ve çık; yetim kalmasın.
// Kasıtlı kill -9 bu yolu çalıştırmaz: uygulama yaşar, yeni host sahiplenir.
process.once('disconnect', () => {
  if (grupPid !== null && grupPid > 1) {
    try { process.kill(-grupPid, 'SIGKILL'); } catch { /* grup yok */ }
  }
  process.exit(0);
});
const db = dbKur(dbYolu);
const { servis } = servisKur(db, veri, { kukla: proje(kok, Number(taban)) });
const d = await servis.baslat('kukla', 'dev');
grupPid = db.get<{ pgid: number | null }>('SELECT pgid FROM proc WHERE id = ?', d.procId)?.pgid ?? null;
process.stdout.write(`${JSON.stringify({ procId: d.procId })}\n`);
setInterval(() => undefined, 1_000);
