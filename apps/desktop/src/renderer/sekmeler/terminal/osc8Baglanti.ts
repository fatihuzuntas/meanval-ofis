// OSC 8 bağlantı kararı: görünen metin başka bir adres gibi duruyorsa düz tıklama açmaz, Cmd ister.
import type { IBufferRange, Terminal } from '@xterm/xterm';

const ALAN_ADI = /[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

function sade(host: string): string {
  const kucuk = host.toLowerCase();
  return kucuk.startsWith('www.') ? kucuk.slice(4) : kucuk;
}

/** Saf karar: geçersiz/http(s) dışı uri açılmaz; görünen metindeki her alan adı uri'nin host'u değilse Cmd gerekir. */
export function osc8AcilsinMi(gorunen: string, uri: string, metaKey: boolean): boolean {
  let host: string;
  try {
    const ayrik = new URL(uri);
    if (ayrik.protocol !== 'http:' && ayrik.protocol !== 'https:') return false;
    host = sade(ayrik.hostname);
  } catch {
    return false;
  }
  if (metaKey) return true;
  const adlar = gorunen.match(ALAN_ADI) ?? [];
  return adlar.every((ad) => sade(ad) === host);
}

/** Bağlantının görünen metnini tampondan okur (aralık 1 tabanlı, uç dahil). */
export function gorunenMetin(term: Terminal, aralik: IBufferRange): string {
  const tampon = term.buffer.active;
  let metin = '';
  for (let y = aralik.start.y; y <= aralik.end.y; y++) {
    const satir = tampon.getLine(y - 1);
    if (satir === undefined) continue;
    const bas = y === aralik.start.y ? aralik.start.x - 1 : 0;
    const son = y === aralik.end.y ? aralik.end.x : undefined;
    metin += satir.translateToString(true, bas, son);
  }
  return metin;
}
