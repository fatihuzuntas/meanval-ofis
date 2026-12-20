// Mac-önce soru yolu (röle): Mac çevrimiçiyse önce ona denenir; ilk parçadan önce ret/süre/kopma → API'ye düşer,
// sonra hata → SSE soru_model_hatasi. Bütçe yalnız API yoluna işlenir; log satırlarında metin yok.
import { afterEach, describe, expect, it } from 'vitest';
import { istekImzala, kimlikUret } from '@ofis/mobil-protokol';
import type { SoruIstemcisi } from '../src/soru/istemci.js';
import { elSikis, istek, ortamKur, telefonEsle, type Ortam, type Telefon, type TestIstemci } from './yardimci.js';

let ortam: Ortam | null = null;
afterEach(async () => {
  await ortam?.role.kapat();
  ortam = null;
});

const SORU = 'Gizli soru metni';
const MAC_YANITI = 'Mac yanıt metni';
const API_YANITI = 'API yanıt metni';
const govde = { mesajlar: [{ rol: 'kullanici', metin: SORU }] };

function sahteApi(sayac: { n: number }): SoruIstemcisi {
  return {
    async akis(g) {
      sayac.n += 1;
      g.parca(API_YANITI);
      return { girdi: 10, cikti: 5, durdurma: 'end_turn' };
    },
  };
}

async function kur(ek: { anahtar?: boolean; kabulMs?: number } = {}) {
  const api = { n: 0 };
  const o = await ortamKur(
    { soruSaglayici: 'gemini', geminiAnahtari: ek.anahtar === false ? null : 'sahte' },
    { soruIstemcisi: sahteApi(api), soruMacSureleri: { kabulMs: ek.kabulMs ?? 400, yanitMs: 400 } },
  );
  ortam = o;
  const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
  const tel = await telefonEsle(o, mac);
  return { o, mac, tel, api };
}

const imzaOf = (o: Ortam, tel: Telefon) => ({ cihazId: tel.id, edGizli: tel.e.gizli, zaman: o.saat.simdi++ });
const sor = (o: Ortam, tel: Telefon) => istek(o.port, { yol: '/v1/soru', govde, imza: imzaOf(o, tel) });

function olaylar(metin: string): { olay: string; veri: unknown }[] {
  return metin.split('\n\n').filter((p) => p.trim() !== '').map((p) => ({
    olay: /^event: (.+)$/m.exec(p)?.[1] ?? '',
    veri: JSON.parse(/^data: (.+)$/m.exec(p)?.[1] ?? 'null') as unknown,
  }));
}

const kullanilan = async (o: Ortam, tel: Telefon) =>
  ((await istek(o.port, { yol: '/v1/soru/butce', imza: imzaOf(o, tel) })).govde as { kullanilan: number; etkin: boolean });

async function apiyeDustu(metin: string): Promise<void> {
  expect(olaylar(metin).slice(0, 2)).toEqual([
    { olay: 'kaynak', veri: { kaynak: 'gemini' } },
    { olay: 'parca', veri: { metin: API_YANITI } },
  ]);
}

describe('Mac-önce soru', () => {
  it('Mac çevrimdışı: API yolu, kaynak gemini, bütçe işlenir', async () => {
    const { o, mac, tel, api } = await kur();
    mac.kapat();
    await mac.kapanis;
    for (let i = 0; i < 100; i += 1) {
      const d = await istek(o.port, { yol: '/v1/durum', imza: imzaOf(o, tel) });
      if ((d.govde as { macCevrimici: boolean }).macCevrimici === false) break;
      await new Promise((coz) => setTimeout(coz, 10));
    }
    const r = await sor(o, tel);
    await apiyeDustu(r.metin);
    expect(api.n).toBe(1);
    expect((await kullanilan(o, tel)).kullanilan).toBe(15);
  });

  it('kabul + parça + bitti: kaynak mac, API çağrılmaz, bütçe değişmez', async () => {
    const { o, mac, tel, api } = await kur();
    const p = sor(o, tel);
    const s = await mac.bekle('soru.sor');
    expect(s.mesajlar).toEqual(govde.mesajlar);
    mac.gonder({ t: 'soru.kabul', soruId: s.soruId });
    mac.gonder({ t: 'soru.parca', soruId: s.soruId, metin: MAC_YANITI });
    mac.gonder({ t: 'soru.bitti', soruId: s.soruId, girdi: 5, cikti: 6 });
    const r = await p;
    const o2 = olaylar(r.metin);
    expect(o2.slice(0, 2)).toEqual([
      { olay: 'kaynak', veri: { kaynak: 'mac' } },
      { olay: 'parca', veri: { metin: MAC_YANITI } },
    ]);
    expect(o2[2]).toMatchObject({ olay: 'bitti', veri: { girdi: 5, cikti: 6, kalan: 100_000 } });
    expect(api.n).toBe(0);
    expect((await kullanilan(o, tel)).kullanilan).toBe(0);
    // Log: metin yok; sonuç kodu ve yön var.
    const log = o.loglar.join('\n');
    expect(log).not.toContain(SORU);
    expect(log).not.toContain(MAC_YANITI);
    expect(log).toMatch(/"olay":"soru","kimlik":"[^"]+","yon":"mac","kod":"mac_bitti"/);
  });

  it('Mac ret (limitli): API yoluna düşülür', async () => {
    const { o, mac, tel, api } = await kur();
    const p = sor(o, tel);
    const s = await mac.bekle('soru.sor');
    mac.gonder({ t: 'soru.ret', soruId: s.soruId, neden: 'limitli' });
    await apiyeDustu((await p).metin);
    expect(api.n).toBe(1);
    expect(o.loglar.some((l) => l.includes('"olay":"soru.mac"') && l.includes('"kod":"limitli"'))).toBe(true);
  });

  it('Mac sessiz: süre dolunca soru.iptal gider ve API yolu çalışır', async () => {
    const { o, mac, tel, api } = await kur({ kabulMs: 80 });
    const p = sor(o, tel);
    const s = await mac.bekle('soru.sor');
    await mac.bekle('soru.iptal', (c) => c.soruId === s.soruId);
    await apiyeDustu((await p).metin);
    expect(api.n).toBe(1);
  });

  it('kabulden sonra ilk parçadan önce ret ya da süre: API yolu; süre dolarsa iptal', async () => {
    const { o, mac, tel, api } = await kur();
    const p1 = sor(o, tel);
    const s1 = await mac.bekle('soru.sor');
    mac.gonder({ t: 'soru.kabul', soruId: s1.soruId });
    mac.gonder({ t: 'soru.ret', soruId: s1.soruId, neden: 'hata' });
    await apiyeDustu((await p1).metin);
    const p2 = sor(o, tel);
    const s2 = await mac.bekle('soru.sor');
    mac.gonder({ t: 'soru.kabul', soruId: s2.soruId });
    await mac.bekle('soru.iptal', (c) => c.soruId === s2.soruId, 2000);
    await apiyeDustu((await p2).metin);
    // Boş bitti de düşürür.
    const p3 = sor(o, tel);
    const s3 = await mac.bekle('soru.sor');
    mac.gonder({ t: 'soru.kabul', soruId: s3.soruId });
    mac.gonder({ t: 'soru.bitti', soruId: s3.soruId, girdi: 0, cikti: 0 });
    await apiyeDustu((await p3).metin);
    expect(api.n).toBe(3);
  });

  it('ilk parçadan sonra Mac koparsa SSE soru_model_hatasi; API çağrılmaz', async () => {
    const { o, mac, tel, api } = await kur();
    const p = sor(o, tel);
    const s = await mac.bekle('soru.sor');
    mac.gonder({ t: 'soru.kabul', soruId: s.soruId });
    mac.gonder({ t: 'soru.parca', soruId: s.soruId, metin: MAC_YANITI });
    await mac.esitle();
    mac.kapat();
    const o2 = olaylar((await p).metin);
    expect(o2.at(-1)).toEqual({ olay: 'hata', veri: { kod: 'soru_model_hatasi' } });
    expect(o2[0]).toEqual({ olay: 'kaynak', veri: { kaynak: 'mac' } });
    expect(api.n).toBe(0);
  });

  it('telefon koparsa Mac’e soru.iptal gider, API çağrılmaz, sonuç kopuk', async () => {
    const { o, mac, tel, api } = await kur();
    const metin = JSON.stringify(govde);
    const basliklar = await istekImzala({ yontem: 'POST', yolVeSorgu: '/v1/soru', govde: metin, ...imzaOf(o, tel) });
    const denetci = new AbortController();
    const p = fetch(`http://127.0.0.1:${o.port}/v1/soru`, {
      method: 'POST', headers: { ...basliklar, 'Content-Type': 'application/json' }, body: metin, signal: denetci.signal,
    }).catch(() => null);
    const s = await mac.bekle('soru.sor');
    denetci.abort();
    await p;
    await mac.bekle('soru.iptal', (c) => c.soruId === s.soruId);
    for (let i = 0; i < 50 && !o.loglar.some((l) => l.includes('"kod":"kopuk"')); i += 1) await new Promise((coz) => setTimeout(coz, 10));
    expect(o.loglar.some((l) => l.includes('"olay":"soru"') && l.includes('"yon":"mac"') && l.includes('"kod":"kopuk"'))).toBe(true);
    expect(api.n).toBe(0);
  });

  it('Mac’te soru varken ikinci soru doğrudan API’ye gider', async () => {
    const { o, mac, tel, api } = await kur();
    const p1 = sor(o, tel);
    const s1 = await mac.bekle('soru.sor');
    mac.gonder({ t: 'soru.kabul', soruId: s1.soruId });
    await mac.esitle();
    await apiyeDustu((await sor(o, tel)).metin);
    expect(api.n).toBe(1);
    mac.gonder({ t: 'soru.parca', soruId: s1.soruId, metin: MAC_YANITI });
    mac.gonder({ t: 'soru.bitti', soruId: s1.soruId, girdi: 1, cikti: 1 });
    expect(olaylar((await p1).metin)[0]).toEqual({ olay: 'kaynak', veri: { kaynak: 'mac' } });
  });

  it('tel rolü soru.parca gönderemez; yanlış soruId yok sayılır, bağlantı açık kalır', async () => {
    const { o, mac, tel } = await kur();
    const telWs: TestIstemci = await elSikis(o.port, 'tel', tel.id, tel.e.gizli);
    telWs.gonder({ t: 'soru.parca', soruId: kimlikUret(), metin: 'x' });
    await telWs.bekle('hata', (c) => c.kod === 'yetkisiz');
    mac.gonder({ t: 'soru.parca', soruId: kimlikUret(), metin: 'x' });
    await mac.esitle();
    telWs.kapat();
  });

  it('API anahtarı yok + Mac çevrimiçi: bütçe etkin; Mac reddederse 503 soru_kapali', async () => {
    const { o, mac, tel, api } = await kur({ anahtar: false });
    expect((await kullanilan(o, tel)).etkin).toBe(true);
    const p = sor(o, tel);
    const s = await mac.bekle('soru.sor');
    mac.gonder({ t: 'soru.ret', soruId: s.soruId, neden: 'kota_esigi' });
    const r = await p;
    expect(r.durum).toBe(503);
    expect((r.govde as { hata: { kod: string } }).hata.kod).toBe('soru_kapali');
    expect(api.n).toBe(0);
  });
});
