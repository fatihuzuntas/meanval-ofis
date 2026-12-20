// Oturumsuz telefon işi (lead kararı): kabul edilir, plan onayı zorunlu; kart PIN'siz onaylanır. Kilit ekranına
// giden push'lar nötr: iş bitişi prompt taşımaz, yeni onay kartı gövdesiz "Onay bekliyor" uyarısı verir.
import { afterEach, describe, expect, it } from 'vitest';
import {
  b64d, b64e, kimlikUret, p256AcikIceAktar, rastgeleBaytlar, utf8Coz, webPushAnahtarTuret,
  type AnahtarCifti, type MacYuk, type TelYuk,
} from '@ofis/mobil-protokol';
import { OLAY_OBEK_MS } from '../../src/mobil/isler.js';
import { akit, kopruTestKur, type SahteTelefon, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
afterEach(() => { t?.kopru.baglanti.kapat(); t?.db.kapat(); t = null; });

type Sonuc = Extract<MacYuk, { tur: 'islem.sonuc' }>;
type Abonelik = { ua: AnahtarCifti; uaAcik: Uint8Array<ArrayBuffer>; auth: Uint8Array<ArrayBuffer> };

async function kur(): Promise<{ k: TestKurulumu; tel: SahteTelefon; macX: string; macEd: string; a: Abonelik }> {
  const k = kopruTestKur();
  t = k;
  const { macEd, macX, tel } = await k.hazirla();
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
  const uaAcik = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const auth = rastgeleBaytlar(16);
  k.db.run('UPDATE mobil_cihaz SET push_endpoint = ?, push_p256dh = ?, push_auth = ? WHERE id = ?',
    'https://fcm.googleapis.com/fcm/send/x', b64e(uaAcik), b64e(auth), tel.id);
  await k.baglan();
  return { k, tel, macX, macEd, a: { ua, uaAcik, auth } };
}

async function gonder(k: TestKurulumu, tel: SahteTelefon, macX: string, macEd: string, y: TelYuk): Promise<Sonuc> {
  k.role.tmEkle(await tel.zarf(y, macX, k.zaman.simdi));
  for (let i = 0; i < 400; i++) {
    const s = (await k.yukler(tel, macEd)).find((x): x is Sonuc => x.tur === 'islem.sonuc' && x.islemId === y.islemId);
    if (s !== undefined) return s;
    await akit(2);
  }
  throw new Error('sonuç gelmedi');
}

/** Telefon tarayıcısı gibi push gövdesini çözer. */
async function pushCoz(a: Abonelik, govdeB64: string): Promise<Record<string, unknown>> {
  const govde = b64d(govdeB64);
  const idlen = govde[20] ?? 0;
  const asAcik = new Uint8Array(govde.subarray(21, 21 + idlen));
  const { cek, nonce } = await webPushAnahtarTuret({
    gizli: a.ua.privateKey, karsiAcik: await p256AcikIceAktar(asAcik), auth: a.auth, uaAcik: a.uaAcik, asAcik,
    tuz: new Uint8Array(govde.subarray(0, 16)),
  });
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const duz = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, new Uint8Array(govde.subarray(21 + idlen))));
  let son = duz.length - 1;
  while (son > 0 && duz[son] === 0) son--;
  return JSON.parse(utf8Coz(duz.subarray(0, son))) as Record<string, unknown>;
}

async function anlikPushlar(k: TestKurulumu, a: Abonelik, once: number, adet: number): Promise<Record<string, unknown>[]> {
  const son = Date.now() + 5000;
  const ogeler = () => k.role.cerceveler.slice(once).flatMap((c) => (c.t === 'push.simdi' ? [c.oge] : []));
  while (ogeler().length < adet && Date.now() < son) await akit(2);
  return Promise.all(ogeler().map((o) => pushCoz(a, o.govde)));
}

describe('oturumsuz telefon işi', () => {
  it('uyanışta kuyruktan gelen iş `oturum_gerekli` almaz; plan onayı zorlanır', async () => {
    const { k, tel, macX, macEd } = await kur();
    k.role.kapat(1006);
    await akit(5);
    const y: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'kuyruktaki iş', kaynak: 'elle' };
    k.role.tmEkle(await tel.zarf(y, macX, k.zaman.simdi), false);
    k.zaman.simdi += 60_000;
    await k.zaman.ilerle(1000);
    for (let i = 0; i < 300 && k.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    await k.kopru.bekle();
    let s: Sonuc | undefined;
    for (let i = 0; i < 400 && s === undefined; i++) {
      s = (await k.yukler(tel, macEd)).find((x): x is Sonuc => x.tur === 'islem.sonuc' && x.islemId === y.islemId);
      await akit(2);
    }
    expect(s).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
    expect(k.gm.planla.mock.calls).toEqual([[{ prompt: 'kuyruktaki iş' }, { planOnayiZorla: true }]]);
  });

  it('plan kartı oturumsuz onaylanır; yeni kart nötr "Onay bekliyor" push\'u verir (bir kez)', async () => {
    const { k, tel, macX, macEd, a } = await kur();
    expect(await gonder(k, tel, macX, macEd, { tur: 'is.gonder', islemId: kimlikUret(), metin: 'GIZLI-PLAN-41', kaynak: 'elle' }))
      .toMatchObject({ durum: 'tamam' });
    k.db.run("UPDATE task SET status = 'plan_bekliyor' WHERE id = 'gorev-1'");
    const once = k.role.cerceveler.length;
    await gonder(k, tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['onay'] });
    const liste = (await k.yukler(tel, macEd)).filter((y): y is Extract<MacYuk, { tur: 'onay.liste' }> => y.tur === 'onay.liste').at(-1);
    const kart = liste?.kartlar.find((c) => c.tur === 'plan' && c.hedefId === 'gorev-1');
    if (kart?.jetonOnayla === undefined) throw new Error('plan kartı yok');
    const pushlar = await anlikPushlar(k, a, once, 1);
    expect(pushlar).toEqual([expect.objectContaining({ tur: 'onay', baslik: 'Onay bekliyor', govde: '' })]);
    expect(JSON.stringify(pushlar)).not.toContain('GIZLI');
    const karar = { tur: 'onay.karar', islemId: kimlikUret(), jeton: kart.jetonOnayla, karar: 'onayla' } as const;
    expect(await gonder(k, tel, macX, macEd, karar)).toMatchObject({ durum: 'tamam' });
    expect(k.gm.onayla).toHaveBeenCalledTimes(1);
    // Aynı kart yeniden listelenince ikinci push yok.
    await gonder(k, tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['onay'] });
    await akit(20);
    expect(k.role.cerceveler.slice(once).filter((c) => c.t === 'push.simdi')).toHaveLength(1);
  });
});

describe('iş bitişi push\'u', () => {
  it('kilit ekranına prompt gitmez: gövde nötr', async () => {
    const { k, tel, macX, macEd, a } = await kur();
    await k.oturumAc(tel, macX);
    await gonder(k, tel, macX, macEd, { tur: 'is.gonder', islemId: kimlikUret(), metin: 'GIZLI-PROMPT-93 sürümünü yayınla', kaynak: 'elle' });
    const once = k.role.cerceveler.length;
    k.db.run("UPDATE task SET status = 'bitti' WHERE id = 'gorev-1'");
    k.yayinci.yay({ type: 'gorev.bitti', ts: k.zaman.simdi, gorevId: 'gorev-1', calisanId: 'gelistirici' });
    await k.zaman.ilerle(OLAY_OBEK_MS);
    await k.kopru.bekle();
    const pushlar = await anlikPushlar(k, a, once, 1);
    expect(pushlar).toEqual([expect.objectContaining({ tur: 'is', baslik: 'Görev bitti', govde: 'Bir görev bitti' })]);
    expect(JSON.stringify(pushlar)).not.toContain('GIZLI');
  });
});
