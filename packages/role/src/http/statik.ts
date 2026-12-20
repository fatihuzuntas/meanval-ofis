// PWA statik servisi (mobil-uygulama §8): yalnız ROLE_PWA_DIZINI altı, yol geçişi reddi,
// sw.js no-cache + Service-Worker-Allowed, /assets/* uzun önbellek, bilinmeyen yol → index.html.
import { readFile, realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { guvenlikBasliklari } from './yanit.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function metinYaz(res: ServerResponse, durum: number, metin: string): void {
  guvenlikBasliklari(res);
  res.writeHead(durum, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(metin);
}

/** Kök altında güvenli dosya yolu; geçiş/gizli dosya ise null. */
async function guvenliYol(kok: string, yol: string): Promise<string | null> {
  let cozulmus: string;
  try {
    cozulmus = decodeURIComponent(yol);
  } catch {
    return null;
  }
  if (cozulmus.includes('\0') || cozulmus.includes('\\')) return null;
  const parcalar = cozulmus.split('/').filter((p) => p.length > 0);
  if (parcalar.some((p) => p === '..' || p.startsWith('.'))) return null;
  const aday = resolve(kok, ...parcalar);
  if (aday !== kok && !aday.startsWith(kok + sep)) return null;
  try {
    const gercek = await realpath(aday);
    if (gercek !== kok && !gercek.startsWith(kok + sep)) return null;
    const s = await stat(gercek);
    return s.isFile() ? gercek : null;
  } catch {
    return null;
  }
}

async function dosyaYaz(res: ServerResponse, dosya: string, yol: string, head: boolean): Promise<void> {
  const icerik = await readFile(dosya);
  guvenlikBasliklari(res);
  const basliklar: Record<string, string | number> = {
    'Content-Type': MIME[extname(dosya).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': icerik.length,
  };
  if (yol === '/sw.js') {
    basliklar['Cache-Control'] = 'no-cache';
    basliklar['Service-Worker-Allowed'] = '/';
  } else if (yol.startsWith('/assets/')) {
    basliklar['Cache-Control'] = 'public, max-age=31536000, immutable';
  } else {
    basliklar['Cache-Control'] = 'no-cache';
  }
  res.writeHead(200, basliklar);
  res.end(head ? undefined : icerik);
}

/** GET isteğini PWA dizininden sunar. */
export async function statikSun(req: IncomingMessage, res: ServerResponse, pwaDizini: string): Promise<void> {
  let kok: string;
  try {
    kok = await realpath(resolve(pwaDizini));
  } catch {
    metinYaz(res, 503, 'PWA derlenmemiş (apps/cep/dist yok).');
    return;
  }
  const ham = (req.url ?? '/').split('?')[0] ?? '/';
  const head = req.method === 'HEAD';
  // URL ayrıştırıcısı `..` parçalarını sessizce düzeltir; ham yol denetlenir.
  if (!ham.startsWith('/') || ham.split('/').some((p) => p === '..' || p === '.') || /%2e|%2f|%5c|\\/i.test(ham)) {
    metinYaz(res, 400, 'Geçersiz yol.');
    return;
  }
  let yol: string;
  try {
    yol = new URL(ham, 'http://yerel').pathname;
  } catch {
    metinYaz(res, 400, 'Geçersiz yol.');
    return;
  }
  const hedef = yol === '/' ? '/index.html' : yol;
  const dosya = await guvenliYol(kok, hedef);
  if (dosya !== null) {
    await dosyaYaz(res, dosya, hedef, head);
    return;
  }
  // Varlıklar ve sw.js için SPA geri dönüşü yok.
  if (hedef.startsWith('/assets/') || hedef === '/sw.js' || extname(hedef) !== '') {
    metinYaz(res, 404, 'Bulunamadı.');
    return;
  }
  const index = await guvenliYol(kok, '/index.html');
  if (index === null) {
    metinYaz(res, 503, 'PWA derlenmemiş (index.html yok).');
    return;
  }
  await dosyaYaz(res, index, '/index.html', head);
}
