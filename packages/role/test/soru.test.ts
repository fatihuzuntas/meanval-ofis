import { afterEach, describe, expect, it } from 'vitest';
import { istekImzala, ONERILEN_IS_ONEKI } from '@ofis/mobil-protokol';
import { SoruIptalHatasi, SoruModelHatasi, type SoruAkisGirdisi, type SoruIstemcisi } from '../src/soru/anthropic.js';
import { gunBilgisi } from '../src/soru/butce.js';
import { SISTEM_ISTEMI } from '../src/soru/istem.js';
import { elSikis, istek, ortamKur, telefonEsle, type Ortam, type Telefon, type TestIstemci } from './yardimci.js';

let ortam: Ortam | null = null;
afterEach(async () => {
  await ortam?.role.kapat();
  ortam = null;
});

type Davranis = 'normal' | 'ret' | 'hata' | 'asili' | 'yarim_hata' | 'tasan_hata' | 'akis_hatasi';

const COK_BAYTLI = 'Çğ🙂';
const TASAN = 'ğ'.repeat(600);

function sahteIstemci(davranis: { tur: Davranis }, girdiler: SoruAkisGirdisi[]): SoruIstemcisi {
  return {
    async akis(g) {
      girdiler.push(g);
      if (davranis.tur === 'hata') throw new SoruModelHatasi('hiz_siniri');
      if (davranis.tur === 'akis_hatasi') throw new SoruModelHatasi('baglanti');
      if (davranis.tur === 'yarim_hata' || davranis.tur === 'tasan_hata') {
        g.parca('');
        g.parca(davranis.tur === 'yarim_hata' ? COK_BAYTLI : TASAN);
        throw new SoruModelHatasi('sunucu');
      }
      g.parca('Merhaba ');
      if (davranis.tur === 'asili') {
        await new Promise<void>((coz) => g.sinyal.addEventListener('abort', () => coz()));
        throw new SoruIptalHatasi();
      }
      g.parca('dünya');
      return { girdi: 40, cikti: 7, durdurma: davranis.tur === 'ret' ? 'refusal' : 'end_turn' };
    },
  };
}

async function hazirla(ek: Parameters<typeof ortamKur>[0], davranis: { tur: Davranis }, girdiler: SoruAkisGirdisi[] = []) {
  const o = await ortamKur({ anthropicAnahtari: 'sahte-anahtar', ...ek }, { soruIstemcisi: sahteIstemci(davranis, girdiler) });
  ortam = o;
  const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
  const tel = await telefonEsle(o, mac);
  await macKapat(o, tel, mac);
  return { o, tel };
}

/** Mac WS'i kapatır ve röle onu çevrimdışı görene dek bekler (Mac-önce yol denenmesin). */
async function macKapat(o: Ortam, tel: Telefon, mac: TestIstemci): Promise<void> {
  mac.kapat();
  await mac.kapanis;
  for (let i = 0; i < 100; i += 1) {
    const d = await istek(o.port, { yol: '/v1/durum', imza: imzaOf(o, tel) });
    if ((d.govde as { macCevrimici: boolean }).macCevrimici === false) return;
    await new Promise((coz) => setTimeout(coz, 10));
  }
  throw new Error('Mac çevrimdışı olmadı');
}

const imzaOf = (o: Ortam, tel: Telefon) => ({ cihazId: tel.id, edGizli: tel.e.gizli, zaman: o.saat.simdi++ });

function sseAyristir(metin: string): { olay: string; veri: unknown }[] {
  return metin
    .split('\n\n')
    .filter((p) => p.trim().length > 0)
    .map((p) => {
      const olay = /^event: (.+)$/m.exec(p)?.[1] ?? '';
      const veri = JSON.parse(/^data: (.+)$/m.exec(p)?.[1] ?? 'null') as unknown;
      return { olay, veri };
    });
}

const KAYNAK = { olay: 'kaynak', veri: { kaynak: 'anthropic' } };
const soruGovdesi = { mesajlar: [{ rol: 'kullanici', metin: 'Bir soru' }] };
const bayt = (m: string) => Buffer.byteLength(m, 'utf8');

describe('soru', () => {
  it('SSE parca/bitti; istemciye model, tavan ve sistem istemi gider; bütçe kesinleşir', async () => {
    const girdiler: SoruAkisGirdisi[] = [];
    const { o, tel } = await hazirla({}, { tur: 'normal' }, girdiler);
    const g = {
      mesajlar: [
        { rol: 'kullanici', metin: 'Bir soru' },
        { rol: 'asistan', metin: 'Bir yanıt' },
        { rol: 'kullanici', metin: 'İkinci soru' },
      ],
    };
    const yanit = await istek(o.port, { yol: '/v1/soru', govde: g, imza: imzaOf(o, tel) });
    expect(yanit.durum).toBe(200);
    expect(yanit.basliklar.get('content-type')).toContain('text/event-stream');
    const olaylar = sseAyristir(yanit.metin);
    expect(olaylar.slice(0, 3)).toEqual([
      { olay: 'kaynak', veri: { kaynak: 'anthropic' } },
      { olay: 'parca', veri: { metin: 'Merhaba ' } },
      { olay: 'parca', veri: { metin: 'dünya' } },
    ]);
    expect(olaylar[3]?.olay).toBe('bitti');
    expect(olaylar[3]?.veri).toMatchObject({ girdi: 40, cikti: 7, kalan: 100_000 - 47 });
    const ilk = girdiler[0];
    expect(ilk?.model).toBe('claude-sonnet-5-5');
    expect(ilk?.maxTokens).toBe(1024);
    expect(ilk?.sistem).toBe(SISTEM_ISTEMI);
    expect(ilk?.sistem).toContain(ONERILEN_IS_ONEKI);
    expect(ilk?.mesajlar.map((m) => m.rol)).toEqual(['user', 'assistant', 'user']);
    const butce = await istek(o.port, { yol: '/v1/soru/butce', imza: imzaOf(o, tel) });
    expect(butce.govde).toEqual({
      etkin: true, tavan: 100_000, kullanilan: 47, kalan: 100_000 - 47,
      yenilenme: gunBilgisi(o.saat.simdi, 'Europe/Istanbul').yenilenme, saatlikKalan: 29,
    });
  });

  it('tavan aşımı soru_tavan (429), saatlik sınır soru_saatlik (429)', async () => {
    const { o, tel } = await hazirla({ gunlukTokenTavani: 1000 }, { tur: 'normal' });
    const tavan = await istek(o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(o, tel) });
    expect(tavan.durum).toBe(429);
    expect((tavan.govde as { hata: { kod: string } }).hata.kod).toBe('soru_tavan');
    await o.role.kapat();

    const s = await hazirla({ soruSaatlik: 1 }, { tur: 'normal' });
    expect((await istek(s.o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(s.o, s.tel) })).durum).toBe(200);
    const ikinci = await istek(s.o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(s.o, s.tel) });
    expect(ikinci.durum).toBe(429);
    expect((ikinci.govde as { hata: { kod: string } }).hata.kod).toBe('soru_saatlik');
    // Bir saat sonra yeniden açılır.
    s.o.saat.simdi += 3_600_000;
    expect((await istek(s.o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(s.o, s.tel) })).durum).toBe(200);
  });

  it('API anahtarı yoksa soru_kapali (503); bütçe etkin=false', async () => {
    const o = await ortamKur();
    ortam = o;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const tel = await telefonEsle(o, mac);
    await macKapat(o, tel, mac);
    const r = await istek(o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(o, tel) });
    expect(r.durum).toBe(503);
    expect((r.govde as { hata: { kod: string } }).hata.kod).toBe('soru_kapali');
    expect((await istek(o.port, { yol: '/v1/soru/butce', imza: imzaOf(o, tel) })).govde).toMatchObject({ etkin: false });
  });

  it('refusal → hata soru_ret; model hatası → hata soru_model_hatasi ve ayırma serbest', async () => {
    const davranis: { tur: Davranis } = { tur: 'ret' };
    const { o, tel } = await hazirla({}, davranis);
    const ret = sseAyristir((await istek(o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(o, tel) })).metin);
    expect(ret.at(-1)).toEqual({ olay: 'hata', veri: { kod: 'soru_ret' } });
    davranis.tur = 'hata';
    const hata = sseAyristir((await istek(o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(o, tel) })).metin);
    expect(hata).toEqual([KAYNAK, { olay: 'hata', veri: { kod: 'soru_model_hatasi' } }]);
    const butce = await istek(o.port, { yol: '/v1/soru/butce', imza: imzaOf(o, tel) });
    expect(butce.govde).toMatchObject({ kullanilan: 47 });
  });

  it('parça aktıktan sonra model hatası: girdi tahmini + akan bayt işlenir, ayırmayla sınırlı', async () => {
    const davranis: { tur: Davranis } = { tur: 'yarim_hata' };
    const { o, tel } = await hazirla({}, davranis);
    const girdiTahmini = bayt(SISTEM_ISTEMI) + bayt('Bir soru') + 2 * 16;
    const ayirma = girdiTahmini + 1024;
    const butceAl = async () =>
      (await istek(o.port, { yol: '/v1/soru/butce', imza: imzaOf(o, tel) })).govde as { kullanilan: number; kalan: number; saatlikKalan: number };
    const once = await butceAl();

    const yarim = sseAyristir((await istek(o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(o, tel) })).metin);
    expect(yarim.at(-1)).toEqual({ olay: 'hata', veri: { kod: 'soru_model_hatasi' } });
    const b1 = await butceAl();
    const k1 = girdiTahmini + bayt(COK_BAYTLI);
    expect(bayt(COK_BAYTLI)).toBeGreaterThan(COK_BAYTLI.length);
    expect(b1).toMatchObject({ kullanilan: k1, kalan: 100_000 - k1, saatlikKalan: once.saatlikKalan - 1 });

    davranis.tur = 'tasan_hata';
    expect(bayt(TASAN)).toBeGreaterThan(1024);
    const tasan = sseAyristir((await istek(o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(o, tel) })).metin);
    expect(tasan.at(-1)).toEqual({ olay: 'hata', veri: { kod: 'soru_model_hatasi' } });
    const b2 = await butceAl();
    expect(b2).toMatchObject({ kullanilan: k1 + ayirma, kalan: 100_000 - k1 - ayirma, saatlikKalan: once.saatlikKalan - 2 });
  });

  it('ilk parçadan önce akış hatası: girdi işlenmiş sayılır, bütçeye iade edilmez', async () => {
    const { o, tel } = await hazirla({}, { tur: 'akis_hatasi' });
    const girdiTahmini = bayt(SISTEM_ISTEMI) + bayt('Bir soru') + 2 * 16;
    const olaylar = sseAyristir((await istek(o.port, { yol: '/v1/soru', govde: soruGovdesi, imza: imzaOf(o, tel) })).metin);
    expect(olaylar).toEqual([KAYNAK, { olay: 'hata', veri: { kod: 'soru_model_hatasi' } }]);
    const butce = await istek(o.port, { yol: '/v1/soru/butce', imza: imzaOf(o, tel) });
    expect(butce.govde).toMatchObject({ kullanilan: girdiTahmini, kalan: 100_000 - girdiTahmini });
  });

  it('istemci koparsa ayrılan kullanılmış sayılır', async () => {
    const { o, tel } = await hazirla({}, { tur: 'asili' });
    const govde = JSON.stringify(soruGovdesi);
    const zaman = o.saat.simdi++;
    const basliklar = await istekImzala({ yontem: 'POST', yolVeSorgu: '/v1/soru', zaman, govde, cihazId: tel.id, edGizli: tel.e.gizli });
    const denetci = new AbortController();
    const yanit = await fetch(`http://127.0.0.1:${o.port}/v1/soru`, {
      method: 'POST',
      headers: { ...basliklar, 'Content-Type': 'application/json' },
      body: govde,
      signal: denetci.signal,
    });
    const okuyucu = yanit.body?.getReader();
    const ilk = await okuyucu?.read();
    expect(new TextDecoder().decode(ilk?.value)).toContain('Merhaba');
    denetci.abort();
    const beklenen = bayt(SISTEM_ISTEMI) + bayt('Bir soru') + 2 * 16 + 1024;
    for (let i = 0; i < 50; i++) {
      const b = await istek(o.port, { yol: '/v1/soru/butce', imza: imzaOf(o, tel) });
      if ((b.govde as { kullanilan: number }).kullanilan === beklenen) return;
      await new Promise((coz) => setTimeout(coz, 20));
    }
    throw new Error('ayrılan kullanılmış sayılmadı');
  });

  it('tahmin üst sınırdır: sistem istemi ve çok baytlı metin sayılır, tavan çağrıdan önce korunur', async () => {
    const girdiler: SoruAkisGirdisi[] = [];
    const metin = 'Çğüşöı 🙂 '.repeat(200);
    const g = { mesajlar: [{ rol: 'kullanici', metin }] };
    const tahmin = bayt(SISTEM_ISTEMI) + bayt(metin) + 2 * 16 + 1024;
    // Eski hesap (karakter/3, sistem istemi yok) bu tavanın altında kalırdı.
    expect(Math.ceil(metin.length / 3) + 1024).toBeLessThan(tahmin - 1);
    const { o, tel } = await hazirla({ gunlukTokenTavani: tahmin - 1 }, { tur: 'normal' }, girdiler);
    const ret = await istek(o.port, { yol: '/v1/soru', govde: g, imza: imzaOf(o, tel) });
    expect(ret.durum).toBe(429);
    expect((ret.govde as { hata: { kod: string } }).hata.kod).toBe('soru_tavan');
    expect(girdiler).toHaveLength(0);
    await o.role.kapat();
    const s = await hazirla({ gunlukTokenTavani: tahmin }, { tur: 'normal' }, girdiler);
    expect((await istek(s.o.port, { yol: '/v1/soru', govde: g, imza: imzaOf(s.o, s.tel) })).durum).toBe(200);
    expect(girdiler).toHaveLength(1);
  });

  it('gün anahtarı Europe/Istanbul takvim gününe göre', () => {
    // 2027-01-14T21:30Z = İstanbul 15 Ocak 00:30.
    const an = Date.UTC(2027, 0, 14, 21, 30);
    const g = gunBilgisi(an, 'Europe/Istanbul');
    expect(g.gun).toBe('2027-01-15');
    expect(g.yenilenme).toBe(Date.UTC(2027, 0, 15, 21, 0));
  });
});
