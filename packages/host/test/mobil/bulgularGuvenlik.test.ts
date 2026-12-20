// İnceleme bulguları (güvenlik/gizlilik): oturumsuz telefon işi zorunlu plan onayıyla planlanır, oturum cihaza bağlı; eşleme ve
// cihaz iptali ancak röle doğrularsa başarı; kayıt modunda kimlik/profil/takvim sızmaz; push açık alanları tek tip.
import { afterEach, describe, expect, it } from 'vitest';
import {
  b64e, BugunYapilacakSemasi, katilimOlustur, kimlikUret, qrMetniCoz, rastgeleBaytlar, sasHesapla, ucAnahtariUret, type AnahtarCifti, type MacYuk, type PushOgesi, type TelYuk,
} from '@ofis/mobil-protokol';
import type { OfisYaml } from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { Kasa } from '../../src/kisisel/kasa.js';
import { kimlikCeviriciKur, projeListesiUret } from '../../src/mobil/anliklar.js';
import { BugunKaynagi, VADE_SAATLI_GONDER } from '../../src/mobil/bugun.js';
import type { CihazSatiri, MobilDepo } from '../../src/mobil/depo.js';
import { OLAY_OBEK_MS } from '../../src/mobil/isler.js';
import { duzPlanUret, pushKimlikUreticisi, PushPlanlayici, type PushKaynaklari } from '../../src/mobil/pushPlan.js';
import { akit, BASLANGIC, kopruTestKur, SahteTelefon, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
afterEach(() => { t?.kopru.baglanti.kapat(); t = null; });

type Sonuc = Extract<MacYuk, { tur: 'islem.sonuc' }>;
const isGonder = (metin: string, ek: Partial<Extract<TelYuk, { tur: 'is.gonder' }>> = {}): Extract<TelYuk, { tur: 'is.gonder' }> =>
  ({ tur: 'is.gonder', islemId: kimlikUret(), metin, kaynak: 'elle', ...ek });

async function gonderBekle(k: TestKurulumu, tel: SahteTelefon, macX: string, macEd: string, y: TelYuk): Promise<Sonuc> {
  k.role.tmEkle(await tel.zarf(y, macX, k.zaman.simdi));
  for (let i = 0; i < 400; i++) {
    const s = (await k.yukler(tel, macEd)).find((x): x is Sonuc => x.tur === 'islem.sonuc' && x.islemId === y.islemId);
    if (s !== undefined) return s;
    await akit(2);
  }
  throw new Error('sonuç gelmedi');
}

/** Sahte rölede QR → katılım → SAS; onay RPC'si çağrılmadan döner. */
async function eslemeSas(k: TestKurulumu): Promise<{ eslemeId: string; sas: string; tel: SahteTelefon }> {
  const b = await k.rpc('mobil.eslemeBaslat') as { eslemeId: string; qrMetni: string };
  const qr = qrMetniCoz(b.qrMetni);
  const tel = await SahteTelefon.kur();
  k.role.katilimGonder(await katilimOlustur({ qr, cihazId: tel.id, telX: tel.x.acik, telE: tel.ed.acik, telEdGizli: tel.ed.gizli, zaman: k.zaman.simdi }));
  for (let i = 0; i < 300 && (await k.rpc('mobil.eslemeDurum', { eslemeId: b.eslemeId }) as { durum: string }).durum !== 'sas'; i++) await akit(2);
  const sas = await sasHesapla({ macX: qr.x, macE: qr.s, telX: tel.x.acik, telE: tel.ed.acik, eslemeId: qr.e });
  return { eslemeId: b.eslemeId, sas, tel };
}

describe('telefondan iş ve PIN oturumu', () => {
  it('oturumsuz `is.gonder` kabul edilir ama plan onayı zorunlu; oturum yalnız açan cihazda geçerli, yeni eşleme devralmaz', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    expect(await gonderBekle(k, tel, macX, macEd, isGonder('oturumsuz'))).toMatchObject({ durum: 'tamam' });
    await k.oturumAc(tel, macX);
    expect(await gonderBekle(k, tel, macX, macEd, isGonder('oturumlu'))).toMatchObject({ durum: 'tamam' });
    // A'nın oturumu açıkken B eşlenir: B'nin işi oturumsuz sayılır (plan onayı zorunlu).
    const { eslemeId, sas, tel: b } = await eslemeSas(k);
    expect(await k.rpc('mobil.eslemeOnayla', { eslemeId, sas })).toEqual({ tamam: true });
    expect(await gonderBekle(k, b, macX, macEd, isGonder('yeni cihaz'))).toMatchObject({ durum: 'tamam' });
    expect(k.gm.planla.mock.calls.map((c) => [c[0].prompt, c[1]])).toEqual([
      ['oturumsuz', { planOnayiZorla: true }], ['oturumlu', undefined], ['yeni cihaz', { planOnayiZorla: true }],
    ]);
  });
});

describe('eşleme ve cihaz iptali röle doğrulamasıyla', () => {
  it('röle onayı reddederse cihaz etkinleşmez, eski cihaz korunur; sonuç bilinmiyorsa durum `sas` kalır', async () => {
    const k = kopruTestKur();
    t = k;
    const { tel: eski } = await k.hazirla();
    await k.baglan();
    k.role.ret.set('esleme.onayla', 'esleme_suresi_doldu');
    const e1 = await eslemeSas(k);
    await expect(k.rpc('mobil.eslemeOnayla', { eslemeId: e1.eslemeId, sas: e1.sas })).rejects.toMatchObject({ kod: 'esleme_yok' });
    expect(k.kopru.depo.etkinCihaz()?.id).toBe(eski.id);
    expect(k.kopru.depo.cihaz(e1.tel.id)).toBeNull();
    expect(await k.rpc('mobil.eslemeDurum', { eslemeId: e1.eslemeId })).toMatchObject({ durum: 'suresi_doldu' });
    // Bariyer yanıtsız (kopma benzeri): başarı denmez, yerel durum değişmez, yeniden denenebilir.
    k.role.ret.clear();
    const e2 = await eslemeSas(k);
    k.role.nabizYanitla = false;
    const onay = k.rpc('mobil.eslemeOnayla', { eslemeId: e2.eslemeId, sas: e2.sas });
    const sonuc = expect(onay).rejects.toMatchObject({ kod: 'role_bagli_degil' });
    await akit(5);
    await k.zaman.ilerle(10_000);
    await sonuc;
    expect(k.kopru.depo.etkinCihaz()?.id).toBe(eski.id);
    expect(await k.rpc('mobil.eslemeDurum', { eslemeId: e2.eslemeId })).toMatchObject({ durum: 'sas' });
  });

  it('röle cihaz iptalini reddederse yerelde iptal edilir ama başarı denmez', async () => {
    const k = kopruTestKur();
    t = k;
    const { tel } = await k.hazirla();
    await k.baglan();
    k.role.ret.set('cihaz.iptal', 'ic_hata');
    await expect(k.rpc('mobil.cihazIptal')).rejects.toMatchObject({ kod: 'role_bagli_degil' });
    expect(k.kopru.depo.cihaz(tel.id)?.durum).toBe('iptal');
  });
});

describe('kayıt modu ve kimlikler', () => {
  it('kayıt modu kapalıyken gelen kimlik takma ad olarak çözülmez', () => {
    const mod = new KayitModu();
    expect(mod.sozlukDisiAd('proje', 'kanarya')).toBe('proje-1');
    const k = kimlikCeviriciKur(mod);
    expect(k.coz('proje', 'proje-1')).toBe('proje-1');
    mod.ayarla(true);
    expect(k.coz('proje', 'proje-1')).toBe('kanarya');
  });

  it('kayıt modunda profil kimlikleri opak; ÇALIŞTIR opak profille istenir, kart gerçek profili göstermez', async () => {
    const k = kopruTestKur({ yaml: { projeler: { kanarya: { kurum: 'meanval', ad: 'Kanarya', calistir: [
      { id: 'musteri-prod', ad: 'Prod', komut: 'pnpm start' }, { id: 'dev', ad: 'Dev', komut: 'pnpm dev' },
    ] } } } as Partial<OfisYaml>, ek: { calistir: { profiller: async () => ({ profiller: [{ id: 'musteri-prod' }, { id: 'dev' }] }), baslat: async () => ({}), uzaktanHazirlik: () => undefined, uzaktanIstekler: { liste: () => [] } } as never } });
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    k.mod.ayarla(true);
    await akit(10);
    const liste = projeListesiUret(k.yaml, k.kopru.depo, kimlikCeviriciKur(k.mod), k.mod, 1);
    expect(liste.projeler[0]?.profiller).toEqual(['profil-1', 'profil-2']);
    expect(JSON.stringify(liste)).not.toContain('musteri-prod');
    const projeId = liste.projeler[0]?.id ?? '';
    const s = await gonderBekle(k, tel, macX, macEd, { tur: 'calistir.iste', islemId: kimlikUret(), projeId, profilId: 'profil-1' });
    expect(s).toMatchObject({ durum: 'tamam' });
    let kart: string | undefined;
    for (let i = 0; i < 300 && kart === undefined; i++) {
      const l = (await k.yukler(tel, macEd)).filter((y): y is Extract<MacYuk, { tur: 'onay.liste' }> => y.tur === 'onay.liste').at(-1);
      kart = l?.kartlar.find((c) => c.tur === 'calistir')?.ayrinti;
      await akit(2);
    }
    expect(kart).toBe('Profil: profil-1');
  });

  it('iş olayı metni sonradan açılan kayıt moduyla telefona gitmez', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    await gonderBekle(k, tel, macX, macEd, isGonder('olaylı iş'));
    k.yayinci.yay({ type: 'gorev.basladi', ts: k.zaman.simdi, gorevId: 'gorev-1', calisanId: 'musteri-calisani' });
    k.mod.ayarla(true);
    await k.zaman.ilerle(OLAY_OBEK_MS);
    await k.kopru.bekle();
    for (let i = 0; i < 300 && !(await k.yukler(tel, macEd)).some((y) => y.tur === 'is.olay'); i++) await akit(2);
    const olay = (await k.yukler(tel, macEd)).find((y) => y.tur === 'is.olay');
    expect(olay).toMatchObject({ olaylar: [{ tur: 'gorev.basladi', ozet: '' }] });
    expect(JSON.stringify(olay)).not.toContain('musteri');
  });

  it('Bugün takvim kimliği kaynak kimliğini taşımaz', () => {
    const b = new BugunKaynagi({
      depo: {} as MobilDepo, kasa: () => ({ durum: 'acik' }) as unknown as Kasa, etkin: () => null,
      kayitModu: { acik: false, rev: 1 }, kimlik: kimlikCeviriciKur(new KayitModu()), hatirlatma: () => null, notlar: () => null,
      takvim: () => ({ etkinMi: () => true, liste: () => ({ kaynaklar: [], gorevler: [], olaylar: [{
        kaynakId: 'musteri-x-takvimi', baslangic: BASLANGIC, bitis: BASLANGIC + 3_600_000, tumGun: false, baslik: { sinif: 'is', deger: 'Toplantı' },
      }] }) }) as never,
      rutin: () => null, vadeler: () => [], saat: () => BASLANGIC,
    });
    const p = b.paket('cihaz', { isTtlSaat: 72, pushPlaniBitis: null, onaySayisi: 0 });
    expect(p.takvim).toHaveLength(1);
    expect(JSON.stringify(p)).not.toContain('musteri-x');
  });
});

/** Bugün paketi için sahte not ve takvim kaynakları; canlı yapılandırma kullanılmaz. */
type YerelSahte = { id: string; sinif?: string; baslik?: string; vade?: string | null; vadeSaati?: string };
type HariciSahte = { sinif?: string; baslik?: string; vadeAni?: number | null; vadeGun?: string | null; rozet?: string };
function bugunKur(yerel: YerelSahte[], harici: HariciSahte[], ek: { kayitModu?: boolean; etkin?: boolean } = {}): BugunKaynagi {
  const etkin = ek.etkin ?? true;
  return new BugunKaynagi({
    depo: {} as MobilDepo, kasa: () => ({ durum: 'acik' }) as unknown as Kasa, etkin: () => null,
    kayitModu: { acik: ek.kayitModu ?? false, rev: 1 }, kimlik: kimlikCeviriciKur(new KayitModu()), hatirlatma: () => null,
    notlar: () => ({ etkinMi: () => etkin, liste: () => ({ ogeler: yerel.map((o) => ({
      id: o.id, kaynak: 'yerel', tur: 'yapilacak', sinif: o.sinif ?? 'is', baslik: { sinif: o.sinif ?? 'is', deger: o.baslik ?? o.id },
      vade: o.vade ?? null, ...(o.vadeSaati === undefined ? {} : { vadeSaati: o.vadeSaati }), revizyon: 1,
    })) }) }) as never,
    takvim: () => ({ etkinMi: () => etkin, liste: () => ({ kaynaklar: [], olaylar: [], gorevler: harici.map((g) => ({
      baslik: { sinif: g.sinif ?? 'is', deger: g.baslik ?? 'harici' }, rozet: g.rozet ?? 'google',
      vadeAni: g.vadeAni ?? null, vadeGun: g.vadeGun ?? null,
    })) }) }) as never,
    rutin: () => null, vadeler: () => [], saat: () => BASLANGIC,
  });
}
const paketAl = (b: BugunKaynagi) => b.paket('cihaz', { isTtlSaat: 72, pushPlaniBitis: null, onaySayisi: 0 });

describe('Bugün yapılacaklar sırası ve kesimi', () => {
  it('500 tarihsiz yerel iş, bugün vadeli harici görevi dışarıda bırakmaz', () => {
    const yerel = Array.from({ length: 500 }, (_, i) => ({ id: `yerel-${i}` }));
    const p = paketAl(bugunKur(yerel, [{ baslik: 'Harici bugün', vadeGun: '2026-11-23' }]));
    expect(p.yapilacaklar).toHaveLength(500);
    expect(p.sayilar.yapilacak).toBe(500);
    expect(p.yapilacaklar[0]).toMatchObject({ id: 'harici:0', kaynak: 'google', tamamlanabilir: false, revizyon: null });
    expect(p.yapilacaklar.at(-1)?.id).toBe('yerel-498');
  });

  it('karışık vadeler artan sırada, eşit vadede kaynak sırası korunur, null vade sona kalır', () => {
    const bugun9 = Date.parse('2026-11-23T06:00:00Z');
    const p = paketAl(bugunKur(
      [{ id: 'y-null' }, { id: 'y-yarin', vade: '2026-11-24' }, { id: 'y-bugun9', vade: '2026-11-23' }, { id: 'y-dun', vade: '2026-11-22', vadeSaati: '18:30' }],
      [{ vadeAni: bugun9 }, {}, { vadeGun: '2026-11-22', rozet: 'mac' }],
    ));
    expect(p.yapilacaklar.map((o) => o.id)).toEqual(['harici:2', 'y-dun', 'y-bugun9', 'harici:0', 'y-yarin', 'y-null', 'harici:1']);
    expect(p.yapilacaklar.find((o) => o.id === 'harici:2')?.kaynak).toBe('apple');
    expect(p.yapilacaklar.find((o) => o.id === 'y-bugun9')).toMatchObject({ vade: bugun9, tamamlanabilir: true, revizyon: 1 });
  });

  // Alan, Cep yayınlanana kadar bayrakla kapalı (bugun.ts VADE_SAATLI_GONDER).
  it.skipIf(!VADE_SAATLI_GONDER)('vadeSaatli: yerelde geçerli vadeSaati, haricide vadeAni; gün bazlı ve tarihsiz öğede yalan saat yok', () => {
    const bugun9 = Date.parse('2026-11-23T06:00:00Z');
    const p = paketAl(bugunKur(
      [
        { id: 'y-saatli', vade: '2026-11-23', vadeSaati: '09:00' }, { id: 'y-saatsiz', vade: '2026-11-23' },
        { id: 'y-bozuk', vade: '2026-11-23', vadeSaati: '9:0' }, { id: 'y-null' },
      ],
      [{ vadeAni: bugun9 }, { vadeGun: '2026-11-23' }, {}],
    ));
    const al = (id: string) => p.yapilacaklar.find((o) => o.id === id);
    expect(al('y-saatli')?.vadeSaatli).toBe(true);
    expect(al('y-saatsiz')?.vadeSaatli).toBe(false);
    expect(al('y-bozuk')?.vadeSaatli).toBe(false);
    expect(al('y-null') && 'vadeSaatli' in (al('y-null') ?? {})).toBe(false);
    expect(al('harici:0')?.vadeSaatli).toBe(true);
    expect(al('harici:1')?.vadeSaatli).toBe(false);
    expect(al('harici:2') && 'vadeSaatli' in (al('harici:2') ?? {})).toBe(false);
    // Saatli/saatsiz aynı vade anını verir: sıralama ve şema değişmez.
    expect(al('y-saatli')?.vade).toBe(al('y-saatsiz')?.vade);
    expect(BugunYapilacakSemasi.array().safeParse(p.yapilacaklar).success).toBe(true);
  });

  it.skipIf(VADE_SAATLI_GONDER)('bayrak kapalıyken vadeSaatli hiç gönderilmez (eski Cep uyumu)', () => {
    const p = paketAl(bugunKur([{ id: 'y-saatli', vade: '2026-11-23', vadeSaati: '09:00' }], [{ vadeAni: Date.parse('2026-11-23T06:00:00Z') }]));
    expect(p.yapilacaklar.length).toBe(2);
    for (const o of p.yapilacaklar) expect('vadeSaatli' in o).toBe(false);
  });

  it('1970 öncesi vade tarihsiz sayılır; paket mobil şemadan geçer', () => {
    const yerel = [...Array.from({ length: 500 }, (_, i) => ({ id: `yerel-${i}` })), { id: 'y-eski', vade: '1969-12-31' }];
    const p = paketAl(bugunKur(yerel, [{ vadeAni: -1 }]));
    expect(p.yapilacaklar).toHaveLength(500);
    expect(p.yapilacaklar.every((o) => o.vade === null && !('vadeSaatli' in o))).toBe(true);
    expect(BugunYapilacakSemasi.array().safeParse(p.yapilacaklar).success).toBe(true);
    // Kesime takılmadan iki eski kaydın kendisi: vade null, vadeSaatli silinmiş.
    const yalniz = paketAl(bugunKur([{ id: 'y-eski', vade: '1969-12-31' }], [{ vadeAni: -1 }])).yapilacaklar;
    expect(yalniz.map((o) => o.id)).toEqual(['y-eski', 'harici:0']);
    for (const o of yalniz) expect(o.vade === null && !('vadeSaatli' in o)).toBe(true);
  });

  it('kayıt modunda özel başlık pakete girmez; öğe ve sıra korunur', () => {
    const yerel = [{ id: 'y-ozel', sinif: 'ozel', baslik: 'Gizli randevu', vade: '2026-11-24' }];
    const harici = [{ sinif: 'ozel', baslik: 'Gizli harici', vadeGun: '2026-11-23' }];
    const acik = paketAl(bugunKur(yerel, harici));
    expect(JSON.stringify(acik.yapilacaklar)).toContain('Gizli randevu');
    const p = paketAl(bugunKur(yerel, harici, { kayitModu: true }));
    expect(p.yapilacaklar.map((o) => o.id)).toEqual(['harici:0', 'y-ozel']);
    expect(p.yapilacaklar.every((o) => o.baslik === undefined)).toBe(true);
    expect(JSON.stringify(p)).not.toContain('Gizli');
  });

  it('kişisel kaynaklar kapalıyken liste boş', () => {
    const p = paketAl(bugunKur([{ id: 'y-1' }], [{ vadeGun: '2026-11-23' }], { etkin: false }));
    expect(p.yapilacaklar).toEqual([]);
    expect(p.sayilar.yapilacak).toBe(0);
  });
});

describe('push planı açık alanları', () => {
  it('ilaç, takvim ve ödeme öğeleri aynı süre/aciliyet/erteleme taşır; kimlik cihaz sırrıyla türetilir', async () => {
    const kaynak: PushKaynaklari = {
      kasaKilitli: () => false,
      ilac: () => [{ fireId: '11111111-1111-4111-8111-111111111111', planId: 'p', revizyon: 1, zaman: BASLANGIC + 3_600_000, ornekZamani: BASLANGIC + 3_600_000, dilim: 'sabah' }],
      ilacAyar: () => ({ gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 2 }),
      takvim: () => [{ baslangic: BASLANGIC + 7_200_000, tumGun: false }],
      vadeler: () => ['2026-11-24'],
      erteleSayisi: () => 0,
    };
    const sec = { ilac: true, takvim: true, vade: true, ufukGun: 7 };
    const mac = { x: await ucAnahtariUret('X25519'), ed: await ucAnahtariUret('Ed25519') };
    const cihaz = (xPub: string): CihazSatiri => ({ id: 'c', edPub: '', xPub, durum: 'etkin', eslendi: 1, iptal: null, push: null });
    const t1 = await ucAnahtariUret('X25519');
    const t2 = await ucAnahtariUret('X25519');
    const p1 = await duzPlanUret(kaynak, sec, BASLANGIC, pushKimlikUreticisi(mac, cihaz(t1.acik)));
    const p2 = await duzPlanUret(kaynak, sec, BASLANGIC, pushKimlikUreticisi(mac, cihaz(t2.acik)));
    expect(p1.map((o) => o.duz.tur).sort()).toEqual(['ilac', 'takvim', 'vade']);
    const acik = new Set(p1.map((o) => JSON.stringify([o.ttlSn, o.aciliyet, o.ertele])));
    expect(acik.size).toBe(1);
    expect(p1.map((o) => o.duz.pushId)).not.toEqual(p2.map((o) => o.duz.pushId));
    for (const o of p1) expect(o.duz.pushId).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('abonelik anahtarı değişince plan yeni kimlik ve gövdelerle gider; aynı anahtarda kimlik değişmez', async () => {
    const kaynak: PushKaynaklari = {
      kasaKilitli: () => false, ilac: () => [], ilacAyar: () => ({ gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 2 }),
      takvim: () => [{ baslangic: BASLANGIC + 7_200_000, tumGun: false }], vadeler: () => ['2026-11-24'], erteleSayisi: () => 0,
    };
    const abonelik = async (): Promise<NonNullable<CihazSatiri['push']>> => {
      const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
      const p256dh = b64e(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
      return { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh, auth: b64e(rastgeleBaytlar(16)) };
    };
    const mac = { x: await ucAnahtariUret('X25519'), ed: await ucAnahtariUret('Ed25519') };
    const planlar: PushOgesi[][] = [];
    const p = new PushPlanlayici({
      kaynaklar: kaynak, anahtarlar: async () => mac, secim: () => ({ ilac: true, takvim: true, vade: true, ufukGun: 7 }),
      gonder: (c) => { if (c.t === 'push.plan') planlar.push(c.ogeler); return true; }, saat: () => BASLANGIC, log: () => undefined,
    });
    const eski: CihazSatiri = { id: 'c', edPub: '', xPub: (await ucAnahtariUret('X25519')).acik, durum: 'etkin', eslendi: 1, iptal: null, push: await abonelik() };
    await p.yenile(eski);
    await p.yenile({ ...eski, push: await abonelik() }, true);
    await p.yenile(eski, true);
    const [ilk = [], yeni = [], ayni = []] = planlar;
    expect(ilk).toHaveLength(2);
    const idler = (l: PushOgesi[]) => l.map((o) => o.pushId);
    expect(idler(yeni).filter((id) => idler(ilk).includes(id))).toEqual([]);
    expect(yeni.map((o) => o.govde).filter((g) => ilk.some((o) => o.govde === g))).toEqual([]);
    expect(idler(ayni)).toEqual(idler(ilk));
  });
});
