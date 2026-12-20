// Loopback adres/ad denetimi (saf; ağ erişimi yok). fetchSarmal.ts yeniden dışa aktarır.
export function ipv4LoopbackMi(adres: string): boolean {
  const parcalar = adres.split('.');
  if (parcalar.length !== 4 || !parcalar.every(p => /^\d{1,3}$/.test(p))) return false;
  const ilk = Number(parcalar[0]);
  return ilk === 127 || ilk === 0; // 127.0.0.0/8 ve 0.0.0.0/8 (yerel makineye çözülür)
}

/** IPv6 metnini 8 adet 16 bitlik parçaya açar; çözülemezse undefined. */
export function ipv6Coz(adres: string): number[] | undefined {
  let metin = adres;
  const nokta = metin.lastIndexOf('.');
  if (nokta !== -1) {
    const iki = metin.lastIndexOf(':');
    const v4 = metin.slice(iki + 1).split('.').map(Number);
    if (v4.length !== 4 || v4.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
    const [a = 0, b = 0, c = 0, d = 0] = v4;
    metin = `${metin.slice(0, iki + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const yarim = metin.split('::');
  if (yarim.length > 2) return undefined;
  const ac = (m: string): string[] => (m === '' ? [] : m.split(':'));
  const bas = ac(yarim[0] ?? '');
  const son = yarim.length === 2 ? ac(yarim[1] ?? '') : [];
  const eksik = 8 - bas.length - son.length;
  if (yarim.length === 1 ? eksik !== 0 : eksik < 1) return undefined;
  const hepsi = [...bas, ...Array<string>(yarim.length === 2 ? eksik : 0).fill('0'), ...son];
  const sayilar = hepsi.map(h => (/^[0-9a-f]{1,4}$/i.test(h) ? Number.parseInt(h, 16) : Number.NaN));
  return sayilar.length === 8 && sayilar.every(n => !Number.isNaN(n)) ? sayilar : undefined;
}

/**
 * Host adı yerel makineyi mi gösteriyor: localhost (sondaki nokta dahil), *.localhost,
 * 127.0.0.0/8, 0.0.0.0, ::1, ::, IPv4-eşlemeli IPv6 (::ffff:127.x).
 * DNS ile loopback'e çözülen adlar burada yakalanamaz; sır taşıyan istekte `cagir` adresi ayrıca çözer.
 */
export function loopbackMi(hostAdi: string): boolean {
  let ad = hostAdi.toLowerCase();
  if (ad.startsWith('[') && ad.endsWith(']')) ad = ad.slice(1, -1);
  while (ad.endsWith('.')) ad = ad.slice(0, -1);
  if (ad === 'localhost' || ad.endsWith('.localhost')) return true;
  if (ipv4LoopbackMi(ad)) return true;
  if (ad.includes(':')) {
    const p = ipv6Coz(ad);
    if (p === undefined) return false;
    if (p.slice(0, 7).every(n => n === 0) && (p[7] === 0 || p[7] === 1)) return true; // :: ve ::1
    if (p.slice(0, 5).every(n => n === 0) && p[5] === 0xffff) {
      return ipv4LoopbackMi(`${(p[6] ?? 0) >> 8}.${(p[6] ?? 0) & 255}.${(p[7] ?? 0) >> 8}.${(p[7] ?? 0) & 255}`);
    }
  }
  return false;
}
