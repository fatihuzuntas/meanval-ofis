import { b64e, kimlikUret } from '@ofis/mobil-protokol';
import { afterEach, expect, it, vi } from 'vitest';
import { swTestiBaslat } from './swSahte.js';
import { hataYanit, jsonYanit } from './sahte.js';

afterEach(() => vi.unstubAllGlobals());

function pencereleriKur(pencereler: object[] = []) {
  const clients = { matchAll: vi.fn().mockResolvedValue(pencereler), openWindow: vi.fn().mockResolvedValue(null) };
  Object.assign(self, { clients });
  return clients;
}

it('bildirim gövdesi açık pencereyi öne alır ve görev hedefini bildirir', async () => {
  const k = await swTestiBaslat();
  const focus = vi.fn().mockResolvedValue(undefined);
  const postMessage = vi.fn();
  const clients = pencereleriKur([{ focus, postMessage }]);
  const close = vi.fn();
  await k.olay('notificationclick', { action: '', notification: { close, tag: 'is-g1', data: { tur: 'is', pushId: kimlikUret() } } });
  expect(close).toHaveBeenCalledOnce();
  expect(clients.matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true });
  expect(focus).toHaveBeenCalledOnce();
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({ t: 'bildirim.ac', ekran: 'gorevler', gorevId: 'g1' });
  expect(clients.openWindow).not.toHaveBeenCalled();
  expect(k.role.istekler).toEqual([]);
});

it('açık pencere yoksa onay ekranını adres parçasıyla açar', async () => {
  const k = await swTestiBaslat();
  const clients = pencereleriKur();
  await k.olay('notificationclick', { action: '', notification: { close: vi.fn(), tag: 'onay', data: { tur: 'onay', pushId: kimlikUret() } } });
  expect(clients.openWindow).toHaveBeenCalledExactlyOnceWith('/#ac=onaylar');
  expect(k.role.istekler).toEqual([]);
});

it('Aldım eylemi pencere açmadan aynı hatırlatma işlemini gönderir', async () => {
  const k = await swTestiBaslat();
  const clients = pencereleriKur();
  const fireId = '0b5f3c1e-7a3d-4f6b-9c2e-1d4a5b6c7d8e';
  await k.olay('notificationclick', {
    action: 'aldim', notification: { close: vi.fn(), tag: 'hatirlatma', data: { tur: 'ilac', pushId: kimlikUret(), fireId, tabanRevizyon: 3 } },
  });
  expect(clients.matchAll).not.toHaveBeenCalled();
  expect(await k.yukuAc()).toMatchObject({ tur: 'hatirlatma.eylem', eylem: 'aldim', fireId, tabanRevizyon: 3 });
});

it.each(['onayla', 'yanitla'])('bildirimden %s işlemi gönderilmez', async (action) => {
  const k = await swTestiBaslat();
  const clients = pencereleriKur();
  await k.olay('notificationclick', { action, notification: { close: vi.fn(), tag: 'onay', data: { tur: 'onay', pushId: kimlikUret() } } });
  expect(clients.matchAll).not.toHaveBeenCalled();
  expect(k.role.istekler).toEqual([]);
});

it('başarısız Ertele arka plan eşitlemesi ister, sync aynı işlemi bitirir, her push giden kutusunu dener', async () => {
  const k = await swTestiBaslat();
  const pushId = kimlikUret();
  k.role.yol('POST', '/v1/push/ertele', () => hataYanit('ic_hata', 503));
  k.role.yol('POST', '/v1/zarf', () => hataYanit('ic_hata', 503));
  const close = vi.fn();
  await k.olay('notificationclick', {
    action: 'ertele', notification: { close, data: { tur: 'ilac', pushId, fireId: '0b5f3c1e-7a3d-4f6b-9c2e-1d4a5b6c7d8e', tabanRevizyon: 3 } },
  });
  expect(close).toHaveBeenCalledOnce();
  expect(k.register).toHaveBeenCalledWith('giden');
  const [kayit] = await k.depo.gidenListe();
  expect(kayit?.durum).toBe('telefonda');
  expect(await k.depo.ertelemeListe()).toEqual([expect.objectContaining({ pushId, islemId: kayit?.islemId })]);

  k.role.yol('POST', '/v1/push/ertele', () => jsonYanit({ yeniZaman: Date.now() + 600_000, kalanHak: 1 }));
  await expect(k.olay('sync', { tag: 'giden' })).rejects.toThrow('kuyruk bekliyor');
  expect(await k.depo.ertelemeListe()).toEqual([]);
  k.role.yol('POST', '/v1/zarf', (i) => jsonYanit({ alindi: (JSON.parse(i.govde) as { id: string }).id }));
  await k.olay('push');
  expect(k.showNotification).toHaveBeenCalledOnce();
  const zarflar = await k.depo.gidenListe();
  expect(zarflar).toEqual([expect.objectContaining({ islemId: kayit?.islemId, zarfId: kayit?.zarfId, durum: 'rolede' })]);
});

it('pushsubscriptionchange eski VAPID anahtarıyla aboneliği yeniler ve push.abone yollar', async () => {
  const k = await swTestiBaslat();
  await k.depo.pushDurumuYaz('gecersiz_uc');
  const anahtar = new Uint8Array(65).fill(4);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/yeni';
  const p256dh = new Uint8Array(65).fill(7);
  const auth = new Uint8Array(16).fill(3);
  k.subscribe.mockResolvedValue({ endpoint, getKey: (ad: string) => ad === 'auth' ? auth.buffer : p256dh.buffer });
  await k.olay('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: anahtar.buffer } } });
  expect(k.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: anahtar });
  expect(k.role.istekler.map((i) => i.yol)).toEqual(['/v1/push/abone', '/v1/zarf']);
  expect(await k.yukuAc()).toMatchObject({ tur: 'push.abone', endpoint, p256dh: b64e(p256dh), auth: b64e(auth) });
  expect(await k.depo.pushDurumuAl()).toBe('gecerli');
});

it('paylaşım navigasyonu sorguyu ağa iletmeden uygulama kabuğunu açar', async () => {
  const k = await swTestiBaslat();
  const kabuk = new Response('kabuk');
  const match = vi.fn().mockResolvedValue(kabuk);
  vi.stubGlobal('caches', { match });
  const respondWith = vi.fn();
  await k.olay('fetch', {
    request: { url: 'https://cep.ornek.test/paylas?text=ozel', method: 'GET', mode: 'navigate' }, respondWith,
  });
  expect(match).toHaveBeenCalledWith('/index.html');
  expect(await respondWith.mock.calls[0]?.[0]).toBe(kabuk);
  expect(k.role.istekler).toEqual([]);
});
