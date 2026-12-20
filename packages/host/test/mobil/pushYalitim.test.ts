// Push kaynak yalıtımı: kısmi hata başarılı kaynakları planlar, okunamayan kaynağın önceki öğelerini taşır,
// geçerli boş sonuç eski hatırlatmaları temizler. Bugün paketi kendi korumasıyla vadesiz de üretilir.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64e, rastgeleBaytlar, ucAnahtariUret, type AnahtarCifti, type IstemciCercevesi } from '@ofis/mobil-protokol';
import type { KimlikCevirici } from '../../src/mobil/anliklar.js';
import { BugunKaynagi } from '../../src/mobil/bugun.js';
import type { CihazSatiri, MobilDepo } from '../../src/mobil/depo.js';
import type { MobilKopruKurulumu } from '../../src/mobil/index.js';
import { duzPlanHazirla, pushKimlikUreticisi, PushPlanlayici, type PushKaynaklari } from '../../src/mobil/pushPlan.js';
import { akit, BASLANGIC, kopruTestKur, type TestKurulumu } from './sahteRole.js';

const SEC = { ilac: true, takvim: true, vade: true, ufukGun: 7 };
const GUN_MS = 86_400_000;

type Kaynaklar = { ilac: () => unknown[]; takvim: () => unknown[]; vadeler: () => string[]; yapilacak: () => unknown[] };
const hata = (): never => { throw new Error('okunamadı'); };
const dolu: Kaynaklar = {
  ilac: () => [{ fireId: '11111111-1111-4111-8111-111111111111', planId: 'p', revizyon: 1, zaman: BASLANGIC + 3_600_000, ornekZamani: BASLANGIC + 3_600_000, dilim: 'sabah' }],
  takvim: () => [{ baslangic: BASLANGIC + 7_200_000, tumGun: false }],
  vadeler: () => ['2026-11-25'],
  yapilacak: () => [{ gun: '2026-11-24', saat: null }],
};
const bos: Kaynaklar = { ilac: () => [], takvim: () => [], vadeler: () => [], yapilacak: () => [] };

function kaynakKur(k: () => Kaynaklar, kilitli = false): PushKaynaklari {
  return {
    kasaKilitli: () => kilitli,
    ilac: () => k().ilac() as ReturnType<PushKaynaklari['ilac']>,
    ilacAyar: () => ({ gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 2 }),
    takvim: () => k().takvim() as ReturnType<PushKaynaklari['takvim']>,
    vadeler: () => k().vadeler(),
    yapilacak: () => k().yapilacak() as ReturnType<NonNullable<PushKaynaklari['yapilacak']>>,
    erteleSayisi: () => 0,
  };
}

async function cihazKur(): Promise<CihazSatiri> {
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
  const p256dh = b64e(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
  return {
    id: 'c', edPub: '', xPub: (await ucAnahtariUret('X25519')).acik, durum: 'etkin', eslendi: 1, iptal: null,
    push: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh, auth: b64e(rastgeleBaytlar(16)) },
  };
}

async function planlayiciKur(kaynak: () => Kaynaklar, kilitli = false) {
  const mac = { x: await ucAnahtariUret('X25519'), ed: await ucAnahtariUret('Ed25519') };
  const cerceveler: IstemciCercevesi[] = [];
  const loglar: string[] = [];
  const zaman = { simdi: BASLANGIC };
  const p = new PushPlanlayici({
    kaynaklar: kaynakKur(kaynak, kilitli), anahtarlar: async () => mac, secim: () => SEC,
    gonder: (c) => { cerceveler.push(c); return true; }, saat: () => zaman.simdi, log: (s) => { loglar.push(s); },
  });
  const planlar = (): Extract<IstemciCercevesi, { t: 'push.plan' }>[] =>
    cerceveler.filter((c): c is Extract<IstemciCercevesi, { t: 'push.plan' }> => c.t === 'push.plan');
  return { p, cihaz: await cihazKur(), mac, planlar, loglar, zaman };
}

describe('duzPlanHazirla kaynak yalıtımı', () => {
  it('kısmi hata: diğer kaynakların öğeleri planlanır, hatalı kaynak adıyla bildirilir', async () => {
    const { cihaz, mac } = await planlayiciKur(() => dolu);
    const plan = await duzPlanHazirla(kaynakKur(() => ({ ...dolu, ilac: hata, vadeler: hata })), SEC, BASLANGIC, pushKimlikUreticisi(mac, cihaz));
    expect(plan.hatalar).toEqual(['ilac', 'vade']);
    expect(plan.ogeler.map((o) => o.duz.etiket.split('-')[0]).sort()).toEqual(['takvim', 'yapilacak']);
  });

  it('seçimi kapalı kaynak okunmaz, hata sayılmaz', async () => {
    const { cihaz, mac } = await planlayiciKur(() => dolu);
    const plan = await duzPlanHazirla(kaynakKur(() => ({ ...dolu, ilac: hata })), { ...SEC, ilac: false }, BASLANGIC, pushKimlikUreticisi(mac, cihaz));
    expect(plan.hatalar).toEqual([]);
  });
});

describe('PushPlanlayici hatalı ve geçerli boş sonuç', () => {
  it('kısmi hata: okunamayan kaynağın önceki öğeleri taşınır, ufuk ilerlemez', async () => {
    let kaynak = dolu;
    const { p, cihaz, planlar, loglar, zaman } = await planlayiciKur(() => kaynak);
    await p.yenile(cihaz, true);
    const ilk = planlar()[0];
    expect(ilk?.ogeler).toHaveLength(4);
    kaynak = { ...dolu, ilac: hata, vadeler: () => [] };
    zaman.simdi += 60_000;
    await p.yenile(cihaz, true);
    expect(planlar()).toHaveLength(2);
    const ikinci = planlar()[1]!;
    // İlaç taşındı (aynı kimlik, röle yeniden yazmaz), vade geçerli boş olduğu için düştü.
    expect(ikinci.ogeler.map((o) => o.pushId).sort()).toEqual(ilk!.ogeler.filter((_, i) => i < 3).map((o) => o.pushId).sort());
    expect(ikinci.ufukBitis).toBe(ilk!.ufukBitis);
    expect(p.ufukBitis).toBe(BASLANGIC + 7 * GUN_MS);
    expect(loglar).toEqual(['mobil köprü: push kaynağı okunamadı (ilac)']);
  });

  it('kısmi hata, önceki plan bilinmiyor: plan gönderilmez', async () => {
    const { p, cihaz, planlar } = await planlayiciKur(() => ({ ...dolu, takvim: hata }));
    await p.yenile(cihaz, true);
    expect(planlar()).toEqual([]);
    expect(p.ufukBitis).toBeNull();
  });

  it('röle kabul etmezse ufuk ilerlemez, sonraki yenileme yeniden gönderir', async () => {
    const { cihaz, mac } = await planlayiciKur(() => dolu);
    let kabul = false;
    let gonderim = 0;
    const p = new PushPlanlayici({
      kaynaklar: kaynakKur(() => dolu), anahtarlar: async () => mac, secim: () => SEC, saat: () => BASLANGIC,
      gonder: () => { gonderim++; return true; }, log: () => undefined, kabul: async () => kabul,
    });
    await p.yenile(cihaz);
    expect(p.ufukBitis).toBeNull();
    kabul = true;
    await p.yenile(cihaz);
    expect(gonderim).toBe(2);
    expect(p.ufukBitis).toBe(BASLANGIC + 7 * GUN_MS);
  });

  it('kısmi hata sonrası: önceki öğeler korunur, ufuk ilerlemez', async () => {
    let kaynak = dolu;
    const { p, cihaz, planlar, zaman } = await planlayiciKur(() => kaynak);
    await p.yenile(cihaz, true);
    const ilkUfuk = p.ufukBitis;
    expect(planlar()[0]?.ogeler.length).toBeGreaterThan(0);
    kaynak = { ...dolu, yapilacak: hata };
    zaman.simdi += 3_600_000;
    await p.yenile(cihaz, true);
    await p.yenile(cihaz);
    // Yapılacak öğesi taşınır; ikinci (zorlanmamış) yenileme aynı planı yeniden göndermez.
    expect(planlar()).toHaveLength(2);
    expect(planlar()[1]?.ogeler).toHaveLength(planlar()[0]!.ogeler.length);
    expect(p.ufukBitis).toBe(ilkUfuk);
  });

  it('geçerli boş sonuç: boş plan gönderilir, eski hatırlatmalar temizlenir', async () => {
    let kaynak = dolu;
    const { p, cihaz, planlar, zaman, loglar } = await planlayiciKur(() => kaynak);
    await p.yenile(cihaz, true);
    kaynak = bos;
    zaman.simdi += 3_600_000;
    await p.yenile(cihaz);
    expect(planlar()).toHaveLength(2);
    expect(planlar()[1]?.ogeler).toEqual([]);
    expect(p.ufukBitis).toBe(zaman.simdi + 7 * GUN_MS);
    expect(loglar).toEqual([]);
  });

  it('sıfırlama sonrası ufuk null; ilk okuma hatalıysa eski öğeler taşınmaz', async () => {
    let kaynak = dolu;
    const { p, cihaz, planlar, zaman } = await planlayiciKur(() => kaynak);
    await p.yenile(cihaz, true);
    expect(p.ufukBitis).toBe(BASLANGIC + 7 * GUN_MS);
    p.sifirla();
    expect(p.ufukBitis).toBeNull();
    kaynak = { ...dolu, ilac: hata };
    zaman.simdi += 60_000;
    await p.yenile(cihaz, true);
    expect(planlar()).toHaveLength(1);
    expect(p.ufukBitis).toBeNull();
  });

  it('kabul edilmiş kısmi plandan sonra aynı öğelerle iyileşme: tam plan bir kez gider, ufuk ilerler', async () => {
    let kaynak = dolu;
    const { p, cihaz, planlar, zaman } = await planlayiciKur(() => kaynak);
    await p.yenile(cihaz, true);
    kaynak = { ...dolu, ilac: hata };
    zaman.simdi += 60_000;
    await p.yenile(cihaz);
    // Aynı kısmi plan sonraki tikte yeniden gönderilmez.
    await p.yenile(cihaz);
    expect(planlar()).toHaveLength(2);
    expect(p.ufukBitis).toBe(BASLANGIC + 7 * GUN_MS);
    kaynak = dolu;
    zaman.simdi += 60_000;
    await p.yenile(cihaz);
    expect(planlar()).toHaveLength(3);
    expect(planlar()[2]?.ogeler.map((o) => o.pushId)).toEqual(planlar()[1]?.ogeler.map((o) => o.pushId));
    expect(planlar()[2]?.ufukBitis).toBe(zaman.simdi + 7 * GUN_MS);
    expect(p.ufukBitis).toBe(zaman.simdi + 7 * GUN_MS);
    await p.yenile(cihaz);
    expect(planlar()).toHaveLength(3);
  });

  it('kabul beklenirken sıfırlanırsa eski yenileme ufku ve planı geri yazmaz', async () => {
    let kaynak = dolu;
    const { cihaz, mac } = await planlayiciKur(() => kaynak);
    let kabulBitir: (v: boolean) => void = () => undefined;
    let gonderim = 0;
    const p = new PushPlanlayici({
      kaynaklar: kaynakKur(() => kaynak), anahtarlar: async () => mac, secim: () => SEC, saat: () => BASLANGIC,
      gonder: () => { gonderim++; return true; }, log: () => undefined,
      kabul: () => new Promise<boolean>((r) => { kabulBitir = r; }),
    });
    const suren = p.yenile(cihaz, true);
    await vi.waitFor(() => expect(gonderim).toBe(1));
    p.sifirla();
    kabulBitir(true);
    await suren;
    expect(p.ufukBitis).toBeNull();
    // Önceki plan bilinmediği için kısmi hatalı ilk okuma eski öğeleri taşımaz, plan göndermez.
    kaynak = { ...dolu, ilac: hata };
    await p.yenile(cihaz, true);
    expect(gonderim).toBe(1);
    expect(p.ufukBitis).toBeNull();
  });

  it('anahtar beklenirken sıfırlanırsa eski yenileme plan göndermez', async () => {
    const { cihaz, mac } = await planlayiciKur(() => dolu);
    let anahtarVer: (() => void) | null = null;
    let gonderim = 0;
    const p = new PushPlanlayici({
      kaynaklar: kaynakKur(() => dolu), secim: () => SEC, saat: () => BASLANGIC, log: () => undefined,
      anahtarlar: () => new Promise((r) => { anahtarVer = () => r(mac); }),
      gonder: () => { gonderim++; return true; },
    });
    const suren = p.yenile(cihaz, true);
    await vi.waitFor(() => expect(anahtarVer).not.toBeNull());
    p.sifirla();
    anahtarVer!();
    await suren;
    expect(gonderim).toBe(0);
    expect(p.ufukBitis).toBeNull();
  });

  it('kasa kilitliyken kaynak okunmaz, plan gönderilmez', async () => {
    const { p, cihaz, planlar, loglar } = await planlayiciKur(() => ({ ...dolu, ilac: hata }), true);
    await p.yenile(cihaz, true);
    expect(planlar()).toEqual([]);
    expect(loglar).toEqual([]);
  });
});

describe('PushPlanlayici abonelik anahtarı ve hata logu', () => {
  it('boş planda p256dh ya da auth değişince yeni plan gider', async () => {
    const { p, cihaz, planlar } = await planlayiciKur(() => bos);
    await p.yenile(cihaz);
    await p.yenile(cihaz);
    expect(planlar()).toHaveLength(1);
    const yeniAuth: CihazSatiri = { ...cihaz, push: { ...cihaz.push!, auth: b64e(rastgeleBaytlar(16)) } };
    await p.yenile(yeniAuth);
    expect(planlar()).toHaveLength(2);
    const yeniP256dh: CihazSatiri = { ...yeniAuth, push: { ...yeniAuth.push!, p256dh: (await cihazKur()).push!.p256dh } };
    await p.yenile(yeniP256dh);
    expect(planlar()).toHaveLength(3);
    await p.yenile(yeniP256dh);
    expect(planlar()).toHaveLength(3);
  });

  it('yalnız auth değişip kısmi hata olursa eski öğeler taşınmaz', async () => {
    let kaynak = dolu;
    const { p, cihaz, planlar, zaman } = await planlayiciKur(() => kaynak);
    await p.yenile(cihaz, true);
    expect(planlar()).toHaveLength(1);
    kaynak = { ...dolu, ilac: hata };
    zaman.simdi += 60_000;
    await p.yenile({ ...cihaz, push: { ...cihaz.push!, auth: b64e(rastgeleBaytlar(16)) } }, true);
    expect(planlar()).toHaveLength(1);
  });

  it('aynı hata kümesi tek log; küme değişince, iyileşip bozulunca ve sıfırlamadan sonra yeniden loglanır', async () => {
    let kaynak: Kaynaklar = { ...dolu, ilac: hata };
    const { p, cihaz, loglar } = await planlayiciKur(() => kaynak);
    const satir = (s: string): string => `mobil köprü: push kaynağı okunamadı (${s})`;
    await p.yenile(cihaz);
    await p.yenile(cihaz);
    expect(loglar).toEqual([satir('ilac')]);
    kaynak = { ...dolu, ilac: hata, vadeler: hata };
    await p.yenile(cihaz);
    await p.yenile(cihaz);
    expect(loglar).toEqual([satir('ilac'), satir('ilac, vade')]);
    kaynak = dolu;
    await p.yenile(cihaz);
    kaynak = { ...dolu, ilac: hata, vadeler: hata };
    await p.yenile(cihaz);
    expect(loglar).toHaveLength(3);
    p.sifirla();
    await p.yenile(cihaz);
    expect(loglar).toEqual([satir('ilac'), satir('ilac, vade'), satir('ilac, vade'), satir('ilac, vade')]);
    for (const l of loglar) {
      expect(l).not.toContain(cihaz.push!.auth);
      expect(l).not.toContain(cihaz.push!.p256dh);
    }
  });
});

describe('Bugün paketi vade hatası', () => {
  it('vadeTarihleri hatayı planlayıcıya taşır; Bugün paketi boş vadeyle yine üretilir', () => {
    const b = new BugunKaynagi({
      depo: {} as MobilDepo, kasa: () => null, etkin: () => null, kayitModu: { acik: false, rev: 1 },
      kimlik: {} as KimlikCevirici, hatirlatma: () => null, notlar: () => null, takvim: () => null, rutin: () => null,
      vadeler: hata, saat: () => BASLANGIC,
    });
    expect(() => b.vadeTarihleri(BASLANGIC)).toThrow('okunamadı');
    const paket = b.paket('c', { isTtlSaat: 72, pushPlaniBitis: null, onaySayisi: 0 });
    expect(paket.vadeler).toEqual([]);
    expect(paket.kasa).toBe('yok');
  });
});

describe('köprü yapılacak kaynağı', () => {
  let t: TestKurulumu | null = null;
  afterEach(() => { t?.kopru.baglanti.kapat(); t?.db.kapat(); t = null; });

  it('not okuma hatası planlayıcıya ulaşır: boş planla önceki plan silinmez; düzelince geçerli boş plan gider', async () => {
    let notHatasi = true;
    const notlar = {
      etkinMi: () => true,
      liste: () => { if (notHatasi) hata(); return { ogeler: [] }; },
    };
    const kisiselMk = { notlar, takvim: { etkinMi: () => false } } as unknown as MobilKopruKurulumu['kisiselMk'];
    const k = kopruTestKur({ ek: { kisiselMk } });
    t = k;
    const { tel } = await k.hazirla();
    await k.baglan();
    k.kopru.depo.pushYaz(tel.id, (await cihazKur()).push!);
    const tik = async (): Promise<void> => {
      await k.kopru.tik({ simdi: k.zaman.simdi, acilis: false, uykudanDondu: false });
      await k.kopru.bekle();
      await akit(5);
    };
    await tik();
    expect(k.role.turler()).not.toContain('push.plan');
    expect(k.log.mock.calls.map((c) => c[0])).toContain('mobil köprü: push kaynağı okunamadı (yapilacak)');
    notHatasi = false;
    await tik();
    const plan = k.role.cerceveler.find((c) => c.t === 'push.plan');
    expect(plan).toMatchObject({ t: 'push.plan', ogeler: [] });
  });
});
