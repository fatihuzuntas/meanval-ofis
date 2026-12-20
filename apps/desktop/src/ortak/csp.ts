// İçerik güvenlik politikası (plan §8.4). main başlık olarak, Vite build meta olarak kullanır.

export interface GelistirmeGevsetmesi {
  /** Vite geliştirme sunucusunun kökeni, ör. http://127.0.0.1:5173 */
  koken: string;
  /** React Refresh satır içi önsözünün `sha256-…` özeti. */
  betikOzeti?: string;
}

const TEMEL = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  'style-src-elem': ["'self'", "'unsafe-inline'"],
  'style-src-attr': ["'unsafe-inline'"],
  'img-src': ["'self'", 'blob:'],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'frame-ancestors': ["'none'"],
} as const;

/**
 * Üretimde sabit politika. Geliştirmede en dar gevşetme: yalnız önsözün özeti
 * (`'unsafe-inline'` değil) ve HMR websocket'i.
 */
export function cspMetni(gelistirme?: GelistirmeGevsetmesi): string {
  const yonergeler: Record<string, string[]> = {};
  for (const [ad, degerler] of Object.entries(TEMEL)) yonergeler[ad] = [...degerler];
  if (gelistirme !== undefined) {
    const koken = new URL(gelistirme.koken);
    if (gelistirme.betikOzeti !== undefined) yonergeler['script-src']?.push(`'${gelistirme.betikOzeti}'`);
    const ws = `${koken.protocol === 'https:' ? 'wss:' : 'ws:'}//${koken.host}`;
    yonergeler['connect-src'] = ["'self'", ws];
  }
  return Object.entries(yonergeler)
    .map(([ad, degerler]) => `${ad} ${degerler.join(' ')}`)
    .join('; ');
}

/** `<meta>` içinde `frame-ancestors` yok sayılır (yalnız başlıkta geçer); meta için çıkarılır. */
export function metaCspMetni(): string {
  return cspMetni()
    .split('; ')
    .filter((y) => !y.startsWith('frame-ancestors'))
    .join('; ');
}

/**
 * Ana pencerenin izin kapısı: yalnız panoya yazma (Kopyala düğmeleri) açık; kamera, mikrofon, bildirim,
 * konum, pano okuma dahil diğer her şey kapalı. Hepsi kapalıyken `navigator.clipboard.writeText` sessizce
 * reddediliyordu.
 */
export function pencereIzniVerilirMi(izin: string): boolean {
  return izin === 'clipboard-sanitized-write';
}
