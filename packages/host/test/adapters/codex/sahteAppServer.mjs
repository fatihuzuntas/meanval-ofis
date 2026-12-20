// Test içi sahte `codex app-server` (stdio JSON-RPC). Ağ ve gerçek sağlayıcı yok.
// SAHTE_KOTA_KAYDI: spike kaydı (fixtures/providers/codex/09|10-*.json); yanıtlar yönteme göre oradan.
// SAHTE_KOTA_GUNLUGU: alınan yöntemler, argv, pid ve CODEX_HOME bu dosyaya JSON olarak yazılır.
// SAHTE_KOTA_MOD=sessiz: hiç yanıt vermez (zaman aşımı testi).
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setInterval } from 'node:timers';

const argv = process.argv.slice(2);
const gunluk = { pid: process.pid, argv, codexHome: process.env.CODEX_HOME ?? null, yontemler: [] };
function gunlukYaz() {
  if (process.env.SAHTE_KOTA_GUNLUGU) writeFileSync(process.env.SAHTE_KOTA_GUNLUGU, JSON.stringify(gunluk));
}
gunlukYaz();
if (argv[0] !== 'app-server') {
  process.stderr.write('sahte: yalnız app-server\n');
  process.exit(64);
}
const kayit = JSON.parse(readFileSync(String(process.env.SAHTE_KOTA_KAYDI), 'utf8'));
/** @type {Map<string, Record<string, unknown>>} */
const yanitlar = new Map();
for (const adim of kayit.adimlar) if (!yanitlar.has(adim.yontem)) yanitlar.set(adim.yontem, adim.yanit);
const sessiz = process.env.SAHTE_KOTA_MOD === 'sessiz';

function yaz(m) {
  process.stdout.write(`${JSON.stringify(m)}\n`);
}

createInterface({ input: process.stdin }).on('line', satir => {
  let m;
  try { m = JSON.parse(satir); } catch { return; }
  gunluk.yontemler.push(m.method);
  gunlukYaz();
  if (sessiz && m.method === 'initialize') yaz({ method: 'sahte/initializeAlindi' });
  if (sessiz || m.id === undefined) return;
  const y = yanitlar.get(m.method);
  // Gerçek sunucu gibi okuma sırasında bildirim de gelir; istemci yok saymalı.
  yaz({ method: 'remoteControl/status/changed', params: {} });
  if (y === undefined) yaz({ id: m.id, error: { code: -32601, message: `yöntem yok: ${m.method}` } });
  else yaz({ ...y, id: m.id });
});
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
// Sahip nöbeti: ebeveyn (kota okuyan süreç) ölünce ya da başlarken zaten yoksa yetim kalma.
const ilkEbeveyn = process.ppid;
setInterval(() => { if (process.ppid !== ilkEbeveyn || ilkEbeveyn === 1) process.exit(129); }, 200).unref();
