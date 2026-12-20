// Uyanışta push ufku: kuyruktaki esitle.iste Bugün paketini plan yenilenmeden göndermez; röle planı
// reddederse (kimliksiz `hata`) ufuk ilerlemez.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { b64e, kimlikUret, rastgeleBaytlar, type AnahtarCifti, type MacYuk } from '@ofis/mobil-protokol';
import { akit, kopruTestKur, type SahteTelefon, type TestKurulumu } from './sahteRole.js';

const GUN_MS = 86_400_000;
let t: TestKurulumu;
let tel: SahteTelefon;
let mac: { macEd: string; macX: string };

beforeEach(async () => {
  t = kopruTestKur();
  const h = await t.hazirla();
  tel = h.tel;
  mac = { macEd: h.macEd, macX: h.macX };
  await t.baglan();
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
  const p256dh = b64e(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
  t.kopru.depo.pushYaz(tel.id, { endpoint: 'https://fcm.googleapis.com/fcm/send/u', p256dh, auth: b64e(rastgeleBaytlar(16)) });
  await t.kopru.tik({ simdi: t.zaman.simdi, acilis: false, uykudanDondu: false });
  await t.kopru.bekle();
  await akit(5);
});
afterEach(() => { t.kopru.baglanti.kapat(); t.db.kapat(); });

const planlar = (): Extract<(typeof t.role.cerceveler)[number], { t: 'push.plan' }>[] =>
  t.role.cerceveler.flatMap((c) => (c.t === 'push.plan' ? [c] : []));

/** Bağlantı düşer, çevrimdışıyken telefon Bugün eşitlemesi ister; köprü yeniden canlıya geçer. */
async function cevrimdisiEsitleVeBaglan(): Promise<MacYuk[]> {
  const [mtOnce, sayi] = [t.role.gelenMt.length, t.role.baglantiSayisi];
  t.role.kapat(1006);
  await akit(5);
  t.zaman.simdi += 30 * 60_000;
  t.role.tmEkle(await tel.zarf({ tur: 'esitle.iste', islemId: kimlikUret(), neler: ['bugun'] }, mac.macX, t.zaman.simdi));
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
  return yukler;
}

describe('uyanışta push ufku', () => {
  it('kuyruktaki esitle.iste: ilk Bugün paketi kayıt modundan ve yeni plandan sonra, yeni ufukla gider', async () => {
    const eski = planlar().at(-1);
    if (eski === undefined) throw new Error('plan yok');
    const yukler = await cevrimdisiEsitleVeBaglan();
    const yeni = planlar().at(-1);
    expect(yeni?.ufukBitis).toBe(t.zaman.simdi + 7 * GUN_MS);
    expect(yeni?.ufukBitis).not.toBe(eski.ufukBitis);
    const paketler = yukler.filter((y) => y.tur === 'bugun.paket');
    expect(paketler.length).toBeGreaterThan(0);
    for (const p of paketler) expect(p).toMatchObject({ pushPlaniBitis: yeni?.ufukBitis });
    expect(yukler.findIndex((y) => y.tur === 'kayit.modu')).toBeLessThan(yukler.findIndex((y) => y.tur === 'bugun.paket'));
  });

  it('röle planı reddederse ufuk ilerlemez; Bugün paketi eski ufku taşır', async () => {
    const eski = planlar().at(-1);
    if (eski === undefined) throw new Error('plan yok');
    t.role.ret.set('push.plan', 'ic_hata');
    const yukler = await cevrimdisiEsitleVeBaglan();
    expect(planlar().length).toBeGreaterThan(1);
    for (const p of yukler.filter((y) => y.tur === 'bugun.paket')) expect(p).toMatchObject({ pushPlaniBitis: eski.ufukBitis });
  });
});
