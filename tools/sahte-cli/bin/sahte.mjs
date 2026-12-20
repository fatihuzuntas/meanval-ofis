// @ts-check
import { readFile, writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { isAbsolute, relative, resolve } from 'node:path';
import { setInterval, clearInterval } from 'node:timers';
import { setTimeout as bekle } from 'node:timers/promises';

/** @typedef {{t: 'stdout'|'stderr', veri: string, gecikmeMs?: number} | {t: 'stdinOku'|'sinyalBekle'} | {t: 'bekle', ms: number} | {t: 'dosyaYaz', yol: string, icerik: string} | {t: 'cikis'|'sinyalCikis', kod: number}} Adim */

/** @param {unknown} deger @returns {deger is Record<string, unknown>} */
function nesne(deger) {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}
/** @param {unknown} n @returns {n is number} */
function sure(n) { return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 2147483647; }
/** @param {unknown} n @returns {n is number} */
function kod(n) { return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 255; }
/** @param {unknown} deger @returns {deger is Adim} */
function gecerli(deger) {
  if (!nesne(deger)) return false;
  switch (deger.t) {
    case 'stdout': case 'stderr': return typeof deger.veri === 'string' && (deger.gecikmeMs === undefined || sure(deger.gecikmeMs));
    case 'stdinOku': case 'sinyalBekle': return true;
    case 'bekle': return sure(deger.ms);
    case 'dosyaYaz': return typeof deger.yol === 'string' && deger.yol.length > 0 && typeof deger.icerik === 'string' && !isAbsolute(deger.yol) && !relative(process.cwd(), resolve(deger.yol)).startsWith('..');
    case 'cikis': case 'sinyalCikis': return kod(deger.kod);
    default: return false;
  }
}

// Sahip nöbeti: test süreci (ya da SAHTE_SAHIP_PID) ölünce sahte süreç yetim kalmaz, kendini kapatır.
// SAHTE_SAHIP_PID yoksa sahip ilk ebeveyndir; ebeveyn değişirse ya da başlarken zaten ölmüşse (ppid=1) çıkılır.
const sahipPid = Number(process.env.SAHTE_SAHIP_PID) || 0;
const ilkEbeveyn = process.ppid;
/** @param {number} pid */
function yasiyor(pid) {
  try { process.kill(pid, 0); return true; } catch (hata) { return !(hata instanceof Error && 'code' in hata && hata.code === 'ESRCH'); }
}
setInterval(() => {
  if (sahipPid > 0 ? !yasiyor(sahipPid) : process.ppid !== ilkEbeveyn || ilkEbeveyn === 1) process.exit(129);
}, 200).unref();

async function calistir() {
  const [ad, ...argv] = process.argv.slice(2);
  if (!ad || !['claude', 'codex', 'agy'].includes(ad)) throw new Error('sağlayıcı claude, codex veya agy olmalı');
  const yol = process.env.SAHTE_SENARYO;
  if (!yol) throw new Error('SAHTE_SENARYO belirtilmedi');
  const satirlar = (await readFile(yol, 'utf8')).split(/\r?\n/);
  /** @type {Adim[]} */
  const adimlar = [];
  for (const [i, satir] of satirlar.entries()) {
    if (!satir.trim()) continue;
    /** @type {unknown} */
    let adim;
    try { adim = JSON.parse(satir); } catch { throw new Error(`${i + 1}. satır geçerli JSON değil`); }
    if (!gecerli(adim)) throw new Error(`${i + 1}. satır geçersiz senaryo adımı`);
    adimlar.push(adim);
  }
  if (!adimlar.length) throw new Error('senaryo boş');
  const sinyalKurallari = adimlar.filter((adim) => adim.t === 'sinyalCikis');
  if (sinyalKurallari.length > 1) throw new Error('birden fazla sinyalCikis kuralı');
  if (process.env.SAHTE_ARGV_DOSYASI) await writeFile(process.env.SAHTE_ARGV_DOSYASI, JSON.stringify(argv));
  if (process.env.SAHTE_ENV_DOSYASI) await writeFile(process.env.SAHTE_ENV_DOSYASI, JSON.stringify(Object.keys(process.env).sort()));
  const kanarya = process.env.SAHTE_KANARYA;
  const kanaryaSonucu = { argv: Boolean(kanarya && argv.some((deger) => deger.includes(kanarya))), stdin: false, env: Boolean(kanarya && Object.entries(process.env).some(([ad, deger]) => ad !== 'SAHTE_KANARYA' && deger?.includes(kanarya))) };
  async function kanaryaYaz() {
    if (kanarya && process.env.SAHTE_KANARYA_DOSYASI) await writeFile(process.env.SAHTE_KANARYA_DOSYASI, JSON.stringify(kanaryaSonucu));
  }
  await kanaryaYaz();
  const sinyal = adimlar.some((adim) => adim.t === 'sinyalBekle')
    ? new Promise((tamamla) => process.once('SIGTERM', tamamla)) : null;
  for (const adim of adimlar) {
    switch (adim.t) {
      case 'stdout': case 'stderr':
        if (adim.gecikmeMs) await bekle(adim.gecikmeMs);
        (adim.t === 'stdout' ? process.stdout : process.stderr).write(`${adim.veri}\n`);
        break;
      case 'stdinOku': {
        /** @type {Buffer[]} */
        const parcalar = [];
        for await (const parca of process.stdin) parcalar.push(Buffer.isBuffer(parca) ? parca : Buffer.from(parca));
        kanaryaSonucu.stdin ||= Boolean(kanarya && Buffer.concat(parcalar).toString().includes(kanarya));
        await kanaryaYaz();
        if (process.env.SAHTE_STDIN_DOSYASI) await writeFile(process.env.SAHTE_STDIN_DOSYASI, Buffer.concat(parcalar));
        break;
      }
      case 'bekle': await bekle(adim.ms); break;
      case 'dosyaYaz': await writeFile(resolve(adim.yol), adim.icerik); break;
      case 'cikis': process.exitCode = adim.kod; return;
      case 'sinyalBekle': {
          const canli = setInterval(() => {}, 1000);
          await sinyal;
          clearInterval(canli);
        const kural = sinyalKurallari[0];
        process.exitCode = kural?.t === 'sinyalCikis' ? kural.kod : 0;
        return;
      }
      case 'sinyalCikis': break;
    }
  }
}

calistir().catch((hata) => {
  console.error(`Hatalı senaryo: ${hata instanceof Error ? hata.message : String(hata)}`);
  process.exitCode = 70;
});
