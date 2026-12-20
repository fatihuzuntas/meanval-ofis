// Kukla "vite" sunucusu: bağımlılıksız node http. PORT ya da --port ile dinler, log'a sayaç yazar
// ve aynı süreç grubunda bir alt süreç başlatır (durdurunca grupta süreç kalmamalı).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setInterval } from 'node:timers';

const i = process.argv.indexOf('--port');
const port = Number(i > 0 ? process.argv[i + 1] : process.env.PORT ?? 5173);

// Sahip nöbeti (yalnız test kopyası): kuklaKopyala `.kukla-sahip`e test işçisinin pid'ini yazar.
// İşçi ölünce (kesilen test koşusu) kukla, torunuyla birlikte kapanır; kasıtlı host ölümü buna dokunmaz.
let sahip = 0;
try { sahip = Number(readFileSync('.kukla-sahip', 'utf8')) || 0; } catch { /* sahipsiz: nöbet yok */ }
// Torun da sahibi izler: kukla tek başına SIGKILL yerse torun yetim kalmaz.
const torunNobeti = sahip > 1
  ? `setInterval(()=>{try{process.kill(${sahip},0)}catch(e){if(e.code==='ESRCH')process.exit(129)}},200).unref();`
  : '';
const cocuk = spawn(process.execPath, ['-e', `${torunNobeti}setInterval(() => {}, 1000)`], { stdio: 'ignore' });
if (sahip > 1) {
  setInterval(() => {
    try { process.kill(sahip, 0); } catch (e) {
      if (e.code !== 'ESRCH') return;
      cocuk.kill('SIGKILL');
      process.exit(129);
    }
  }, 200).unref();
}
const sunucu = createServer((_istek, yanit) => {
  yanit.writeHead(200, { 'content-type': 'text/plain' });
  yanit.end('kukla vite\n');
});
sunucu.listen(port, 'localhost', () => console.log(`hazir http://localhost:${port}/`));
let tik = 0;
setInterval(() => console.log(`tik ${tik++}`), 100);
