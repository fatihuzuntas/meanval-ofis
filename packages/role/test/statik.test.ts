import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { CSP } from '../src/http/yanit.js';
import { istek, ortamKur, pwaDiziniKur, type Ortam } from './yardimci.js';

let ortam: Ortam | null = null;
afterEach(async () => {
  await ortam?.role.kapat();
  ortam = null;
});

/** fetch yolu normalize eder; ham yol için node:http istemcisi. */
function hamGet(port: number, yol: string): Promise<{ durum: number; metin: string }> {
  return new Promise((coz, reddet) => {
    const r = request({ host: '127.0.0.1', port, path: yol, method: 'GET' }, (res) => {
      let metin = '';
      res.setEncoding('utf8');
      res.on('data', (p: string) => (metin += p));
      res.on('end', () => coz({ durum: res.statusCode ?? 0, metin }));
    });
    r.on('error', reddet);
    r.end();
  });
}

describe('PWA statik servisi', () => {
  it('index.html, sw.js, manifest ve varlık başlıkları', async () => {
    ortam = await ortamKur({ pwaDizini: pwaDiziniKur() });
    const kok = await istek(ortam.port, { yol: '/' });
    expect(kok.durum).toBe(200);
    expect(kok.metin).toContain('Meanval Cep');
    expect(kok.basliklar.get('content-security-policy')).toBe(CSP);
    expect(kok.basliklar.get('x-content-type-options')).toBe('nosniff');
    expect(kok.basliklar.get('referrer-policy')).toBe('no-referrer');
    expect(kok.basliklar.get('content-type')).toContain('text/html');

    const sw = await istek(ortam.port, { yol: '/sw.js' });
    expect(sw.durum).toBe(200);
    expect(sw.basliklar.get('cache-control')).toBe('no-cache');
    expect(sw.basliklar.get('service-worker-allowed')).toBe('/');
    expect(sw.basliklar.get('content-type')).toContain('text/javascript');

    const manifest = await istek(ortam.port, { yol: '/manifest.webmanifest' });
    expect(manifest.basliklar.get('content-type')).toContain('application/manifest+json');
    const varlik = await istek(ortam.port, { yol: '/assets/uygulama-abc.js' });
    expect(varlik.basliklar.get('cache-control')).toContain('immutable');
    expect((await istek(ortam.port, { yol: '/assets/yok.js' })).durum).toBe(404);
  });

  it('SPA geri dönüşü ve yol geçişi reddi', async () => {
    ortam = await ortamKur({ pwaDizini: pwaDiziniKur() });
    const spa = await istek(ortam.port, { yol: '/sohbet/12' });
    expect(spa.durum).toBe(200);
    expect(spa.metin).toContain('Meanval Cep');
    expect((await hamGet(ortam.port, '/../role.db')).durum).toBe(400);
    expect((await hamGet(ortam.port, '/assets/../../etc/passwd')).durum).toBe(400);
    expect((await hamGet(ortam.port, '/%2e%2e/role.db')).durum).toBe(400);
    expect((await hamGet(ortam.port, '/.gizli')).metin).toContain('Meanval Cep');
    // /v1 altında statik yok; bilinmeyen yöntem reddedilir.
    expect((await istek(ortam.port, { yol: '/', yontem: 'PUT' })).durum).toBe(405);
  });

  it('PWA dizini yoksa 503 basit metin; sağlık ucu imzasız', async () => {
    ortam = await ortamKur();
    const r = await istek(ortam.port, { yol: '/' });
    expect(r.durum).toBe(503);
    expect(r.basliklar.get('content-type')).toContain('text/plain');
    const saglik = await istek(ortam.port, { yol: '/v1/saglik' });
    expect(saglik.govde).toEqual({ tamam: true, surum: 1 });
    expect(saglik.basliklar.get('content-security-policy')).toBe(CSP);
  });

  it('POST yabancı Origin yetkisiz; JSON olmayan gövde gecersiz_istek', async () => {
    ortam = await ortamKur({ genelUrl: 'https://cep.ornek.example' });
    const yabanci = await istek(ortam.port, { yol: '/v1/esleme/katil', govde: {}, basliklar: { Origin: 'https://kotu.example' } });
    expect(yabanci.durum).toBe(403);
    expect((yabanci.govde as { hata: { kod: string } }).hata.kod).toBe('yetkisiz');
    const metin = await fetch(`http://127.0.0.1:${ortam.port}/v1/esleme/katil`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'x',
    });
    expect(metin.status).toBe(400);
  });
});
