import { komutParcalari } from '../kalkan/kabuk.js';

export const EK_ACILIMI = /[*?[\]{}~!^#]/;
const YASAK_METIN = /[$`<>|;&()]|\.\.|[^\S \t]|\0/;
// Komut adı tırnaksız, argümanların tırnakları dengeli olmalı.
const DUZ_KOMUT = /^[ \t]*(?:sips|file|ls|stat)(?:[ \t]+(?:[^ \t'"\\]|\\.|'[^']+'|"(?:[^"\\]|\\["\\])+")+)+[ \t]*$/;

const IKILILER = {
  sips: '/usr/bin/sips',
  file: '/usr/bin/file',
  ls: '/bin/ls',
  stat: '/usr/bin/stat',
} as const;
const SECENEKLER = {
  sips: /^(?:-g|--getProperty)$/,
  file: /^(?:-b|-I|--mime-type|--brief)$/,
  ls: /^-[1AFGahlot]+$/,
  stat: /^-x$/,
} as const;

/** Ekler için düz, salt okunur komutu mutlak ikiliyle kurar. */
export function ekSaltOkunur(komut: string, ekte: (yol: string) => boolean): string | undefined {
  if (YASAK_METIN.test(komut) || !DUZ_KOMUT.test(komut)) return;
  const [parca, ...kalan] = komutParcalari(komut);
  if (parca === undefined || kalan.length !== 0) return;
  const [ad, ...argumanlar] = parca;
  if (ad !== 'sips' && ad !== 'file' && ad !== 'ls' && ad !== 'stat') return;

  let ilkYol = 0;
  // BSD araçları ilk yoldan sonra seçenek okumayı bırakabilir.
  while (argumanlar[ilkYol]?.startsWith('-')) {
    if (!SECENEKLER[ad].test(argumanlar[ilkYol] ?? '')) return;
    ilkYol++;
    if (ad === 'sips') {
      if (!/^[A-Za-z]+$/.test(argumanlar[ilkYol] ?? '')) return;
      ilkYol++;
    }
  }
  const yollar = argumanlar.slice(ilkYol);
  if (yollar.length === 0 || yollar.some(yol =>
    !yol.startsWith('/') || yol.includes('..') || EK_ACILIMI.test(yol) || !ekte(yol))) return;

  const sonuc = [IKILILER[ad], ...argumanlar.map(soz => "'" + soz.replaceAll("'", "'\"'\"'") + "'")].join(' ');
  return sonuc.length <= 4000 ? sonuc : undefined;
}
