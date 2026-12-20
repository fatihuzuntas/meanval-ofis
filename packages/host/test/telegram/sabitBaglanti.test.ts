import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sabitAdresleIstekYap } from '../../src/ag/fetchSarmal.js';

let dizin: string;
let sunucu: Server;
let cert: string;
let port: number;

beforeAll(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'ofis-sabit-'));
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=panel.sahte.test',
    '-addext', 'subjectAltName=DNS:panel.sahte.test', '-keyout', join(dizin, 'k.pem'), '-out', join(dizin, 'c.pem'),
  ], { stdio: 'ignore' });
  cert = readFileSync(join(dizin, 'c.pem'), 'utf8');
  sunucu = createServer({ key: readFileSync(join(dizin, 'k.pem')), cert }, (istek, yanit) => {
    if (istek.url === '/yonlendir') { yanit.writeHead(302, { location: 'https://baska.test/' }); yanit.end(); return; }
    yanit.writeHead(200, { 'x-host': String(istek.headers.host) });
    yanit.end(`merhaba ${istek.headers.authorization ?? 'yok'}`);
  });
  await new Promise<void>(coz => sunucu.listen(0, '127.0.0.1', () => coz()));
  port = (sunucu.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>(coz => { sunucu.close(() => coz()); sunucu.closeAllConnections(); });
  rmSync(dizin, { recursive: true, force: true });
});

describe('sabitAdresleIstekYap', () => {
  it('çözümlenemeyen ad yerine verilen adrese bağlanır; Host ve sertifika adı URL adına göre kalır', async () => {
    const yanit = await sabitAdresleIstekYap({
      url: new URL(`https://panel.sahte.test:${port}/x`), adres: '127.0.0.1', yontem: 'GET',
      basliklar: new Headers({ authorization: 'Bearer abc' }), ca: cert,
    });
    expect(yanit.status).toBe(200);
    expect(yanit.headers.get('x-host')).toBe(`panel.sahte.test:${port}`);
    expect(await yanit.text()).toBe('merhaba Bearer abc');
  });

  it('sertifika adı uyuşmazsa bağlantı kurulmaz; yönlendirme reddedilir', async () => {
    await expect(sabitAdresleIstekYap({
      url: new URL(`https://baska.sahte.test:${port}/x`), adres: '127.0.0.1', yontem: 'GET', basliklar: new Headers(), ca: cert,
    })).rejects.toThrow();
    await expect(sabitAdresleIstekYap({
      url: new URL(`https://panel.sahte.test:${port}/yonlendir`), adres: '127.0.0.1', yontem: 'GET', basliklar: new Headers(), ca: cert,
    })).rejects.toThrow(/Yönlendirme/);
  });
});
