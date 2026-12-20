import { request, type IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { istemciAdresi } from '../src/http/hiz.js';
import { HIZ } from '../src/http/yonlendirici.js';
import { yukseltmeYolu } from '../src/sunucu.js';
import { elSikis, istek, ortamKur, pwaDiziniKur, telefonEsle, type Ortam } from './yardimci.js';

let ortam: Ortam | null = null;
afterEach(async () => {
  await ortam?.role.kapat();
  ortam = null;
});

function sahteIstek(soket: string, xff?: string | string[]): IncomingMessage {
  const headers = xff === undefined ? {} : { 'x-forwarded-for': xff };
  return { socket: { remoteAddress: soket }, headers } as unknown as IncomingMessage;
}

/** Ham yükseltme isteği gönderir; sunucunun yanıtını (ya da kapanışı) döner. */
function hamYukseltme(port: number, yol: string): Promise<string> {
  return new Promise((coz, reddet) => {
    const s = connect(port, '127.0.0.1', () => {
      s.write(
        `GET ${yol} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
      );
    });
    let metin = '';
    s.setEncoding('utf8');
    s.on('data', (p: string) => (metin += p));
    s.on('close', () => coz(metin));
    s.on('error', reddet);
  });
}

function hamGetDurum(port: number, yol: string): Promise<number> {
  return new Promise((coz, reddet) => {
    const r = request({ host: '127.0.0.1', port, path: yol, method: 'GET' }, (res) => {
      res.resume();
      res.on('end', () => coz(res.statusCode ?? 0));
    });
    r.on('error', reddet);
    r.end();
  });
}

describe('istemci adresi', () => {
  it('vekil yoksa soket adresi; XFF yok sayılır', () => {
    expect(istemciAdresi(sahteIstek('10.0.0.5', '1.2.3.4'), 0)).toBe('10.0.0.5');
  });

  it('güvenilir vekil sayısı kadar sağdan alınır; sahte soldaki öğe etkisiz', () => {
    expect(istemciAdresi(sahteIstek('10.0.0.5', '6.6.6.6, 203.0.113.7'), 1)).toBe('203.0.113.7');
    expect(istemciAdresi(sahteIstek('10.0.0.5', ['6.6.6.6', '203.0.113.7, 10.0.0.9']), 2)).toBe('203.0.113.7');
    expect(istemciAdresi(sahteIstek('10.0.0.5', '2001:db8::1'), 1)).toBe('2001:db8::1');
  });

  it('başlık eksik, kısa ya da geçersizse soket adresi', () => {
    expect(istemciAdresi(sahteIstek('10.0.0.5'), 1)).toBe('10.0.0.5');
    expect(istemciAdresi(sahteIstek('10.0.0.5', '203.0.113.7'), 2)).toBe('10.0.0.5');
    expect(istemciAdresi(sahteIstek('10.0.0.5', 'bilinmiyor'), 1)).toBe('10.0.0.5');
  });
});

describe('hız sınırı', () => {
  it('kimliksiz sel imzalı telefon isteklerini ve statik servisi engellemez', async () => {
    const o = await ortamKur({ pwaDizini: pwaDiziniKur() });
    ortam = o;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const tel = await telefonEsle(o, mac);
    for (let i = 0; i < HIZ.acik; i++) expect((await istek(o.port, { yol: '/v1/saglik' })).durum).toBe(200);
    const asim = await istek(o.port, { yol: '/v1/saglik' });
    expect(asim.durum).toBe(429);
    expect((asim.govde as { hata: { kod: string } }).hata.kod).toBe('hiz_siniri');
    // Aynı IP'den imzalı istek cihaz kovasından düşer.
    const durum = await istek(o.port, { yol: '/v1/durum', imza: { cihazId: tel.id, edGizli: tel.e.gizli, zaman: o.saat.simdi } });
    expect(durum.durum).toBe(200);
    expect((await istek(o.port, { yol: '/' })).durum).toBe(200);
    mac.kapat();
  });

  it('kayıtsız cihazın imzalı POST isteği gövde okunmadan reddedilir', async () => {
    const o = await ortamKur();
    ortam = o;
    const r = await istek(o.port, {
      yol: '/v1/zarf',
      govde: { x: 1 },
      basliklar: { 'X-Cep-Cihaz': 'A'.repeat(22), 'X-Cep-Zaman': String(o.saat.simdi), 'X-Cep-Imza': 'A'.repeat(86) },
    });
    expect([401, 404]).toContain(r.durum);
  });

  it('cihaz kovası dolunca imzalı istek hiz_siniri', async () => {
    const o = await ortamKur();
    ortam = o;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const tel = await telefonEsle(o, mac);
    // Saat sabit (kova dolmaz); imza tekrarı olmasın diye imza zamanı pencere içinde kaydırılır.
    let kayma = 0;
    const imza = () => ({ cihazId: tel.id, edGizli: tel.e.gizli, zaman: o.saat.simdi - kayma++ });
    for (let i = 0; i < HIZ.cihaz; i++) expect((await istek(o.port, { yol: '/v1/durum', imza: imza() })).durum).toBe(200);
    expect((await istek(o.port, { yol: '/v1/durum', imza: imza() })).durum).toBe(429);
    mac.kapat();
  });
});

describe('ayrıştırılamayan hedef', () => {
  it('yükseltme yolu `//` süreci düşürmez; HTTP 400 döner', async () => {
    const o = await ortamKur();
    ortam = o;
    expect(yukseltmeYolu('//')).toBeNull();
    expect(yukseltmeYolu('/v1/ws?x=1')).toBe('/v1/ws');
    const yanit = await hamYukseltme(o.port, '//');
    expect(yanit).toContain('403');
    expect(await hamGetDurum(o.port, '//')).toBe(400);
    const http = await fetch(`http://127.0.0.1:${o.port}/v1/saglik`);
    expect(http.status).toBe(200);
  });
});
