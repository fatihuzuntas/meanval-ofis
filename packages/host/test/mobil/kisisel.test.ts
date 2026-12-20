// Bugün paketi, push planı (RFC 8291), hatırlatma tek geçiş ve S14 kanaryası: gerçek kasa ve hatırlatma
// servisiyle (kisisel/hatirlatma/kurulum.ts), sahte röle ve sahte telefonla.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  b64d, b64e, kimlikUret, p256AcikIceAktar, rastgeleBaytlar, utf8Coz, webPushAnahtarTuret,
  type AnahtarCifti, type MacYuk, type PushOgesi, type TelYuk,
} from '@ofis/mobil-protokol';
import type { OfisYaml } from '@ofis/contracts';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { DK, KANARYA, kur } from '../kisisel/hatirlatma/kurulum.js';
import { akit, kopruTestKur, SahteTelefon, type TestKurulumu } from './sahteRole.js';

let k: ReturnType<typeof kur>;
let t: TestKurulumu;
let tel: SahteTelefon;
let mac: { macEd: string; macX: string };
let ua: AnahtarCifti;
let uaAcik: Uint8Array<ArrayBuffer>;
const auth = rastgeleBaytlar(16);

const ILAC = { etkin: true, gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 1 };
/** Röle WS'i `push.plan` çerçevesini kabul etmesin (gönderim başarısız). */
let planReddet = false;

beforeEach(async () => {
  k = kur();
  await k.dogrula();
  await k.kaydet();
  planReddet = false;
  const sirlar = new BellekSirYazici();
  t = kopruTestKur({
    yaml: { kisisel: { ilac: ILAC } } as Partial<OfisYaml>, sirlar,
    ek: {
      kasa: { al: () => k.ortam.kasa }, hatirlatma: { servis: k.ortam.servis },
      dikis: { sirYazici: sirlar, mobil: { wsFabrikasi: (url, o) => {
        const ws = t.role.fabrika(url, o);
        return { ...ws, gonder: (m) => (planReddet && m.startsWith('{"t":"push.plan"') ? false : ws.gonder(m)) };
      } } },
    },
  });
  t.zaman.simdi = k.durum.simdi;
  ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
  uaAcik = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const h = await t.hazirla();
  tel = h.tel;
  mac = { macEd: h.macEd, macX: h.macX };
  await t.baglan();
});
afterEach(() => { t.kopru.baglanti.kapat(); t.db.kapat(); k.kapat(); });

function saatIlerle(ms: number): void {
  k.durum.simdi += ms;
  t.zaman.simdi = k.durum.simdi;
}

async function gonder(yuk: TelYuk): Promise<Extract<MacYuk, { tur: 'islem.sonuc' }>> {
  t.role.tmEkle(await tel.zarf(yuk, mac.macX, t.zaman.simdi));
  for (let i = 0; i < 300; i++) {
    const s = (await t.yukler(tel, mac.macEd)).find((y): y is Extract<MacYuk, { tur: 'islem.sonuc' }> =>
      y.tur === 'islem.sonuc' && y.islemId === yuk.islemId);
    if (s !== undefined) return s;
    await akit(2);
  }
  throw new Error('sonuç gelmedi');
}

async function abone(): Promise<PushOgesi[]> {
  await gonder({
    tur: 'push.abone', islemId: kimlikUret(), endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: b64e(uaAcik), auth: b64e(auth),
  });
  // Şifreleme iş parçacığı havuzunda: tur sayısı değil gerçek süre sınırı (tam pakette yük altında).
  const son = Date.now() + 10_000;
  while (Date.now() < son) {
    const p = t.role.cerceveler.filter((c) => c.t === 'push.plan').at(-1);
    if (p?.t === 'push.plan' && p.ogeler.length > 0) { await akit(5); return p.ogeler; } // röle kabulü (bariyer) yerleşsin
    await akit(2);
  }
  throw new Error('push.plan gelmedi');
}

/** Telefon tarayıcısı gibi RFC 8291 aes128gcm gövdesini çözer. */
async function pushCoz(govdeB64: string): Promise<Record<string, unknown>> {
  const govde = b64d(govdeB64);
  const tuz = new Uint8Array(govde.subarray(0, 16));
  const idlen = govde[20] ?? 0;
  const asAcik = new Uint8Array(govde.subarray(21, 21 + idlen));
  const { cek, nonce } = await webPushAnahtarTuret({
    gizli: ua.privateKey, karsiAcik: await p256AcikIceAktar(asAcik), auth, uaAcik, asAcik, tuz,
  });
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const duz = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, new Uint8Array(govde.subarray(21 + idlen))));
  let son = duz.length - 1;
  while (son > 0 && duz[son] === 0) son--;
  expect(duz[son]).toBe(2);
  return JSON.parse(utf8Coz(duz.subarray(0, son))) as Record<string, unknown>;
}

async function bugun(): Promise<Extract<MacYuk, { tur: 'bugun.paket' }>> {
  await gonder({ tur: 'esitle.iste', islemId: kimlikUret(), neler: ['bugun'] });
  const p = (await t.yukler(tel, mac.macEd)).filter((y): y is Extract<MacYuk, { tur: 'bugun.paket' }> => y.tur === 'bugun.paket').at(-1);
  if (p === undefined) throw new Error('bugun.paket yok');
  return p;
}

describe('push planı', () => {
  it('ilaç örnekleri önceden açılır, cihaz anahtarına RFC 8291 ile şifrelenir ve nötrdür', async () => {
    const ogeler = await abone();
    expect(ogeler.length).toBeGreaterThanOrEqual(7);
    const duzler = await Promise.all(ogeler.map((o) => pushCoz(o.govde)));
    for (const d of duzler) {
      expect(d).toMatchObject({ v: 1, tur: 'ilac', baslik: 'Hatırlatma', govde: 'Sabah hatırlatması', tabanRevizyon: 1, eylemler: ['aldim', 'ertele'] });
      expect(JSON.stringify(d)).not.toContain(KANARYA);
    }
    expect(ogeler[0]).toMatchObject({ aciliyet: 'high', ttlSn: 1800, ertele: { dk: 10, hak: 1 } });
    const ilkFire = String(duzler[0]?.fireId);
    // Mevcut tik aynı (plan, zaman) satırını bulur: tek satır, aynı kimlik, Mac bildirimi bir kez.
    saatIlerle(2 * DK);
    await k.tik();
    const liste = k.ortam.servis.liste().hatirlatmalar;
    const bugunku = liste.filter((h) => h.id === ilkFire);
    expect(bugunku).toHaveLength(1);
    expect(bugunku[0]?.durum).toBe('bildirildi');
    expect(liste.filter((h) => h.zaman === bugunku[0]?.zaman)).toHaveLength(1);
    expect(k.macBildirimleri().filter((m) => m.tur === 'hatirlatma')).toHaveLength(1);
  });

  it('plan düzenlemesi önceden açılmış örneği öldürmez: köprü tiki yeniden açar, tik bildirir', async () => {
    await abone();
    const plan = k.ortam.servis.liste().planlar[0];
    if (plan === undefined) throw new Error('plan yok');
    await k.ortam.servis.kaydet({
      id: plan.id, dilim: 'sabah', etkin: true, zamanlama: { saat: '08:00', kanallar: ['mac'] },
      saglik: { ad: KANARYA, doz: KANARYA },
    });
    await t.kopru.tik({ simdi: t.zaman.simdi, acilis: false, uykudanDondu: false });
    await akit(20);
    saatIlerle(2 * DK);
    await k.tik();
    expect(k.macBildirimleri().filter((m) => m.tur === 'hatirlatma')).toHaveLength(1);
  });
});

describe('hatırlatma eylemi (tek geçiş, adım kuralı)', () => {
  it('telefon Ertele uygulanır; sonraki Aldım taban + adım ile kabul edilir', async () => {
    await abone();
    saatIlerle(2 * DK);
    await k.tik();
    const o = k.ortam.servis.liste().hatirlatmalar.find((h) => h.durum === 'bildirildi');
    if (o === undefined) throw new Error('örnek yok');
    const ertele = await gonder({ tur: 'hatirlatma.eylem', islemId: kimlikUret(), fireId: o.id, tabanRevizyon: 1, adim: 0, eylem: 'ertele', eylemAni: t.zaman.simdi });
    expect(ertele).toMatchObject({ durum: 'tamam' });
    expect(t.db.get('SELECT sayi FROM mobil_ertele WHERE fire_id = ?', o.id)).toEqual({ sayi: 1 });
    expect(k.ortam.servis.liste().hatirlatmalar.find((h) => h.id === o.id)).toMatchObject({ durum: 'ertelendi', revizyon: 2 });
    const paket = await bugun();
    expect(paket.hatirlatmalar.find((h) => h.id === o.id)?.revizyon).toBe(1);
    saatIlerle(11 * DK);
    const aldim = await gonder({ tur: 'hatirlatma.eylem', islemId: kimlikUret(), fireId: o.id, tabanRevizyon: 1, adim: 1, eylem: 'aldim', eylemAni: t.zaman.simdi });
    expect(aldim).toMatchObject({ durum: 'tamam' });
    expect(k.ortam.servis.liste().hatirlatmalar.find((h) => h.id === o.id)).toMatchObject({ durum: 'alindi', islemKanali: 'panel' });
  });

  it.each(['telegram', 'telefon'] as const)('%s önce yanıtlayınca yalnız biri uygulanır', async (ilk) => {
    saatIlerle(2 * DK);
    await k.tik();
    const o = k.ortam.servis.liste().hatirlatmalar.find((h) => h.durum === 'bildirildi');
    if (o === undefined) throw new Error('örnek yok');
    const telefon = (): Promise<Extract<MacYuk, { tur: 'islem.sonuc' }>> => gonder({
      tur: 'hatirlatma.eylem', islemId: kimlikUret(), fireId: o.id, tabanRevizyon: 1, adim: 0, eylem: 'aldim', eylemAni: t.zaman.simdi,
    });
    if (ilk === 'telegram') {
      k.telegramYanit('Aldım');
      expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(1);
      expect(await telefon()).toMatchObject({ durum: 'ret', kod: 'revizyon_uyusmuyor' });
    } else {
      expect(await telefon()).toMatchObject({ durum: 'tamam' });
      k.telegramYanit('Aldım');
      expect((await k.ortam.dinleyici.uyanisBosalt()).islenenEylemSayisi).toBe(0);
    }
    expect(k.ortam.servis.yanitla({ id: o.id, revizyon: 1, eylem: 'aldim' }).uygulandi).toBe(false);
    expect(k.ortam.servis.liste().hatirlatmalar.find((h) => h.id === o.id)).toMatchObject({ durum: 'alindi', revizyon: 2 });
  });
});

describe('çevrimdışı eylem anı ve Bugün yenilemesi', () => {
  it('çevrimdışı Ertele imzalı `eylemAni` ile uygulanır (uyanış anıyla değil)', async () => {
    saatIlerle(2 * DK);
    await k.tik();
    const o = k.ortam.servis.liste().hatirlatmalar.find((h) => h.durum === 'bildirildi');
    if (o === undefined) throw new Error('örnek yok');
    t.role.kapat(1006);
    await akit(5);
    const an = t.zaman.simdi;
    const y: TelYuk = { tur: 'hatirlatma.eylem', islemId: kimlikUret(), fireId: o.id, tabanRevizyon: 1, adim: 0, eylem: 'ertele', eylemAni: an };
    t.role.tmEkle(await tel.zarf(y, mac.macX, an), false);
    // Mac erteleme süresi (10 dk) geçtikten sonra, geçerlilik (30 dk) içinde uyanır.
    saatIlerle(15 * DK);
    await t.zaman.ilerle(1000);
    let s: MacYuk | undefined;
    for (let i = 0; i < 400 && s === undefined; i++) {
      s = (await t.yukler(tel, mac.macEd)).find((x) => x.tur === 'islem.sonuc' && x.islemId === y.islemId);
      await akit(2);
    }
    expect(s).toMatchObject({ durum: 'tamam' });
    expect(k.ortam.kasa.hatirlatma().durum.ornek(o.id)).toMatchObject({ durum: 'ertelendi', islemAni: an, sonrakiBildirim: an + 10 * DK });
  });

  it('Mac açıkken başka kanaldan yapılan değişiklik tikte Bugün paketini yeniler; değişiklik yoksa gitmez', async () => {
    saatIlerle(2 * DK);
    await k.tik();
    const o = k.ortam.servis.liste().hatirlatmalar.find((h) => h.durum === 'bildirildi');
    if (o === undefined) throw new Error('örnek yok');
    const paketler = async (): Promise<Extract<MacYuk, { tur: 'bugun.paket' }>[]> =>
      (await t.yukler(tel, mac.macEd)).filter((y): y is Extract<MacYuk, { tur: 'bugun.paket' }> => y.tur === 'bugun.paket');
    const tik = async (): Promise<void> => {
      await t.kopru.tik({ simdi: t.zaman.simdi, acilis: false, uykudanDondu: false });
      await t.kopru.bekle();
      await akit(10);
    };
    await tik();
    const n0 = (await paketler()).length;
    await tik();
    expect(await paketler()).toHaveLength(n0);
    // Telegram/masaüstü yanıtı (telefon dışı kanal).
    expect(k.ortam.servis.yanitla({ id: o.id, revizyon: 1, eylem: 'aldim' }).uygulandi).toBe(true);
    await tik();
    const son = await paketler();
    expect(son).toHaveLength(n0 + 1);
    expect(son.at(-1)?.hatirlatmalar.find((h) => h.id === o.id)).toMatchObject({ durum: 'alindi' });
  });
});

describe('S14 kanarya ve kayıt modu', () => {
  it('ilaç adı/doz yalnız kayıt modu kapalıyken Bugün paketinde; push ve röle çerçevelerinde hiç yok', async () => {
    await abone();
    const acik = await bugun();
    expect(acik.hatirlatmalar[0]).toMatchObject({ ad: KANARYA, doz: KANARYA, sinif: 'saglik' });
    const durdur = t.kopru.baslat();
    const once = t.role.gelenMt.length;
    t.mod.ayarla(true);
    // Altı anlık görünüm sırayla şifrelenir (iş parçacığı havuzu): gerçek süre sınırı.
    const son = Date.now() + 10_000;
    while (t.role.gelenMt.length < once + 6 && Date.now() < son) await akit(2);
    await t.kopru.bekle();
    const sonraki = [];
    for (const z of t.role.gelenMt.slice(once)) sonraki.push(await tel.ac(z, mac.macEd, t.zaman.simdi));
    expect(sonraki[0]).toMatchObject({ tur: 'kayit.modu', acik: true });
    const paket = sonraki.find((y) => y.tur === 'bugun.paket');
    expect(paket).toMatchObject({ kayitModu: true });
    const proje = sonraki.find((y) => y.tur === 'proje.liste');
    expect(proje).toMatchObject({ projeler: [{ id: 'proje-1', ad: 'Proje A' }] });
    const metin = JSON.stringify(sonraki);
    expect(metin).not.toContain(KANARYA);
    expect(metin).not.toContain('Kanarya');
    expect(metin).not.toContain('kanarya');
    // Röleye giden hiçbir çerçevenin şifresiz alanında ad yok.
    const ham = t.role.hamlar.join('\n');
    for (const ad of [KANARYA, 'Kanarya', 'kanarya', 'Meanval']) expect(ham).not.toContain(ad);
    for (const o of t.role.cerceveler.flatMap((c) => (c.t === 'push.plan' ? c.ogeler : []))) {
      expect(JSON.stringify(await pushCoz(o.govde))).not.toContain(KANARYA);
    }
    await durdur();
  });
});

describe('uyanışta işlenen telefon eylemi', () => {
  async function uykudaGonder(y: TelYuk, uyku: number): Promise<MacYuk | undefined> {
    t.role.kapat(1006);
    await akit(5);
    t.role.tmEkle(await tel.zarf(y, mac.macX, t.zaman.simdi), false);
    saatIlerle(uyku);
    // Hatırlatma tiki köprüden önce çalışır (geçerlilik dolduysa doz `kacirildi`).
    await k.tik();
    await t.zaman.ilerle(1000);
    let s: MacYuk | undefined;
    for (let i = 0; i < 400 && s === undefined; i++) {
      s = (await t.yukler(tel, mac.macEd)).find((x) => x.tur === 'islem.sonuc' && x.islemId === y.islemId);
      await akit(2);
    }
    return s;
  }

  it('çevrimdışı Aldım Mac bildirimini de kapatır', async () => {
    saatIlerle(2 * DK);
    await k.tik();
    const o = k.ortam.servis.liste().hatirlatmalar.find((h) => h.durum === 'bildirildi');
    const bildirim = k.macBildirimleri().at(-1);
    if (o === undefined || bildirim === undefined) throw new Error('örnek yok');
    expect(k.ortam.goster(bildirim.outboxId).kabul).toBe(true);
    const once = k.cerceveler.length;
    const s = await uykudaGonder({
      tur: 'hatirlatma.eylem', islemId: kimlikUret(), fireId: o.id, tabanRevizyon: 1, adim: 0, eylem: 'aldim', eylemAni: t.zaman.simdi,
    }, 0);
    expect(s).toMatchObject({ durum: 'tamam' });
    expect(k.cerceveler.slice(once)).toContainEqual({ tur: 'bildirim.macKapat', yuk: { outboxId: bildirim.outboxId } });
  });

  it('geçerlilik içinde verilen çevrimdışı Atla, Mac uyanınca `kacirildi` olmuş dozda da kabul edilir', async () => {
    saatIlerle(2 * DK);
    await k.tik();
    const o = k.ortam.servis.liste().hatirlatmalar.find((h) => h.durum === 'bildirildi');
    if (o === undefined) throw new Error('örnek yok');
    const an = t.zaman.simdi;
    const s = await uykudaGonder({
      tur: 'hatirlatma.eylem', islemId: kimlikUret(), fireId: o.id, tabanRevizyon: 1, adim: 0, eylem: 'atla', eylemAni: an,
    }, 40 * DK);
    expect(s).toMatchObject({ durum: 'tamam' });
    expect(k.ortam.kasa.hatirlatma().durum.ornek(o.id)).toMatchObject({ durum: 'atlandi', islemAni: an });
  });

  it('geçerlilik dışında verilen Atla `kacirildi` dozda reddedilir', async () => {
    saatIlerle(2 * DK);
    await k.tik();
    const o = k.ortam.servis.liste().hatirlatmalar.find((h) => h.durum === 'bildirildi');
    if (o === undefined) throw new Error('örnek yok');
    saatIlerle(35 * DK);
    await k.tik();
    expect(k.ortam.kasa.hatirlatma().durum.ornek(o.id)).toMatchObject({ durum: 'kacirildi' });
    const s = await uykudaGonder({
      tur: 'hatirlatma.eylem', islemId: kimlikUret(), fireId: o.id, tabanRevizyon: 1, adim: 0, eylem: 'atla', eylemAni: t.zaman.simdi,
    }, 0);
    expect(s).toMatchObject({ durum: 'ret', kod: 'revizyon_uyusmuyor' });
  });
});

describe('push.deneme', () => {
  it('abonelik yoksa `push_yok`; varsa nötr deneme push\'u gecikmeyle gider (kayıt modunda da)', async () => {
    expect(await gonder({ tur: 'push.deneme', islemId: kimlikUret() })).toMatchObject({ durum: 'ret', kod: 'push_yok' });
    await abone();
    const once = t.role.cerceveler.length;
    expect(await gonder({ tur: 'push.deneme', islemId: kimlikUret(), istendi: t.zaman.simdi - 3000 })).toMatchObject({ durum: 'tamam' });
    t.mod.ayarla(true);
    expect(await gonder({ tur: 'push.deneme', islemId: kimlikUret() })).toMatchObject({ durum: 'tamam' });
    const ogeler = t.role.cerceveler.slice(once).flatMap((c) => (c.t === 'push.simdi' ? [c.oge] : []));
    expect(ogeler).toHaveLength(2);
    const [ilk, ikinci] = await Promise.all(ogeler.map((o) => pushCoz(o.govde)));
    expect(ilk).toMatchObject({ tur: 'deneme', baslik: 'Meanval', govde: 'Deneme bildirimi · 3 sn' });
    expect(ikinci).toMatchObject({ tur: 'deneme', baslik: 'Meanval', govde: 'Deneme bildirimi' });
  });
});

describe('yeniden bağlanmada push ufku', () => {
  /** Röle bağlantıyı düşürür; saat ilerler, köprü yeniden bağlanıp canlıya geçer. Yeni yükleri döner. */
  async function yenidenBaglan(): Promise<{ yukler: MacYuk[]; planlar: Extract<(typeof t.role.cerceveler)[number], { t: 'push.plan' }>[] }> {
    const [mtOnce, cOnce, sayi] = [t.role.gelenMt.length, t.role.cerceveler.length, t.role.baglantiSayisi];
    t.role.kapat(1006);
    await akit(5);
    saatIlerle(30 * DK);
    await t.zaman.ilerle(1000);
    const son = Date.now() + 10_000;
    while (t.role.baglantiSayisi === sayi || t.kopru.baglanti.durum !== 'canli') {
      if (Date.now() > son) throw new Error('yeniden bağlanmadı');
      await akit(2);
    }
    await t.kopru.bekle();
    await akit(5);
    const yukler: MacYuk[] = [];
    for (const z of t.role.gelenMt.slice(mtOnce)) yukler.push(await tel.ac(z, mac.macEd, t.zaman.simdi));
    const planlar = t.role.cerceveler.slice(cOnce).flatMap((c) => (c.t === 'push.plan' ? [c] : []));
    return { yukler, planlar };
  }

  it('ilk yeni görünüm kayıt modu; ilk Bugün paketi gönderilen planın ufkunu taşır, plan nötr', async () => {
    await abone();
    const eskiUfuk = t.role.cerceveler.filter((c) => c.t === 'push.plan').at(-1);
    const { yukler, planlar } = await yenidenBaglan();
    expect(yukler[0]).toMatchObject({ tur: 'kayit.modu' });
    expect(planlar).toHaveLength(1);
    const plan = planlar[0]!;
    expect(plan.ufukBitis).toBe(t.zaman.simdi + 7 * 86_400_000);
    expect(plan.ufukBitis).not.toBe(eskiUfuk?.t === 'push.plan' ? eskiUfuk.ufukBitis : null);
    const paket = yukler.find((y) => y.tur === 'bugun.paket');
    expect(paket).toMatchObject({ pushPlaniBitis: plan.ufukBitis });
    for (const o of plan.ogeler) {
      const d = await pushCoz(o.govde);
      expect(d).toMatchObject({ tur: 'ilac', baslik: 'Hatırlatma' });
      expect(JSON.stringify(d)).not.toContain(KANARYA);
    }
  });

  it('plan gönderilemezse Bugün paketi yine ulaşır, ufuk ilerlemez', async () => {
    await abone();
    const eski = t.role.cerceveler.filter((c) => c.t === 'push.plan').at(-1);
    if (eski?.t !== 'push.plan') throw new Error('plan yok');
    planReddet = true;
    const { yukler, planlar } = await yenidenBaglan();
    expect(planlar).toEqual([]);
    expect(yukler[0]).toMatchObject({ tur: 'kayit.modu' });
    expect(yukler.find((y) => y.tur === 'bugun.paket')).toMatchObject({ pushPlaniBitis: eski.ufukBitis });
  });

  it('kasa kilitliyken yeniden bağlanmada plan gitmez; paket kilitli ve eski ufuklu', async () => {
    await abone();
    const eski = t.role.cerceveler.filter((c) => c.t === 'push.plan').at(-1);
    if (eski?.t !== 'push.plan') throw new Error('plan yok');
    k.ortam.kasa.kapat();
    const { yukler, planlar } = await yenidenBaglan();
    expect(planlar).toEqual([]);
    expect(yukler.find((y) => y.tur === 'bugun.paket')).toMatchObject({ kasa: 'kilitli', pushPlaniBitis: eski.ufukBitis });
  });
});
