// Meanval Cep uçtan uca (8-10): röle düz metin görmez (kanarya), soru-cevap sahte modelle + günlük tavan,
// push planı zamanında sahte push uç noktasına şifreli gider. Yalnız loopback; sahte fetch.
import { afterEach, describe, expect, it } from 'vitest';
import {
  altKripto, b64d, b64e, kimlikUret, onerilenIsAyir, p256AcikIceAktar, PushDuzMetinSemasi, rastgeleBaytlar,
  utf8Coz, vapidAnahtarUret, webPushAnahtarTuret, type AnahtarCifti, type Baytlar, type TelYuk,
} from '@ofis/mobil-protokol';
import type { FetchFn, SoruAkisGirdisi, SoruIstemcisi } from '@ofis/role';
import type { MobilKopruKurulumu } from '../../src/mobil/index.js';
import { BASLANGIC } from './sahteRole.js';
import { bekle, eslestir, hataKodu, oturumAc, ucOrtamKur, type UcOrtam } from './uctanUcaOrtam.js';

let o: UcOrtam | null = null;
afterEach(async () => {
  await o?.kapat();
  o = null;
});

const isYuku = (metin: string, kaynak: 'elle' | 'soru' = 'elle'): Extract<TelYuk, { tur: 'is.gonder' }> =>
  ({ tur: 'is.gonder', islemId: kimlikUret(), metin, kaynak });

function sseAyristir(metin: string): { olay: string; veri: unknown }[] {
  return metin.split('\n\n').filter((p) => p.trim().length > 0).map((p) => ({
    olay: /^event: (.+)$/m.exec(p)?.[1] ?? '',
    veri: JSON.parse(/^data: (.+)$/m.exec(p)?.[1] ?? 'null') as unknown,
  }));
}

/** Telefon tarafı RFC 8188 çözücüsü (tek kayıt; tarayıcının yaptığı iş). */
async function webPushCoz(govde: Baytlar, ua: AnahtarCifti, uaAcik: string, auth: string): Promise<string> {
  const tuz = govde.slice(0, 16);
  const idlen = govde[20] ?? 0;
  const asAcik = govde.slice(21, 21 + idlen);
  const { cek, nonce } = await webPushAnahtarTuret({
    gizli: ua.privateKey, karsiAcik: await p256AcikIceAktar(asAcik), auth: b64d(auth), uaAcik: b64d(uaAcik), asAcik, tuz,
  });
  const aes = await altKripto().importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const kayit = new Uint8Array(await altKripto().decrypt({ name: 'AES-GCM', iv: nonce }, aes, govde.slice(21 + idlen)));
  let son = kayit.length - 1;
  while (son >= 0 && kayit[son] === 0) son--;
  return utf8Coz(kayit.slice(0, son));
}

describe('Meanval Cep uçtan uca — gizlilik, soru, push', () => {
  it('(8) röle yük içeriğini göremez: kuyrukta, yeniden başlatmada ve teslimden sonra düz metin yok', async () => {
    const KANARYA = 'KANARYA-DUZ-METIN-5531';
    o = await ucOrtamKur();
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    await oturumAc(o, tel);
    await o.macKapat();
    const yuk = isYuku(`${KANARYA} için rapor hazırla`);
    const z = await tel.gonder(yuk);
    // Zarf rölede beklerken: kayıtlı ama yalnız şifreli.
    expect(o.say('SELECT count(*) AS n FROM zarf WHERE id = ?', z.id)).toBe(1);
    expect(o.kanaryaBul([KANARYA, yuk.islemId])).toEqual([]);
    await o.roleYenidenBaslat();
    expect(o.kanaryaBul([KANARYA, yuk.islemId])).toEqual([]);
    // Mac açar; başlık telefona şifreli döner.
    await o.macAc();
    expect(o.k.gm.planla.mock.calls[0]?.[0]).toMatchObject({ prompt: `${KANARYA} için rapor hazırla` });
    await bekle(async () => { await tel.cek(); return tel.gelenler.some((y) => y.tur === 'is.durum' && y.baslik?.includes(KANARYA) === true); }, 'başlık');
    expect(o.kanaryaBul([KANARYA, yuk.islemId])).toEqual([]);
    // Kapanışta WAL birleşir; yine yok. Log yalnız izinli alanlar.
    await o.role.kapat();
    expect(o.kanaryaBul([KANARYA, yuk.islemId])).toEqual([]);
    for (const satir of o.loglar) {
      expect(Object.keys(JSON.parse(satir) as object).every((a) => ['zaman', 'olay', 'kimlik', 'yon', 'sinif', 'boyut', 'kod'].includes(a))).toBe(true);
    }
  });

  it('(9) soru-cevap sahte modelle Mac\'siz çalışır, günlük tavan aşılınca 429; önerilen iş Mac\'e gider', async () => {
    const girdiler: SoruAkisGirdisi[] = [];
    const model: SoruIstemcisi = {
      async akis(g) {
        girdiler.push(g);
        g.parca('KANARYA-YANIT-55 Kısa yanıt.\n');
        g.parca('ÖNERİLEN İŞ: README güncelle');
        return { girdi: 400, cikti: 600, durdurma: 'end_turn' };
      },
    };
    o = await ucOrtamKur({ role: { anthropicAnahtari: 'sahte-anahtar', gunlukTokenTavani: 3000 }, soruIstemcisi: model });
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    await oturumAc(o, tel);
    await o.macKapat();
    const soru = { mesajlar: [{ rol: 'kullanici', metin: 'KANARYA-SORU-42 nedir?' }] };
    const ilk = await tel.istek('/v1/soru', soru);
    expect(ilk.durum).toBe(200);
    const olaylar = sseAyristir(ilk.metin);
    const metin = olaylar.filter((x) => x.olay === 'parca').map((x) => (x.veri as { metin: string }).metin).join('');
    expect(olaylar.at(-1)).toMatchObject({ olay: 'bitti', veri: { girdi: 400, cikti: 600, kalan: 2000 } });
    const { govde, onerilenIs } = onerilenIsAyir(metin);
    expect(govde).toBe('KANARYA-YANIT-55 Kısa yanıt.');
    expect(onerilenIs).toBe('README güncelle');
    // Modele yalnız sorulan metin gider (kişisel/proje verisi yok), varsayılan model.
    expect(girdiler[0]).toMatchObject({ model: 'claude-sonnet-5-5', maxTokens: 1024, mesajlar: [{ rol: 'user', metin: 'KANARYA-SORU-42 nedir?' }] });
    expect(girdiler[0]?.sistem).not.toMatch(/gorev|Kanarya|bugun/i);
    expect((await tel.istek('/v1/soru', soru)).durum).toBe(200);
    // Üçüncü soru tavanı aşar: ekranda bildirilecek hata, model çağrılmaz.
    const ucuncu = await tel.istek('/v1/soru', soru);
    expect(ucuncu.durum).toBe(429);
    expect(hataKodu(ucuncu)).toBe('soru_tavan');
    expect(girdiler).toHaveLength(2);
    expect((await tel.istek('/v1/soru/butce')).govde).toMatchObject({ etkin: true, tavan: 3000, kullanilan: 2000, kalan: 1000 });
    // "Mac'e iş ver": önerilen iş kuyruğa, Mac uyanınca görev.
    const is = isYuku(onerilenIs ?? '', 'soru');
    await tel.gonder(is);
    await o.macAc();
    expect(o.k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['README güncelle']);
    await bekle(async () => { await tel.cek(); return tel.sonuclar(is.islemId).length === 1; }, 'iş sonucu');
    expect(tel.sonuclar(is.islemId)[0]).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
    await o.role.kapat();
    expect(o.kanaryaBul(['KANARYA-SORU-42', 'KANARYA-YANIT-55'])).toEqual([]);
  });

  it('(10) push planı: zamanlanmış opak yük zamanında sahte push ucuna gider, telefon çözer, metin nötr', async () => {
    const vapid = await vapidAnahtarUret();
    const gonderimler: { url: string; basliklar: Record<string, string>; govde: Baytlar }[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      gonderimler.push({ url, basliklar: init.headers, govde: new Uint8Array(init.body) });
      return { status: 201 };
    };
    const baslangic = BASLANGIC + 2 * 3_600_000;
    const olay = { kaynakId: 'k1', baslangic, bitis: baslangic + 3_600_000, tumGun: false, baslik: { sinif: 'ozel', deger: 'KANARYA-TAKVIM-9' } };
    const kisiselMk = {
      notlar: { etkinMi: () => false },
      takvim: { etkinMi: () => true, liste: () => ({ olaylar: [olay], gorevler: [] }) },
    } as unknown as MobilKopruKurulumu['kisiselMk'];
    o = await ucOrtamKur({ role: { vapid: { ...vapid, konu: 'mailto:test@example.invalid' } }, fetchFn, ek: { kisiselMk } });
    await o.macAc();
    const tel = await o.telefon();
    await eslestir(o, tel);
    // Tarayıcı aboneliği: P-256 anahtarı telefonda kalır, röleye yalnız uç, Mac'e şifreli zarfla anahtarlar.
    const ua = await altKripto().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) as AnahtarCifti;
    const p256dh = b64e(new Uint8Array(await altKripto().exportKey('raw', ua.publicKey)));
    const auth = b64e(rastgeleBaytlar(16));
    const endpoint = 'https://fcm.googleapis.com/fcm/send/uctan-uca';
    expect((await tel.istek('/v1/push/abone', { endpoint })).durum).toBe(200);
    await tel.gonder({ tur: 'push.abone', islemId: kimlikUret(), endpoint, p256dh, auth });
    await bekle(() => o!.say('SELECT count(*) AS n FROM push_plan WHERE cihaz_id = ?', tel.id) === 1, 'push planı');
    expect(o.say('SELECT count(*) AS n FROM push_plan WHERE cihaz_id = ? AND zaman = ?', tel.id, baslangic - 600_000)).toBe(1);
    // Zamanı gelmeden gönderilmez.
    await o.role.tikler.push();
    expect(gonderimler).toHaveLength(0);
    // Mac uyurken zamanı gelir: röle tek başına gönderir.
    await o.macKapat();
    o.k.zaman.simdi = baslangic - 600_000;
    await o.role.tikler.push();
    expect(gonderimler).toHaveLength(1);
    const g = gonderimler[0]!;
    expect(g.url).toBe(endpoint);
    // Açık alanlar tek tip: takvim öğesi ilaçla aynı süre ve aciliyeti taşır (röle türü ayırt edemez).
    expect(g.basliklar).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '1800', Urgency: 'high' });
    expect(g.basliklar.Authorization).toMatch(/^vapid t=[^,]+, k=/);
    const duz = PushDuzMetinSemasi.parse(JSON.parse(await webPushCoz(g.govde, ua, p256dh, auth)));
    expect(duz).toMatchObject({ v: 1, tur: 'takvim', baslik: 'Takvim', govde: 'Takvim · 13:00', zaman: baslangic - 600_000 });
    expect(JSON.stringify(duz)).not.toContain('KANARYA');
    // Tek gönderim; ikinci tik yinelemez.
    await o.role.tikler.push();
    expect(gonderimler).toHaveLength(1);
    expect(o.kanaryaBul(['KANARYA-TAKVIM-9', auth, p256dh])).toEqual([]);
  });
});
