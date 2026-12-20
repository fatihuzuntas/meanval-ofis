import { describe, expect, it } from 'vitest';
import { RoleHttp } from '../src/cekirdek/roleIstemci.js';
import { kaynakEtiketi, soruHataMetni, soruMesajlari, soruSor, SoruGecmisiSemasi, sseAyristir, type SseOlayi } from '../src/cekirdek/soru.js';
import { eslenmisDepo, hataYanit, jsonYanit, macKur, ROLE, SahteRole } from './sahte.js';

function akis(parcalar: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  const kodlayici = new TextEncoder();
  return new ReadableStream({
    start(d) {
      for (const p of parcalar) d.enqueue(typeof p === 'string' ? kodlayici.encode(p) : p);
      d.close();
    },
  });
}

async function topla(s: ReadableStream<Uint8Array>): Promise<SseOlayi[]> {
  const sonuc: SseOlayi[] = [];
  for await (const o of sseAyristir(s)) sonuc.push(o);
  return sonuc;
}

async function istemci(role: SahteRole) {
  const e = await eslenmisDepo(await macKur());
  return new RoleHttp(ROLE, role.fetch, () => 1_800_000_000_000, async () => ({ cihazId: e.cihazId, edGizli: e.tel.e.gizli }));
}

describe('SSE ayrıştırıcı', () => {
  it('satır ortasından ve çok baytlı karakter ortasından bölünen akışı birleştirir', async () => {
    const tam = new TextEncoder().encode('event: parca\ndata: {"metin":"İş"}\n\n');
    const ortasi = tam.indexOf(0xc4) + 1;
    const olaylar = await topla(akis([tam.slice(0, 9), tam.slice(9, ortasi), tam.slice(ortasi), ': yorum\r\n', 'event: bitti\r\ndata: {}\r\n\r\n']));
    expect(olaylar).toEqual([
      { olay: 'parca', veri: '{"metin":"İş"}' },
      { olay: 'bitti', veri: '{}' },
    ]);
  });

  it('çok satırlı data ve sonda boş satırsız olay', async () => {
    expect(await topla(akis(['data: a\ndata: b\n\nevent: hata\ndata: {"kod":"soru_ret"}']))).toEqual([
      { olay: 'message', veri: 'a\nb' },
      { olay: 'hata', veri: '{"kod":"soru_ret"}' },
    ]);
  });
});

describe('soru', () => {
  it('parçaları biriktirir, bitti bilgisini ve ÖNERİLEN İŞ satırını ayırır', async () => {
    const govde = [
      'event: parca\ndata: {"metin":"Önce testleri "}\n\n',
      'event: parca\ndata: {"metin":"çalıştır.\\nÖNERİLEN İŞ: ofis reposunda testleri düzelt"}\n\n',
      'event: bitti\ndata: {"girdi":10,"cikti":20,"kalan":900,"yenilenme":1800000000000}\n\n',
    ];
    const role = new SahteRole().yol('POST', '/v1/soru', () => new Response(akis(govde), { headers: { 'Content-Type': 'text/event-stream' } }));
    const http = await istemci(role);
    const ara: string[] = [];
    const s = await soruSor(http, [{ rol: 'kullanici', metin: 'Testler kırmızı' }], { parca: (m) => ara.push(m) });
    expect(ara).toHaveLength(2);
    expect(s.govde).toBe('Önce testleri çalıştır.');
    expect(s.onerilenIs).toBe('ofis reposunda testleri düzelt');
    expect(s.bitti?.kalan).toBe(900);
    expect(s.hataKodu).toBeNull();
    expect(s.kaynak).toBeNull();
    expect(role.istekler[0]?.basliklar['x-cep-imza']).toBeDefined();
    expect(JSON.parse(role.istekler[0]?.govde ?? '{}')).toEqual({ mesajlar: [{ rol: 'kullanici', metin: 'Testler kırmızı' }] });
  });

  it('kaynak olayı okunur, geri çağrı parçadan önce gelir; etiket eşlemesi ve geçmiş kaydı', async () => {
    const govde = ['event: kaynak\ndata: {"kaynak":"mac"}\n\n', 'event: parca\ndata: {"metin":"Yanıt"}\n\n'];
    const role = new SahteRole().yol('POST', '/v1/soru', () => new Response(akis(govde)));
    const sira: string[] = [];
    const s = await soruSor(await istemci(role), [{ rol: 'kullanici', metin: 'x' }], {
      kaynak: (k) => sira.push(`kaynak:${k}`), parca: (m) => sira.push(m),
    });
    expect(s.kaynak).toBe('mac');
    expect(sira).toEqual(['kaynak:mac', 'Yanıt']);
    expect([kaynakEtiketi('mac'), kaynakEtiketi('gemini'), kaynakEtiketi('anthropic')]).toEqual(['Mac · Claude', 'Gemini', 'Claude API']);
    expect(SoruGecmisiSemasi.safeParse([{ rol: 'asistan', metin: 'a', kaynak: 'gemini' }, { rol: 'asistan', metin: 'b' }]).success).toBe(true);
    expect(SoruGecmisiSemasi.safeParse([{ rol: 'asistan', metin: 'a', kaynak: 'openai' }]).success).toBe(false);
  });

  it('günlük tavan dolunca soru_tavan ve yenilenme saati', async () => {
    const role = new SahteRole().yol('POST', '/v1/soru', () => hataYanit('soru_tavan', 429));
    const s = await soruSor(await istemci(role), [{ rol: 'kullanici', metin: 'merhaba' }]);
    expect(s.hataKodu).toBe('soru_tavan');
    const butce = { etkin: true, tavan: 100_000, kullanilan: 100_000, kalan: 0, yenilenme: Date.UTC(2027, 0, 15, 21, 0), saatlikKalan: 3 };
    expect(soruHataMetni('soru_tavan', butce)).toBe('Günlük soru bütçesi doldu. Yenilenme: 00:00 (İstanbul).');
  });

  it('SSE hata olayı ve iptal', async () => {
    const role = new SahteRole().yol('POST', '/v1/soru', () => new Response(akis(['event: hata\ndata: {"kod":"soru_ret"}\n\n'])));
    expect((await soruSor(await istemci(role), [{ rol: 'kullanici', metin: 'x' }])).hataKodu).toBe('soru_ret');
    const ac = new AbortController();
    ac.abort();
    const iptalRole = new SahteRole().yol('POST', '/v1/soru', () => {
      throw new DOMException('iptal', 'AbortError');
    });
    const s = await soruSor(await istemci(iptalRole), [{ rol: 'kullanici', metin: 'x' }], { signal: ac.signal });
    expect(s.hataKodu).toBe('iptal');
  });

  it('bütçe yanıtı şemayla okunur', async () => {
    const role = new SahteRole().yol('GET', '/v1/soru/butce', () =>
      jsonYanit({ etkin: true, tavan: 10, kullanilan: 4, kalan: 6, yenilenme: 1, saatlikKalan: 2 }),
    );
    const { butceAl } = await import('../src/cekirdek/soru.js');
    expect((await butceAl(await istemci(role))).kalan).toBe(6);
  });

  it('geçmişten röle mesajları: hatalılar atılır, ilk mesaj kullanıcınınki', () => {
    expect(
      soruMesajlari([
        { rol: 'asistan', metin: 'eski' },
        { rol: 'kullanici', metin: 'a' },
        { rol: 'asistan', metin: '', hataKodu: 'soru_tavan' },
        { rol: 'kullanici', metin: 'b' },
      ]),
    ).toEqual([
      { rol: 'kullanici', metin: 'a' },
      { rol: 'kullanici', metin: 'b' },
    ]);
  });
});
