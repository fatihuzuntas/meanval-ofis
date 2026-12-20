import { b64d, b64e, kimlikUret, rastgeleBaytlar, zarfAc, type PushDuzMetin } from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { GidenKutusu } from '../src/cekirdek/gidenKutusu.js';
import {
  bildirimEylemiIsle,
  bildirimSecenekleri,
  bildirimVerisiOku,
  ertelemeleriYenidenDene,
  hatirlatmaEylemiGonder,
  pushAbone,
  pushYukuCoz,
  swOnbellekUygunMu,
  yedekBildirim,
} from '../src/cekirdek/push.js';
import { RoleHttp } from '../src/cekirdek/roleIstemci.js';
import { ElleSaat, eslenmisDepo, hataYanit, jsonYanit, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const SIMDI = 1_800_000_000_000;
const FIRE = '0b5f3c1e-7a3d-4f6b-9c2e-1d4a5b6c7d8e';

function ilacPushu(ek: Partial<PushDuzMetin> = {}): PushDuzMetin {
  return {
    v: 1,
    pushId: kimlikUret(),
    tur: 'ilac',
    baslik: 'Hatırlatma',
    govde: 'Sabah hatırlatması',
    etiket: 'ilac-sabah',
    zaman: SIMDI,
    fireId: FIRE,
    tabanRevizyon: 3,
    eylemler: ['aldim', 'ertele'],
    ...ek,
  };
}

async function kur() {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  const role = new SahteRole()
    .yol('POST', '/v1/zarf', (i) => jsonYanit({ alindi: (JSON.parse(i.govde) as { id: string }).id }, 202))
    .yol('POST', '/v1/push/ertele', () => jsonYanit({ yeniZaman: SIMDI + 600_000, kalanHak: 2 }));
  const http = new RoleHttp(ROLE, role.fetch, () => SIMDI, async () => ({ cihazId: e.cihazId, edGizli: e.tel.e.gizli }));
  const giden = new GidenKutusu({
    depo: e.depo,
    saat: () => SIMDI,
    isTtlSaat: () => 72,
    tasiyici: {
      wsGonder: () => false,
      httpGonder: async (zarf) => {
        await http.istek('POST', '/v1/zarf', { govde: zarf });
      },
    },
  });
  return { mac, ...e, role, http, giden };
}

describe('push yükü ve bildirim seçenekleri', () => {
  it('geçerli yükü doğrular, bozuk yükü reddeder', () => {
    expect(pushYukuCoz(ilacPushu())?.tur).toBe('ilac');
    expect(pushYukuCoz({ ...ilacPushu(), ilacAdi: 'Parol' })).toBeNull();
    expect(pushYukuCoz({ ...ilacPushu(), baslik: 'x'.repeat(61) })).toBeNull();
    expect(pushYukuCoz(null)).toBeNull();
  });

  it('ilaç bildirimi nötr başlık taşır; veri yalnız kimlik alanlarıdır', () => {
    const p = ilacPushu({ baslik: 'Parol 500 mg' });
    const { baslik, secenekler } = bildirimSecenekleri(p);
    expect(baslik).toBe('Hatırlatma');
    expect(secenekler.body).toBe('Sabah hatırlatması');
    expect(secenekler.tag).toBe('ilac-sabah');
    expect(secenekler.actions).toEqual([
      { action: 'aldim', title: 'Aldım' },
      { action: 'ertele', title: 'Ertele' },
    ]);
    expect(Object.keys(secenekler.data).sort()).toEqual(['fireId', 'pushId', 'tabanRevizyon', 'tur']);
    expect(JSON.stringify({ baslik, secenekler })).not.toContain('Parol');
  });

  it('fireId yoksa eylem düğmesi yok; yedek bildirim nötr', () => {
    const { secenekler } = bildirimSecenekleri(ilacPushu({ tur: 'takvim', baslik: 'Takvim · 14:00', fireId: undefined as never }));
    expect(secenekler.actions).toBeUndefined();
    expect(yedekBildirim().secenekler.body).toBe('Yeni bildirim');
  });

  it('bildirim verisi geri okunur', () => {
    const { secenekler } = bildirimSecenekleri(ilacPushu());
    expect(bildirimVerisiOku(structuredClone(secenekler.data))).toEqual(secenekler.data);
    expect(bildirimVerisiOku('bozuk')).toBeNull();
  });
});

describe('service worker önbellek kuralı', () => {
  const k = 'https://cep.ornek.test';
  it.each([
    ['/v1/zarf', 'GET', false],
    ['/v1/ws', 'GET', false],
    ['/v1/soru', 'POST', false],
    ['/sw.js', 'GET', false],
    ['/assets/index-abc.js', 'GET', true],
    ['/index.html', 'GET', true],
    ['/assets/index-abc.js', 'POST', false],
  ])('%s %s → %s', (yol, yontem, beklenen) => {
    expect(swOnbellekUygunMu(new URL(k + yol), yontem, k)).toBe(beklenen);
  });

  it('başka köken önbelleğe girmez', () => {
    expect(swOnbellekUygunMu(new URL('https://baska.test/assets/a.js'), 'GET', k)).toBe(false);
  });
});

describe('bildirim eylemleri', () => {
  it('karışık kanal revizyonunda taban yükselir, eski push ile Aldım tabanı düşürmez', async () => {
    const k = await kur();
    const p = ilacPushu();
    const veri = bildirimSecenekleri(p).secenekler.data;
    expect(await bildirimEylemiIsle('ertele', veri, { ...k, saat: () => SIMDI })).toBe('gonderildi');
    await hatirlatmaEylemiGonder({ fireId: FIRE, tabanRevizyon: 4, eylem: 'ertele' }, { ...k, saat: () => SIMDI });
    expect(await bildirimEylemiIsle('aldim', veri, { ...k, saat: () => SIMDI })).toBe('gonderildi');
    expect(k.depo.adimlar.get(FIRE)).toEqual({ taban: 4, adim: 2 });
    const yukler = [];
    for (const kayit of await k.depo.gidenListe()) {
      const acik = await zarfAc(kayit.zarf, { aliciXGizli: k.mac.x.gizli, aliciXAcik: k.mac.x.acik, gonderenEdAcik: k.tel.e.acik, simdi: SIMDI });
      yukler.push(acik.yuk);
    }
    expect(yukler.map((y) => (y.tur === 'hatirlatma.eylem' ? [y.eylem, y.tabanRevizyon, y.adim] : null))).toEqual([
      ['ertele', 3, 0],
      ['ertele', 4, 1],
      ['aldim', 4, 2],
    ]);
    const erteleler = k.role.istekler.filter((i) => i.yol === '/v1/push/ertele');
    expect(erteleler).toHaveLength(1);
    expect(k.role.istekler.map((i) => i.yol)).toEqual(['/v1/push/ertele', '/v1/zarf', '/v1/zarf', '/v1/zarf']);
    expect(JSON.parse(erteleler[0]?.govde ?? '{}')).toEqual({ pushId: p.pushId });
    expect(erteleler[0]?.basliklar['x-cep-imza']).toMatch(/^[A-Za-z0-9_-]{86}$/);
  });

  it('röleye ulaşamayan Ertele yeniden denenir, Mac zarfı ve adımı çoğalmaz', async () => {
    const k = await kur();
    const veri = bildirimSecenekleri(ilacPushu()).secenekler.data;
    k.role.yol('POST', '/v1/push/ertele', () => hataYanit('ic_hata', 503));
    const d = { ...k, saat: () => SIMDI };
    await bildirimEylemiIsle('ertele', veri, d);
    const [bekleyen] = await k.depo.ertelemeListe();
    const [giden] = await k.depo.gidenListe();
    expect(bekleyen).toMatchObject({ islemId: giden?.islemId, roleBekliyor: true });
    expect(await ertelemeleriYenidenDene(d)).toBe(true);
    expect(await k.depo.ertelemeListe()).toEqual([bekleyen]);
    k.role.yol('POST', '/v1/push/ertele', () => jsonYanit({ yeniZaman: SIMDI + 600_000, kalanHak: 2 }));
    expect(await ertelemeleriYenidenDene(d)).toBe(false);
    expect(await k.depo.ertelemeListe()).toEqual([]);
    expect(await k.depo.gidenListe()).toEqual([giden]);
    expect(k.depo.adimlar.get(FIRE)).toEqual({ taban: 3, adim: 1 });
  });

  it('röle isteğinden sonra kesilirse zarfı eski kimlik, adım ve eylem anıyla tamamlar', async () => {
    const k = await kur();
    const islemId = kimlikUret();
    const kayit = await k.depo.ertelemeBaslat({ islemId, pushId: kimlikUret(), fireId: FIRE, tabanRevizyon: 3, istendi: SIMDI - 30_000 });
    await k.depo.ertelemeYaz({ ...kayit, roleBekliyor: false });
    expect(await ertelemeleriYenidenDene({ ...k, saat: () => SIMDI })).toBe(false);
    expect(k.role.istekler.map((i) => i.yol)).toEqual(['/v1/zarf']);
    const giden = await k.depo.gidenAl(islemId);
    const acik = await zarfAc(giden?.zarf, { aliciXGizli: k.mac.x.gizli, aliciXAcik: k.mac.x.acik, gonderenEdAcik: k.tel.e.acik, simdi: SIMDI });
    expect(acik.yuk).toMatchObject({ islemId, adim: 0, eylemAni: SIMDI - 30_000 });
    expect(k.depo.adimlar.get(FIRE)?.adim).toBe(1);
  });

  it('uygulama açılırken bekleyen ertelemeyi ve Mac zarfını yeniden dener', async () => {
    const k = await kur();
    const islemId = kimlikUret();
    await k.depo.ertelemeBaslat({ islemId, pushId: kimlikUret(), fireId: FIRE, tabanRevizyon: 3, istendi: SIMDI - 1000 });
    const istemci = new CepIstemcisi({
      depo: k.depo, fetch: k.role.fetch, wsFabrikasi: (u) => new SahteWs(u),
      zaman: new ElleSaat(), saat: () => SIMDI, kok: ROLE,
    });
    await istemci.baslat();
    try {
      await expect.poll(() => k.depo.ertelemeListe()).toEqual([]);
      expect(await k.depo.gidenAl(islemId)).toMatchObject({ tur: 'hatirlatma.eylem', durum: 'rolede' });
      expect(k.role.istekler.map((i) => i.yol)).toEqual(['/v1/push/ertele', '/v1/zarf']);
    } finally {
      istemci.durdur();
    }
  });

  it('eylemsiz ya da fireId’siz tıklama yok sayılır', async () => {
    const k = await kur();
    const veri = bildirimSecenekleri(ilacPushu()).secenekler.data;
    expect(await bildirimEylemiIsle('', veri, { ...k, saat: () => SIMDI })).toBe('yok_sayildi');
    expect(await bildirimEylemiIsle('aldim', { pushId: null, tur: 'deneme' }, { ...k, saat: () => SIMDI })).toBe('yok_sayildi');
    expect(await k.depo.gidenListe()).toHaveLength(0);
  });
});

describe('push aboneliği', () => {
  it('VAPID → subscribe → röleye uç nokta, Mac’e şifreli anahtarlar', async () => {
    const k = await kur();
    const vapid = b64e(new Uint8Array(65).fill(4));
    k.role
      .yol('GET', '/v1/vapid', () => jsonYanit({ acikAnahtar: vapid }))
      .yol('POST', '/v1/push/abone', () => jsonYanit({ tamam: true }));
    const p256dh = new Uint8Array(65).fill(7);
    const auth = rastgeleBaytlar(16);
    let anahtar: Uint8Array | null = null;
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    const uc = await pushAbone({
      http: k.http,
      giden: k.giden,
      yonetici: {
        getSubscription: async () => null,
        subscribe: async (o) => {
          anahtar = o.applicationServerKey;
          return { endpoint, getKey: (ad) => (ad === 'p256dh' ? p256dh.buffer : auth.buffer) };
        },
      },
    });
    expect(uc).toBe(endpoint);
    expect(b64e(anahtar ?? new Uint8Array())).toBe(vapid);
    const abone = k.role.istekler.find((i) => i.yol === '/v1/push/abone');
    expect(JSON.parse(abone?.govde ?? '{}')).toEqual({ endpoint });
    expect(abone?.govde).not.toContain(b64e(auth));
    const [kayit] = await k.depo.gidenListe();
    const acik = await zarfAc(kayit?.zarf, { aliciXGizli: k.mac.x.gizli, aliciXAcik: k.mac.x.acik, gonderenEdAcik: k.tel.e.acik, simdi: SIMDI });
    expect(acik.yuk).toMatchObject({ tur: 'push.abone', endpoint, p256dh: b64e(p256dh), auth: b64e(auth) });
    expect(b64d(b64e(auth))).toEqual(auth);
  });
});
