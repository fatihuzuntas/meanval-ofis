import { afterEach, describe, expect, it } from 'vitest';
import {
  altKripto,
  b64d,
  b64e,
  kimlikUret,
  rastgeleBaytlar,
  utf8,
  utf8Coz,
  vapidAnahtarUret,
  webPushSifrele,
  type KriptoAnahtari,
  type PushOgesi,
} from '@ofis/mobil-protokol';
import type { FetchFn } from '../src/push/gonderici.js';
import { elSikis, istek, ortamKur, telefonEsle, type Ortam, type Telefon, type TestIstemci } from './yardimci.js';

let ortam: Ortam | null = null;
afterEach(async () => {
  await ortam?.role.kapat();
  ortam = null;
});

type Cagri = { url: string; basliklar: Record<string, string>; govde: Uint8Array };

function sahteFetch(durumlar: number[]): { fetchFn: FetchFn; cagrilar: Cagri[] } {
  const cagrilar: Cagri[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    cagrilar.push({ url, basliklar: init.headers, govde: init.body });
    return { status: durumlar.shift() ?? 201 };
  };
  return { fetchFn, cagrilar };
}

async function uaAnahtarlari(): Promise<{ p256dh: string; auth: string }> {
  const cift = (await altKripto().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as {
    publicKey: KriptoAnahtari;
  };
  const ham = new Uint8Array(await altKripto().exportKey('raw', cift.publicKey));
  return { p256dh: b64e(ham), auth: b64e(rastgeleBaytlar(16)) };
}

async function jwtDogrula(yetki: string, acik: string, aud: string): Promise<boolean> {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(yetki);
  if (m === null || m[2] !== acik) return false;
  const [b, i, imza] = (m[1] ?? '').split('.');
  const iddia = JSON.parse(utf8Coz(b64d(i ?? ''))) as { aud: string; exp: number; sub: string };
  if (iddia.aud !== aud || iddia.sub !== 'mailto:test@example.invalid') return false;
  const anahtar = await altKripto().importKey('raw', b64d(acik), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return altKripto().verify({ name: 'ECDSA', hash: 'SHA-256' }, anahtar, b64d(imza ?? ''), utf8(`${b}.${i}`));
}

const UC = 'https://fcm.googleapis.com/fcm/send/abc123';

async function hazirla(durumlar: number[] = []) {
  const vapid = await vapidAnahtarUret();
  const sahte = sahteFetch(durumlar);
  const o = await ortamKur(
    { vapid: { acik: vapid.acik, gizliD: vapid.gizliD, konu: 'mailto:test@example.invalid' } },
    { fetchFn: sahte.fetchFn },
  );
  ortam = o;
  const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
  const tel = await telefonEsle(o, mac);
  const imza = () => ({ cihazId: tel.id, edGizli: tel.e.gizli, zaman: o.saat.simdi++ });
  const abone = await istek(o.port, { yol: '/v1/push/abone', govde: { endpoint: UC }, imza: imza() });
  expect(abone.govde).toEqual({ tamam: true });
  expect((await mac.bekle('push.durum')).durum).toBe('gecerli');
  return { o, mac, tel, sahte, vapid, imza };
}

async function oge(o: Ortam, zamanFarki: number, ek: Partial<PushOgesi> = {}): Promise<PushOgesi> {
  const ua = await uaAnahtarlari();
  const govde = await webPushSifrele({ ...ua, duzMetin: utf8(JSON.stringify({ v: 1, baslik: 'Sabah hatırlatması' })) });
  return {
    pushId: kimlikUret(), zaman: o.saat.simdi + zamanFarki, govde: b64e(govde), ttlSn: 600, aciliyet: 'high',
    konu: 'ilac', ertele: { dk: 10, hak: 1 }, ...ek,
  };
}

async function plan(mac: TestIstemci, tel: Telefon, ogeler: PushOgesi[], ufukBitis: number): Promise<void> {
  mac.gonder({ t: 'push.plan', cihazId: tel.id, ogeler, ufukBitis });
  await mac.esitle();
}

describe('push', () => {
  it('zamanı gelen öğe doğru başlıklarla ve aynı gövdeyle gider; plan atomik değişir', async () => {
    const { o, mac, tel, sahte, vapid, imza } = await hazirla();
    const a = await oge(o, 60_000);
    const b = await oge(o, 120_000);
    await plan(mac, tel, [a, b], o.saat.simdi + 7 * 86_400_000);
    const tam = await oge(o, 60_000, { ertele: null, aciliyet: 'normal' });
    const c: PushOgesi = { pushId: tam.pushId, zaman: tam.zaman, govde: tam.govde, ttlSn: tam.ttlSn, aciliyet: tam.aciliyet, ertele: null };
    // Yeni plan eskiyi tamamen değiştirir: yalnız c kalır.
    const ufuk = o.saat.simdi + 6 * 86_400_000;
    await plan(mac, tel, [c], ufuk);
    o.saat.simdi += 30_000;
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(0);
    o.saat.simdi += 200_000;
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(1);
    const cagri = sahte.cagrilar[0];
    expect(cagri?.url).toBe(UC);
    expect(cagri?.basliklar).toMatchObject({
      TTL: '600', Urgency: 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    });
    expect(cagri?.basliklar.Topic).toBeUndefined();
    expect(b64e(cagri?.govde ?? new Uint8Array())).toBe(c.govde);
    expect(await jwtDogrula(cagri?.basliklar.Authorization ?? '', vapid.acik, 'https://fcm.googleapis.com')).toBe(true);
    // Gönderilen öğe tekrar gönderilmez.
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(1);
    const durum = await istek(o.port, { yol: '/v1/durum', imza: imza() });
    expect(durum.govde).toMatchObject({ pushPlaniBitis: ufuk, pushDurumu: 'gecerli' });
    mac.kapat();
  });

  it('410 → push.durum gecersiz_uc; 5xx → yeniden dene; ttl dolunca bırakılır', async () => {
    const { o, mac, tel, sahte } = await hazirla([503, 201, 410]);
    const a = await oge(o, 0, { ttlSn: 3600 });
    await plan(mac, tel, [a], o.saat.simdi + 86_400_000);
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(1);
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(1); // 1 dk beklemede
    o.saat.simdi += 61_000;
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(2); // 201
    mac.gonder({ t: 'push.simdi', cihazId: tel.id, oge: await oge(o, 0) });
    expect((await mac.bekle('push.durum')).durum).toBe('gecersiz_uc');
    expect(sahte.cagrilar).toHaveLength(3);
    // Uç geçersizken gönderim durur.
    mac.gonder({ t: 'push.simdi', cihazId: tel.id, oge: await oge(o, 0) });
    await mac.esitle();
    expect(sahte.cagrilar).toHaveLength(3);
    mac.kapat();
  });

  it('ertele: hak düşer ve aynı gövde yeniden gönderilir; hak 0 hata; bilinmeyen öğe 404', async () => {
    const { o, mac, tel, sahte, imza } = await hazirla();
    const a = await oge(o, 0, { ertele: { dk: 10, hak: 1 } });
    mac.gonder({ t: 'push.simdi', cihazId: tel.id, oge: a });
    await mac.esitle();
    expect(sahte.cagrilar).toHaveLength(1);
    const r = await istek(o.port, { yol: '/v1/push/ertele', govde: { pushId: a.pushId }, imza: imza() });
    expect(r.govde).toEqual({ yeniZaman: o.saat.simdi + 600_000, kalanHak: 0 });
    // Yeni planda aynı kimlik varsa ertelenmiş öğe korunur (yeniden yazılmaz).
    await plan(mac, tel, [a], o.saat.simdi + 86_400_000);
    o.saat.simdi += 600_000;
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(2);
    expect(b64e(sahte.cagrilar[1]?.govde ?? new Uint8Array())).toBe(a.govde);
    const bitti = await istek(o.port, { yol: '/v1/push/ertele', govde: { pushId: a.pushId }, imza: imza() });
    expect(bitti.durum).toBe(400);
    const yok = await istek(o.port, { yol: '/v1/push/ertele', govde: { pushId: kimlikUret() }, imza: imza() });
    expect(yok.durum).toBe(404);
    expect((yok.govde as { hata: { kod: string } }).hata.kod).toBe('push_oge_yok');
    mac.kapat();
  });

  it('plan yenilemesi zamanı gelmiş ama gönderilmemiş öğeyi silmez; gelecekteki eksik öğeyi siler', async () => {
    const { o, mac, tel, sahte } = await hazirla();
    const sabah = await oge(o, 60_000);
    const ogle = await oge(o, 3_600_000);
    await plan(mac, tel, [sabah, ogle], o.saat.simdi + 86_400_000);
    // 08.00 geçti, tik henüz çalışmadı; Mac'in yeni planı geçmiş öğeyi içermez.
    o.saat.simdi += 65_000;
    await plan(mac, tel, [], o.saat.simdi + 86_400_000);
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(1);
    expect(b64e(sahte.cagrilar[0]?.govde ?? new Uint8Array())).toBe(sabah.govde);
    // Plandan çıkan gelecekteki öğe geri çekildi.
    o.saat.simdi += 3_600_000;
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(1);
    mac.kapat();
  });

  it('ertelenmiş öğe başka kanaldaki kararla plandan çıkınca çalmaz', async () => {
    const { o, mac, tel, sahte, imza } = await hazirla();
    const a = await oge(o, 0, { ertele: { dk: 10, hak: 2 } });
    mac.gonder({ t: 'push.simdi', cihazId: tel.id, oge: a });
    await mac.esitle();
    expect(sahte.cagrilar).toHaveLength(1);
    const r = await istek(o.port, { yol: '/v1/push/ertele', govde: { pushId: a.pushId }, imza: imza() });
    expect(r.durum).toBe(200);
    // Telegram'dan "Aldım": Mac'in yeni planında öğe yok.
    await plan(mac, tel, [], o.saat.simdi + 86_400_000);
    o.saat.simdi += 700_000;
    await o.role.tikler.push();
    expect(sahte.cagrilar).toHaveLength(1);
    mac.kapat();
  });

  it('izin listesi dışındaki uç ve VAPID yokken push_kapali', async () => {
    const { o, mac, imza } = await hazirla();
    const kotu = await istek(o.port, { yol: '/v1/push/abone', govde: { endpoint: 'https://kotu.example/push' }, imza: imza() });
    expect(kotu.durum).toBe(400);
    expect((kotu.govde as { hata: { kod: string } }).hata.kod).toBe('push_gecersiz_uc');
    expect((await istek(o.port, { yol: '/v1/vapid' })).govde).toMatchObject({ acikAnahtar: expect.any(String) });
    mac.kapat();
    await o.role.kapat();
    const kapali = await ortamKur();
    ortam = kapali;
    const v = await istek(kapali.port, { yol: '/v1/vapid' });
    expect(v.durum).toBe(503);
    expect((v.govde as { hata: { kod: string } }).hata.kod).toBe('push_kapali');
  });
});
