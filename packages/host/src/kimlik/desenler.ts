import { isIP } from 'node:net';

export type KimlikDesenTuru = 'URL' | 'EPOSTA' | 'ALAN' | 'TELEFON' | 'IP';

const ETIKET = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?`;
const TLD = String.raw`(?:xn--[a-z0-9-]+|(?:\p{L}\p{M}*){2,})`;
const ALAN = String.raw`(?:${ETIKET}\.)+${TLD}(?![\p{L}\p{N}\p{M}_-])`;
const POSTA_ADI = String.raw`[\p{L}\p{N}\p{M}!#$%&'*+/=?^_\x60{|}~-]+`;
const BOSLUK = String.raw`[\p{Zs}\t().-]`;

interface Desen {
  tur: KimlikDesenTuru;
  desen: RegExp;
}

const DESENLER: readonly Desen[] = [
  {
    tur: 'URL',
    desen: new RegExp(String.raw`(?<![\p{L}\p{N}@_.+-])(?:[a-z][a-z\d+.-]*:\/\/|mailto:|\/\/(?=${ALAN})|www\.|${ALAN}(?=:\d|[/?#]))[^\s<>"'“”‘’\x60]+`, 'giu'),
  },
  {
    tur: 'EPOSTA',
    desen: new RegExp(String.raw`(?:${POSTA_ADI}(?:\.${POSTA_ADI})*|"[^"\r\n]+")@(?:${ALAN}|\[[a-z\d.:]+\]|${ETIKET})(?![\p{L}\p{N}\p{M}_-])`, 'giu'),
  },
  { tur: 'ALAN', desen: new RegExp(String.raw`(?<![\p{L}\p{N}\p{M}_-])${ALAN}`, 'giu') },
  {
    tur: 'TELEFON',
    desen: new RegExp(String.raw`(?<![\p{L}\p{N}+])(?:(?:\+|00)(?:${BOSLUK}*\d){7,15}|(?:90${BOSLUK}*)?(?:(?:0${BOSLUK}*)?\(0?[2-5]\d{2}\)|0?[2-5]\d{2})${BOSLUK}*\d{3}${BOSLUK}*\d{2}${BOSLUK}*\d{2})(?!\p{N})`, 'gu'),
  },
  { tur: 'IP', desen: /(?<![\p{L}\p{N}.])(?:\d{1,3}\.){3}\d{1,3}(?![\p{L}\p{N}]|\.\d)/gu },
];

export interface KimlikDesenEslesmesi {
  tur: KimlikDesenTuru;
  bas: number;
  son: number;
}

function urlSonunuTemizle(ham: string): string {
  let url = ham.replace(/[.,;!?]+$/u, '');
  const ciftler = { ')': '(', ']': '[', '}': '{' } as const;
  for (const [son, bas] of Object.entries(ciftler)) {
    while (url.endsWith(son) && url.split(son).length > url.split(bas).length) url = url.slice(0, -1);
  }
  return url;
}

export function* kimlikDesenleriniBul(metin: string): Generator<KimlikDesenEslesmesi> {
  for (const { tur, desen } of DESENLER) {
    for (const eslesme of metin.matchAll(desen)) {
      const ham = eslesme[0];
      if (tur === 'IP' && isIP(ham) !== 4) continue;
      const parca = tur === 'URL' ? urlSonunuTemizle(ham) : ham;
      yield { tur, bas: eslesme.index, son: eslesme.index + parca.length };
    }
  }
}
