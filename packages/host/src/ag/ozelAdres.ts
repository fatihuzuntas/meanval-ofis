// Özel/ayrılmış adres denetimi (saf; ağ erişimi yok). Keşif ağ kapısı yalnız genel adreslere bağlanır.
import { isIP } from 'node:net';
import { ipv6Coz } from './loopback.js';

// [ağ adresi (32 bit), önek uzunluğu]
const V4_ARALIKLARI: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8], [0xa9fe0000, 16], [0xac100000, 12],
  [0xc0000000, 24], [0xc0000200, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24], [0xcb007100, 24],
  [0xe0000000, 4], [0xf0000000, 4],
];

function v4Sayi(adres: string): number | undefined {
  const p = adres.split('.');
  if (p.length !== 4 || !p.every((s) => /^\d{1,3}$/.test(s) && Number(s) <= 255)) return undefined;
  return p.reduce((t, s) => t * 256 + Number(s), 0);
}

function v4OzelMi(sayi: number): boolean {
  return V4_ARALIKLARI.some(([ag, onek]) => {
    const boyut = 2 ** (32 - onek);
    return Math.floor(sayi / boyut) === Math.floor(ag / boyut);
  });
}

/**
 * IPv4: 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24, 192.168/16, 198.18/15,
 * 198.51.100/24, 203.0.113/24, 224/4, 240/4. IPv6: yalnız küresel tek yönlü 2000::/3 genel olabilir; içinden
 * 2001::/23, 2001:db8::/32, 2002::/16 (6to4) ve 3fff::/20 özeldir. ::ffff:0:0/96 ve 64:ff9b::/96 gömülü v4'e
 * aynı kuralı uygular; 64:ff9b:1::/48 dahil geri kalan her şey özeldir. Çözülemeyen metin özel sayılır.
 */
export function ozelAdresMi(ip: string): boolean {
  let ad = ip.toLowerCase();
  if (ad.startsWith('[') && ad.endsWith(']')) ad = ad.slice(1, -1);
  const yuzde = ad.indexOf('%');
  if (yuzde !== -1) ad = ad.slice(0, yuzde);
  const tur = isIP(ad);
  if (tur === 4) {
    const sayi = v4Sayi(ad);
    return sayi === undefined || v4OzelMi(sayi);
  }
  if (tur !== 6) return true;
  const p = ipv6Coz(ad);
  if (p === undefined) return true;
  const [p0 = 0, p1 = 0, p2 = 0, p3 = 0, p4 = 0, p5 = 0, p6 = 0, p7 = 0] = p;
  const gomulu = (): boolean => v4OzelMi(p6 * 65536 + p7);
  if (p0 === 0 && p1 === 0 && p2 === 0 && p3 === 0 && p4 === 0) {
    if (p5 === 0 && p6 === 0 && (p7 === 0 || p7 === 1)) return true;
    if (p5 === 0xffff) return gomulu();
  }
  if (p0 === 0x64 && p1 === 0xff9b && p2 === 0 && p3 === 0 && p4 === 0 && p5 === 0) return gomulu();
  // İzin listesi: 2000::/3 dışı (yerel NAT64 64:ff9b:1::/48, ULA, link-local, çoklu yayın, SRv6...) özel.
  if ((p0 & 0xe000) !== 0x2000) return true;
  if (p0 === 0x2001 && p1 < 0x0200) return true;
  if (p0 === 0x2001 && p1 === 0x0db8) return true;
  if (p0 === 0x2002) return true;
  if (p0 === 0x3fff && p1 < 0x1000) return true;
  return false;
}
