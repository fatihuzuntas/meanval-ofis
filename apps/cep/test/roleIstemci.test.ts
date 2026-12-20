import { ed25519Dogrula, istekDogrula, utf8, WS_KAPANIS, wsKanitMesaji } from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { RoleHttp, RoleWs, wsAdresi, type WsDurumu } from '../src/cekirdek/roleIstemci.js';
import { bosalt, ElleSaat, eslenmisDepo, hataYanit, jsonYanit, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

async function wsKur() {
  const e = await eslenmisDepo(await macKur());
  const saat = new ElleSaat();
  const soketler: SahteWs[] = [];
  const durumlar: WsDurumu[] = [];
  const cerceveler: string[] = [];
  const ws = new RoleWs(
    ROLE,
    (url) => {
      const s = new SahteWs(url);
      soketler.push(s);
      return s;
    },
    { cihazId: e.cihazId, edGizli: e.tel.e.gizli },
    { durum: (d) => durumlar.push(d), cerceve: (c) => cerceveler.push(c.t) },
    saat,
    () => 0.5,
  );
  return { ...e, saat, soketler, durumlar, cerceveler, ws };
}

async function elSikis(k: Awaited<ReturnType<typeof wsKur>>, s: SahteWs) {
  s.ac();
  s.sunucudan({ t: 'meydan', nonce: 'A'.repeat(43), zaman: 5 });
  await bosalt();
  s.sunucudan({ t: 'hazir', karsi: { cevrimici: true, sonGorulme: null }, zaman: 6 });
  await bosalt();
}

describe('röle WS', () => {
  it('el sıkışma: merhaba → meydan → kanıt (Ed25519) → hazir', async () => {
    const k = await wsKur();
    k.ws.baslat();
    const s = k.soketler[0];
    if (s === undefined) throw new Error('soket yok');
    expect(s.url).toBe('wss://cep.ornek.test/v1/ws');
    await elSikis(k, s);
    expect(s.gonderilenler[0]).toEqual({ t: 'merhaba', rol: 'tel', kimlik: k.cihazId, surum: 1 });
    const kanit = s.son('kanit') as { imza: string };
    const mesaj = utf8(wsKanitMesaji('tel', k.cihazId, 'A'.repeat(43), 5));
    expect(await ed25519Dogrula(k.tel.e.acik, kanit.imza, mesaj)).toBe(true);
    expect(k.durumlar).toEqual(['baglaniyor', 'dogrulaniyor', 'canli']);
    expect(k.cerceveler).toEqual(['hazir']);
    expect(k.ws.acikMi()).toBe(true);
  });

  it('iki yanıtsız nabızda yeniden bağlanır; yanıt gelirse sürer', async () => {
    const k = await wsKur();
    k.ws.baslat();
    const s = k.soketler[0] as SahteWs;
    await elSikis(k, s);
    k.saat.ilerle(25_000);
    expect(s.son('nabiz')).toBeDefined();
    s.sunucudan({ t: 'nabiz.yanit', z: 1 });
    await bosalt();
    k.saat.ilerle(25_000 + 10_000);
    expect(s.gonderilenler.filter((c) => (c as { t: string }).t === 'nabiz')).toHaveLength(3);
    expect(k.ws.durum).toBe('canli');
    k.saat.ilerle(10_000);
    expect(s.kapatildi).not.toBeNull();
    expect(k.ws.durum).toBe('bekliyor');
    k.saat.ilerle(1_000);
    expect(k.soketler).toHaveLength(2);
  });

  it('4403 kapanışında iptal olur ve yeniden bağlanmaz', async () => {
    const k = await wsKur();
    k.ws.baslat();
    const s = k.soketler[0] as SahteWs;
    await elSikis(k, s);
    s.sunucuKapatti(WS_KAPANIS.cihazIptal);
    expect(k.ws.durum).toBe('iptal');
    k.saat.ilerle(120_000);
    expect(k.soketler).toHaveLength(1);
  });

  it('kopunca 1,2,4… sn geri çekilmeyle yeniden dener; çerçeve yalnız canlıyken gider', async () => {
    const k = await wsKur();
    k.ws.baslat();
    expect(k.ws.gonder({ t: 'nabiz', z: 1 })).toBe(false);
    (k.soketler[0] as SahteWs).sunucuKapatti(1006);
    k.saat.ilerle(999);
    expect(k.soketler).toHaveLength(1);
    k.saat.ilerle(1);
    expect(k.soketler).toHaveLength(2);
    (k.soketler[1] as SahteWs).sunucuKapatti(1006);
    k.saat.ilerle(1_999);
    expect(k.soketler).toHaveLength(2);
    k.saat.ilerle(1);
    expect(k.soketler).toHaveLength(3);
    expect(wsAdresi('http://127.0.0.1:8787')).toBe('ws://127.0.0.1:8787/v1/ws');
  });
});

describe('röle HTTP', () => {
  it('imzalı istek röle tarafında doğrulanır; hata kodu okunur', async () => {
    const e = await eslenmisDepo(await macKur());
    const simdi = 1_800_000_000_000;
    const role = new SahteRole()
      .yol('POST', '/v1/teslim', async (i) => {
        await istekDogrula({
          yontem: 'POST',
          yolVeSorgu: i.yol,
          zaman: Number(i.basliklar['x-cep-zaman']),
          govde: i.govde,
          imza: i.basliklar['x-cep-imza'] ?? '',
          edAcik: e.tel.e.acik,
          simdi,
        });
        expect(i.basliklar['x-cep-cihaz']).toBe(e.cihazId);
        return jsonYanit({ tamam: true });
      })
      .yol('GET', '/v1/durum', () => hataYanit('cihaz_iptal', 403));
    const http = new RoleHttp(ROLE, role.fetch, () => simdi, async () => ({ cihazId: e.cihazId, edGizli: e.tel.e.gizli }));
    const r = await http.istek('POST', '/v1/teslim', { govde: { idler: ['A'.repeat(22)] } });
    expect(r.status).toBe(200);
    await expect(http.istek('GET', '/v1/durum')).rejects.toMatchObject({ kod: 'cihaz_iptal', durum: 403 });
    const agsiz = new RoleHttp(ROLE, async () => Promise.reject(new TypeError('ağ')), () => simdi, async () => null);
    await expect(agsiz.istek('GET', '/v1/saglik', { imzali: false })).rejects.toMatchObject({ kod: 'ag_hatasi' });
  });
});
