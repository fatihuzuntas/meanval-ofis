import { lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import type { KosuTanimi } from '@ofis/contracts';
import { komutParcalari, komutSozcukleri } from './kabuk.js';
import { aracYollari, type AracCagrisi } from './karar.js';

export function gercekYolKapsamDisi(arac: AracCagrisi, t: Pick<KosuTanimi, 'cwd'> & { ekDizinler: readonly string[] }): boolean {
  const yollar = aracYollari(arac);
  if (yollar.length === 0) return false;
  const cwd = realpathSync(t.cwd);
  const kokler = [cwd, ...t.ekDizinler.map(d => adayYol(d, t.cwd))];
  return yollar.some(yol => {
    const hedef = adayYol(yol, cwd);
    return !kokler.some(k => hedef === k || hedef.startsWith(k.endsWith('/') ? k : k + '/'));
  });
}

const OFIS_KARTI = /^(?:calisanlar\/[^/]+\/claude\.md|kurumlar\/[^/]+\/bilgi\.md)$/;

/** Ofis kökündeki çalışan talimatı ya da kurum kartına yazma mı; görünen ve çözülmüş yol, harf duyarsız. */
export function ofisKartiYazimi(arac: AracCagrisi, cwd: string, ofisKoku: string): boolean {
  const bazlar = calismaDizinleri(arac, cwd);
  const yollar = [...aracYollari(arac), ...kopyaHedefleri(arac, bazlar)];
  if (yollar.length === 0) return false;
  // macOS dosya sistemi harf ve Unicode biçimi duyarsız.
  const duz = (yol: string) => yol.normalize('NFC').toLowerCase();
  const kokler = [resolve(ofisKoku), adayYol(ofisKoku, cwd)].map(duz);
  return bazlar.some(baz => {
    const gercekBaz = adayYol(baz, '/');
    return yollar.some(yol => [resolve(baz, yol), adayYol(yol, gercekBaz)].some(hedef =>
      kokler.some(kok => OFIS_KARTI.test(relative(kok, duz(hedef))))));
  });
}

const KART_ADLARI = ['CLAUDE.md', 'BILGI.md'];

/** Bash içindeki cd/pushd sonrası olası çalışma dizinleri; sıra bilinmediğinden hepsi denenir. */
function calismaDizinleri(arac: AracCagrisi, cwd: string): string[] {
  const bazlar = new Set([resolve(cwd)]);
  if (arac.ad !== 'Bash' || typeof arac.girdi.command !== 'string') return [...bazlar];
  let simdiki = resolve(cwd);
  for (const parca of komutParcalari(arac.girdi.command)) {
    const [ad, ...args] = komutSozcukleri(parca);
    if (ad !== 'cd' && ad !== 'pushd') continue;
    const hedef = args.find(arg => !arg.startsWith('-')) ?? '~';
    const acik = hedef === '~' || hedef.startsWith('~/') ? homedir() + hedef.slice(1) : hedef;
    simdiki = resolve(simdiki, acik);
    bazlar.add(simdiki).add(resolve(cwd, acik));
  }
  return [...bazlar];
}

/** cp/mv dizine yapıldığında asıl üzerine yazılan dosya yolları. */
function kopyaHedefleri(arac: AracCagrisi, bazlar: readonly string[]): string[] {
  if (arac.ad !== 'Bash' || typeof arac.girdi.command !== 'string') return [];
  const yollar: string[] = [];
  for (const parca of komutParcalari(arac.girdi.command)) {
    const [ad, ...args] = komutSozcukleri(parca);
    if (ad !== 'cp' && ad !== 'mv') continue;
    const hedefler = args.filter(arg => !arg.startsWith('-'));
    const hedef = hedefler.at(-1);
    if (hedef === undefined || hedefler.length < 2) continue;
    for (const kaynak of hedefler.slice(0, -1)) {
      const ic = join(hedef, basename(kaynak));
      yollar.push(ic);
      // Dizin kopyalanıyorsa içindeki kart adları da hedefe iner.
      for (const kart of KART_ADLARI) {
        if (bazlar.some(baz => dosyaVar(resolve(baz, kaynak, kart)))) yollar.push(join(ic, kart), join(hedef, kart));
      }
    }
  }
  return yollar;
}

function dosyaVar(yol: string): boolean {
  try {
    return statSync(yol).isFile();
  } catch {
    return false;
  }
}

/** Eksik hedefte de üst dizin bağlarını çözer. */
function adayYol(yol: string, cwd: string): string {
  const kalan = (isAbsolute(yol) ? yol : cwd + '/' + yol).split('/');
  const parcali: string[] = [];
  let bagSayisi = 0;
  while (kalan.length) {
    const ad = kalan.shift();
    if (!ad || ad === '.') continue;
    if (ad === '..') {
      parcali.pop();
      continue;
    }
    const aday = join('/', ...parcali, ad);
    try {
      if (lstatSync(aday).isSymbolicLink()) {
        if (++bagSayisi > 40) throw new Error('Çok fazla sembolik bağ');
        const bag = readlinkSync(aday);
        if (isAbsolute(bag)) parcali.length = 0;
        kalan.unshift(...bag.split('/'));
        continue;
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    parcali.push(ad);
  }
  return join('/', ...parcali);
}
