import { basename } from 'node:path';

/** Kabuk çalıştırılmaz; alıntılar sözcük olarak çözülür. */
export function kabukParcalari(komut: string): string[][] {
  const sonuc: string[][] = [];
  let parca: string[] = [];
  let soz = '';
  let alinti: '"' | "'" | undefined;
  const ekle = () => {
    if (soz !== '') parca.push(soz);
    soz = '';
  };
  const kapat = () => {
    ekle();
    if (parca.length > 0) sonuc.push(parca);
    parca = [];
  };
  for (let i = 0; i < komut.length; i++) {
    const c = komut[i];
    if (c === '\\' && alinti !== "'" && komut[i + 1] !== undefined) {
      soz += komut[++i] === '\n' ? '' : komut[i];
    } else if (alinti !== undefined) {
      if (c === alinti) alinti = undefined;
      else soz += c;
    } else if (c === "'" || c === '"') {
      alinti = c;
    } else if (c !== undefined && /[;&|()\n]/.test(c) && !(c === '&' && /[<>]/.test(komut[i - 1] ?? ''))) {
      kapat();
    } else if (c !== undefined && /\s/.test(c)) {
      ekle();
    } else if (c === '>' || c === '<') {
      ekle();
      while (komut[i + 1] === c) soz += komut[i++];
      soz += c;
      if (c === '>' && komut[i + 1] === '|') soz += komut[++i];
      ekle();
    } else {
      soz += c;
    }
  }
  kapat();
  return sonuc;
}

const SARMALAYICI = /^(env|sudo|command|builtin|nohup|time|exec)$/;
const DEGISKEN = /^[A-Za-z_][A-Za-z_0-9]*=/;

export function komutSozcukleri(parca: readonly string[]): string[] {
  let i = 0;
  while (i < parca.length) {
    const k = parca[i] ?? '';
    if (!SARMALAYICI.test(basename(k)) && !DEGISKEN.test(k) && !k.startsWith('-')) break;
    if (k === '-u' || k === '--unset' || k === '--user') i++;
    i++;
  }
  const sarmalayan = basename(parca[i] ?? '');
  if (sarmalayan === 'npx' || sarmalayan === 'bunx' ||
      (sarmalayan === 'pnpm' && ['dlx', 'exec'].includes(parca[i + 1] ?? ''))) {
    const bas = i + (sarmalayan === 'pnpm' ? 2 : 1);
    const yeni = komutSozcukleri(parca.slice(bas));
    return yeni.length === 0 ? [] : yeni;
  }
  if (['timeout', 'gtimeout', 'nice', 'xargs'].includes(sarmalayan)) {
    const degerAlan = /^(?:-k|-s|-n|-P|-L|-I|-R|-S|-J|-a|-d|-E|-e|--signal|--kill-after|--adjustment|--max-args|--max-procs)$/;
    let bas = i + 1;
    while (parca[bas]?.startsWith('-')) {
      const secenek = parca[bas++] ?? '';
      if (secenek === '--') break;
      if (degerAlan.test(secenek)) bas++;
    }
    return komutSozcukleri(parca.slice(bas + Number(sarmalayan.endsWith('timeout'))));
  }
  const [ad, ...args] = parca.slice(i);
  if (ad === undefined) return [];
  if (basename(ad) !== 'git') return [basename(ad), ...args];
  let j = 0;
  while (args[j]?.startsWith('-')) {
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'].includes(args[j] ?? '')) j++;
    j++;
  }
  return ['git', ...args.slice(j)];
}

/** Kabuk içindeki komut dizgesi de aynı desenlerden geçirilir. */
export function komutParcalari(komut: string, derinlik = 0): string[][] {
  if (derinlik > 8) throw new Error('İç içe kabuk sınırı aşıldı');
  const sonuc: string[][] = [];
  for (const parca of kabukParcalari(komut)) {
    sonuc.push(parca);
    const [ad, ...args] = komutSozcukleri(parca);
    const secenek = args.findIndex(arg => /^-[a-z]*c[a-z]*$/i.test(arg));
    const ic = args[secenek + 1];
    if (ad && /^(sh|bash|zsh|dash|ksh)$/.test(ad) && secenek >= 0 && ic) {
      sonuc.push(...komutParcalari(ic, derinlik + 1));
    }
  }
  return sonuc;
}
