import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { b64e, ed25519Imzala, kimlikUret, utf8, wsKanitMesaji, type KriptoAnahtari } from '@ofis/mobil-protokol';
import { elSikis, istek, ortamKur, TestIstemci, telefonEsle, telZarfi, ucUret, type Ortam } from './yardimci.js';

let ortam: Ortam | null = null;
afterEach(async () => {
  await ortam?.role.kapat();
  ortam = null;
});

async function kanitGonder(port: number, rol: 'mac' | 'tel', kimlik: string, imzalayan: KriptoAnahtari): Promise<TestIstemci> {
  const i = await TestIstemci.ac(port);
  i.gonder({ t: 'merhaba', rol, kimlik, surum: 1 });
  const meydan = await i.bekle('meydan');
  const imza = await ed25519Imzala(imzalayan, utf8(wsKanitMesaji(rol, kimlik, meydan.nonce, meydan.zaman)));
  i.gonder({ t: 'kanit', imza: b64e(imza) });
  return i;
}

describe('WS el sıkışma', () => {
  it('doğru Mac ve telefon kanıtı hazir alır; karşı varlık bildirilir', async () => {
    ortam = await ortamKur();
    const mac = await elSikis(ortam.port, 'mac', 'mac', ortam.mac.e.gizli);
    const tel = await telefonEsle(ortam, mac);
    const telWs = await elSikis(ortam.port, 'tel', tel.id, tel.e.gizli);
    // Mac'e telefonun çevrimiçi olduğu bildirilir.
    await mac.bekle('karsi', (c) => c.cevrimici);
    telWs.kapat();
    await mac.bekle('karsi', (c) => !c.cevrimici && c.sonGorulme !== null);
    mac.kapat();
  });

  it('yanlış imza 4401 ile kapanır', async () => {
    ortam = await ortamKur();
    const yabanci = await ucUret();
    const i = await kanitGonder(ortam.port, 'mac', 'mac', yabanci.e.gizli);
    expect(await i.kapanis).toBe(4401);
  });

  it('kayıtsız cihaz 4401, iptal cihaz 4403', async () => {
    ortam = await ortamKur();
    const yabanci = await ucUret();
    const kayitsiz = await kanitGonder(ortam.port, 'tel', kimlikUret(), yabanci.e.gizli);
    expect(await kayitsiz.kapanis).toBe(4401);

    const mac = await elSikis(ortam.port, 'mac', 'mac', ortam.mac.e.gizli);
    const tel = await telefonEsle(ortam, mac);
    mac.gonder({ t: 'cihaz.iptal', cihazId: tel.id });
    await mac.esitle();
    const iptal = await kanitGonder(ortam.port, 'tel', tel.id, tel.e.gizli);
    expect(await iptal.kapanis).toBe(4403);
    mac.kapat();
  });

  it('ikinci doğrulanmış bağlantı ilkini 4409 ile kapatır', async () => {
    ortam = await ortamKur();
    const ilk = await elSikis(ortam.port, 'mac', 'mac', ortam.mac.e.gizli);
    const ikinci = await elSikis(ortam.port, 'mac', 'mac', ortam.mac.e.gizli);
    expect(await ilk.kapanis).toBe(4409);
    await ikinci.esitle();
    ikinci.kapat();
  });

  it('Mac anahtarı yapılandırılmamışsa Mac bağlantısı 4401', async () => {
    ortam = await ortamKur({ macAnahtari: null });
    const i = await kanitGonder(ortam.port, 'mac', 'mac', ortam.mac.e.gizli);
    expect(await i.kapanis).toBe(4401);
  });

  it('geçersiz JSON 4400; nabız sessizliği 4408; kanıt süresi 4401', async () => {
    ortam = await ortamKur();
    const bozuk = await TestIstemci.ac(ortam.port);
    bozuk.soket.send('{bozuk');
    expect(await bozuk.kapanis).toBe(4400);

    const sessiz = await elSikis(ortam.port, 'mac', 'mac', ortam.mac.e.gizli);
    const yarim = await TestIstemci.ac(ortam.port);
    yarim.gonder({ t: 'merhaba', rol: 'mac', kimlik: 'mac', surum: 1 });
    await yarim.bekle('meydan');
    ortam.saat.simdi += 61_000;
    ortam.role.tikler.kisa();
    expect(await sessiz.kapanis).toBe(4408);
    expect(await yarim.kapanis).toBe(4401);
  });

  it('telefon Mac çerçevesi gönderirse hata yetkisiz', async () => {
    ortam = await ortamKur();
    const mac = await elSikis(ortam.port, 'mac', 'mac', ortam.mac.e.gizli);
    const tel = await telefonEsle(ortam, mac);
    const telWs = await elSikis(ortam.port, 'tel', tel.id, tel.e.gizli);
    telWs.gonder({ t: 'cihaz.iptal', cihazId: tel.id });
    expect((await telWs.bekle('hata')).kod).toBe('yetkisiz');
    telWs.kapat();
    mac.kapat();
  });
});

describe('cihaz iptali', () => {
  it('iptal sonrası HTTP 403, WS 4403, soru 403; bekleyen zarf ve push silinir', async () => {
    ortam = await ortamKur({ anthropicAnahtari: 'sahte' }, { soruIstemcisi: { akis: () => Promise.reject(new Error('çağrılmamalı')) } });
    const o = ortam;
    const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const tel = await telefonEsle(o, mac);
    const imza = () => ({ cihazId: tel.id, edGizli: tel.e.gizli, zaman: o.saat.simdi });
    // Mac çevrimdışı değil ama zarf kuyruğa yazılır (teslim edilene dek).
    const zarf = await telZarfi(o, tel);
    expect((await istek(o.port, { yol: '/v1/zarf', govde: zarf, imza: imza() })).durum).toBe(202);
    await mac.bekle('zarf', (c) => c.zarf.id === zarf.id);
    mac.gonder({
      t: 'push.plan', cihazId: tel.id, ufukBitis: o.saat.simdi + 86_400_000,
      ogeler: [{ pushId: kimlikUret(), zaman: o.saat.simdi + 60_000, govde: 'QUJD', ttlSn: 600, aciliyet: 'normal', ertele: null }],
    });
    await mac.esitle();
    const telWs = await elSikis(o.port, 'tel', tel.id, tel.e.gizli);

    mac.gonder({ t: 'cihaz.iptal', cihazId: tel.id });
    expect(await telWs.kapanis).toBe(4403);
    await mac.esitle();

    const durum = await istek(o.port, { yol: '/v1/durum', imza: imza() });
    expect(durum.durum).toBe(403);
    expect(durum.govde).toEqual({ hata: { kod: 'cihaz_iptal', mesaj: 'cihaz_iptal' } });
    const soru = await istek(o.port, { yol: '/v1/soru', govde: { mesajlar: [{ rol: 'kullanici', metin: 'merhaba' }] }, imza: imza() });
    expect(soru.durum).toBe(403);
    // Mac bekleyenleri istediğinde iptal cihazın zarfı yok.
    mac.gonder({ t: 'bekleyenler', en: 10 });
    expect((await mac.bekle('bekleyen.bitti')).kalan).toBe(0);
    expect(mac.mesajlar.filter((m) => m.t === 'zarf')).toHaveLength(0);
    const db = new DatabaseSync(`${o.dizin}/role.db`, { readOnly: true });
    expect(db.prepare('SELECT COUNT(*) AS n FROM push_plan').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM zarf').get()).toEqual({ n: 0 });
    db.close();
    mac.kapat();
  });
});
