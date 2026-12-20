// Coolify nöbeti: iki taze gözlemle geçiş, sessiz taban, stale kopya, toplu ve sınırlı nötr push.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64d, b64e, p256AcikIceAktar, rastgeleBaytlar, utf8Coz, webPushAnahtarTuret, type AnahtarCifti } from '@ofis/mobil-protokol';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { CoolifyNobeti, KESINTI_ARALIGI_MS, type CoolifyNobetPaneli, type NobetKaydi, type NobetMetni } from '../../src/mobil/coolifyNobeti.js';
import { MobilDepo } from '../../src/mobil/depo.js';
import { akit, BASLANGIC, kopruTestKur, type SahteTelefon, type TestKurulumu } from './sahteRole.js';

type Uygulama = CoolifyNobetPaneli['uygulamalar'][number];

function kur(gitti = true, kayit?: NobetKaydi, baslangic = BASLANGIC) {
  let simdi = baslangic;
  const bildir = vi.fn<(m: NobetMetni) => Promise<boolean>>(async () => gitti);
  const nobet = new CoolifyNobeti({ saat: () => simdi, bildir, kayit });
  const panel = (uygulamalar: Uygulama[], ek: Partial<CoolifyNobetPaneli> = {}): CoolifyNobetPaneli =>
    ({ panelId: 'panel-a', observedAt: simdi, stale: false, sorun: null, uygulamalar, ...ek });
  /** Saat ilerler, gözlem o anın zamanını taşır. */
  const gozle = async (p: () => CoolifyNobetPaneli[], ms = 60_000): Promise<void> => {
    simdi += ms;
    await nobet.gozle(p());
  };
  return { nobet, bildir, panel, gozle, saat: () => simdi };
}

const iyi: Uygulama = { uuid: 'u1', ad: 'site', durum: 'running', saglik: 'saglikli' };
const kotu: Uygulama = { uuid: 'u1', ad: 'site', durum: 'running', saglik: 'sagliksiz' };

describe('Coolify nöbeti', () => {
  it('ilk kötü gözlem sessiz tabandır; düzelmesi de bildirilmez', async () => {
    const t = kur();
    for (let i = 0; i < 3; i++) await t.gozle(() => [t.panel([kotu])]);
    for (let i = 0; i < 3; i++) await t.gozle(() => [t.panel([iyi])]);
    expect(t.bildir).not.toHaveBeenCalled();
  });

  it('tekrarlanan zaman damgası ikinci gözlem sayılmaz; iki taze kesinti ve iyileşme bildirilir', async () => {
    const t = kur();
    await t.gozle(() => [t.panel([iyi])]);
    await t.gozle(() => [t.panel([kotu])]);
    const ayni = t.panel([kotu]);
    await t.gozle(() => [ayni]);
    await t.gozle(() => [ayni]);
    expect(t.bildir).not.toHaveBeenCalled();
    await t.gozle(() => [t.panel([kotu])]);
    expect(t.bildir.mock.calls).toEqual([[{ baslik: 'Ortam kesintisi', govde: 'Bir ortamda kesinti var' }]]);
    await t.gozle(() => [t.panel([iyi])]);
    expect(t.bildir).toHaveBeenCalledTimes(1);
    await t.gozle(() => [t.panel([iyi])]);
    expect(t.bildir.mock.calls[1]).toEqual([{ baslik: 'Ortam düzeldi', govde: 'Bir ortam yeniden çalışıyor' }]);
  });

  it('degraded kesintidir; exited+sagliksiz, bilinmeyen sağlık ve kaybolan satır kanıt değildir', async () => {
    const t = kur();
    await t.gozle(() => [t.panel([iyi])]);
    await t.gozle(() => [t.panel([{ ...iyi, durum: 'exited', saglik: 'sagliksiz' }])]);
    await t.gozle(() => [t.panel([{ ...iyi, durum: 'exited', saglik: 'sagliksiz' }])]);
    expect(t.bildir).not.toHaveBeenCalled();
    await t.gozle(() => [t.panel([{ ...iyi, durum: 'degraded', saglik: 'bilinmiyor' }])]);
    await t.gozle(() => [t.panel([{ ...iyi, durum: 'degraded', saglik: 'bilinmiyor' }])]);
    expect(t.bildir).toHaveBeenCalledTimes(1);
    // İyileşme kanıtı olmayanlar: exited, bilinmeyen sağlık, kaybolan satır.
    await t.gozle(() => [t.panel([{ ...iyi, durum: 'exited' }])]);
    await t.gozle(() => [t.panel([{ ...iyi, saglik: 'bilinmiyor' }])]);
    await t.gozle(() => [t.panel([])]);
    await t.gozle(() => [t.panel([])]);
    expect(t.bildir).toHaveBeenCalledTimes(1);
  });

  it('panel erişim hatası sorun.zaman ile sayılır; stale uygulama kopyası sayılmaz', async () => {
    const t = kur();
    await t.gozle(() => [t.panel([iyi])]);
    const okundu = t.saat();
    const hata = (neden: string) => () => [t.panel([kotu], { observedAt: okundu, stale: true, sorun: { neden, zaman: t.saat() } })];
    // Hız sınırı erişim hatası değildir (zinciri de keser).
    await t.gozle(hata('erisilemedi'));
    await t.gozle(hata('hiz_siniri'));
    await t.gozle(hata('zaman_asimi'));
    expect(t.bildir).not.toHaveBeenCalled();
    // Yeni hata zamanı: ikinci taze erişim hatası; stale kötü uygulama kopyası kesinti eklemez.
    await t.gozle(hata('sunucu_hatasi'));
    expect(t.bildir.mock.calls).toEqual([[{ baslik: 'Ortam kesintisi', govde: 'Bir ortamda kesinti var' }]]);
  });

  it('aynı tikteki geçişler tek push; içerikte ad, UUID ve panel yok', async () => {
    const t = kur();
    const b = { ...iyi, uuid: 'u2', ad: 'api' };
    await t.gozle(() => [t.panel([iyi, b])]);
    await t.gozle(() => [t.panel([kotu, { ...b, saglik: 'sagliksiz' }])]);
    await t.gozle(() => [t.panel([kotu, { ...b, saglik: 'sagliksiz' }])]);
    expect(t.bildir.mock.calls).toEqual([[{ baslik: 'Ortam kesintisi', govde: '2 ortamda kesinti var' }]]);
    // Biri düzelir, öbürü yeniden kesilmez: karışık değil, tek iyileşme.
    await t.gozle(() => [t.panel([iyi, { ...b, saglik: 'sagliksiz' }])]);
    await t.gozle(() => [t.panel([iyi, { ...b, saglik: 'sagliksiz' }])]);
    expect(t.bildir.mock.calls[1]).toEqual([{ baslik: 'Ortam düzeldi', govde: 'Bir ortam yeniden çalışıyor' }]);
    const metin = JSON.stringify(t.bildir.mock.calls);
    for (const yasak of ['site', 'api', 'u1', 'u2', 'panel-a', 'http']) expect(metin).not.toContain(yasak);
  });

  it('karışık tik tek push ile gider', async () => {
    const t = kur();
    const b = { ...iyi, uuid: 'u2' };
    await t.gozle(() => [t.panel([iyi, b])]);
    await t.gozle(() => [t.panel([kotu, b])]);
    await t.gozle(() => [t.panel([kotu, b])]);
    await t.gozle(() => [t.panel([iyi, { ...b, durum: 'degraded' }])]);
    await t.gozle(() => [t.panel([iyi, { ...b, durum: 'degraded' }])]);
    expect(t.bildir.mock.calls[1]).toEqual([{ baslik: 'Ortam durumu değişti', govde: '1 kesinti, 1 iyileşme' }]);
  });

  it('birim başına kesinti 30 dakikada bir; susturulan kesintinin iyileşmesi sessiz', async () => {
    const t = kur();
    const dongu = async (u: Uygulama): Promise<void> => { await t.gozle(() => [t.panel([u])]); await t.gozle(() => [t.panel([u])]); };
    await t.gozle(() => [t.panel([iyi])]);
    await dongu(kotu);
    await dongu(iyi);
    expect(t.bildir).toHaveBeenCalledTimes(2);
    await dongu(kotu);
    await dongu(iyi);
    expect(t.bildir).toHaveBeenCalledTimes(2);
    await t.gozle(() => [t.panel([iyi])], KESINTI_ARALIGI_MS);
    await dongu(kotu);
    expect(t.bildir).toHaveBeenCalledTimes(3);
    expect(t.bildir.mock.calls[2]).toEqual([{ baslik: 'Ortam kesintisi', govde: 'Bir ortamda kesinti var' }]);
  });

  it('push gitmezse (aboneliksiz/çevrimdışı) kesinti her tikte yeniden denenir; gitmemiş kesintinin iyileşmesi sessiz', async () => {
    const t = kur(false);
    await t.gozle(() => [t.panel([iyi])]);
    for (const u of [kotu, kotu, iyi, iyi, kotu, kotu]) await t.gozle(() => [t.panel([u])]);
    expect(t.bildir.mock.calls.map(([m]) => m.baslik)).toEqual(['Ortam kesintisi', 'Ortam kesintisi', 'Ortam kesintisi']);
  });

  it('gitmeyen ya da hata fırlatan push süren kesintide sonraki tikte gider; iyileşme de yeniden denenir', async () => {
    const t = kur();
    t.bildir.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('röle koptu'));
    await t.gozle(() => [t.panel([iyi])]);
    await t.gozle(() => [t.panel([kotu])]);
    await t.gozle(() => [t.panel([kotu])]);
    await expect(t.gozle(() => [t.panel([kotu])])).resolves.toBeUndefined();
    await t.gozle(() => [t.panel([kotu])]);
    expect(t.bildir.mock.calls.map(([m]) => m.baslik)).toEqual(['Ortam kesintisi', 'Ortam kesintisi', 'Ortam kesintisi']);
    await t.gozle(() => [t.panel([kotu])]);
    expect(t.bildir).toHaveBeenCalledTimes(3);
    // İyileşme push'u gitmezse bayrak korunur, sonraki tikte gider.
    t.bildir.mockResolvedValueOnce(false);
    await t.gozle(() => [t.panel([iyi])]);
    await t.gozle(() => [t.panel([iyi])]);
    await t.gozle(() => [t.panel([iyi])]);
    expect(t.bildir.mock.calls.slice(3).map(([m]) => m.baslik)).toEqual(['Ortam düzeldi', 'Ortam düzeldi']);
    await t.gozle(() => [t.panel([iyi])]);
    expect(t.bildir).toHaveBeenCalledTimes(5);
  });

  it('30 dk sınırına takılan ve süren kesinti sınır dolunca bildirilir', async () => {
    const t = kur();
    await t.gozle(() => [t.panel([iyi])]);
    for (const u of [kotu, kotu, iyi, iyi, kotu, kotu]) await t.gozle(() => [t.panel([u])]);
    expect(t.bildir.mock.calls.map(([m]) => m.baslik)).toEqual(['Ortam kesintisi', 'Ortam düzeldi']);
    // İlk kesinti push'u 2. dakikada; ikinci kesinti 32. dakikada sınır dolunca gider.
    for (let i = 0; i < 30; i++) await t.gozle(() => [t.panel([kotu])]);
    expect(t.bildir.mock.calls.map(([m]) => m.baslik)).toEqual(['Ortam kesintisi', 'Ortam düzeldi', 'Ortam kesintisi']);
    for (let i = 0; i < 5; i++) await t.gozle(() => [t.panel([kotu])]);
    expect(t.bildir).toHaveBeenCalledTimes(3);
  });

  it('duyurulmuş kesinti yeniden başlamayı aşar: yeni nöbetçi iyileşmeyi bildirir', async () => {
    let kayitli: Record<string, number> = {};
    const kayit: NobetKaydi = { oku: () => kayitli, yaz: (d) => { kayitli = d; } };
    const t = kur(true, kayit);
    await t.gozle(() => [t.panel([iyi])]);
    await t.gozle(() => [t.panel([kotu])]);
    await t.gozle(() => [t.panel([kotu])]);
    expect(Object.keys(kayitli)).toEqual(['u|panel-a|u1']);
    // Yeniden başlama: hâlâ kötü gözlem sessiz, iki sağlıklı gözlem iyileşme push'u.
    const y = kur(true, kayit, t.saat());
    await y.gozle(() => [y.panel([kotu])]);
    await y.gozle(() => [y.panel([iyi])]);
    expect(y.bildir).not.toHaveBeenCalled();
    await y.gozle(() => [y.panel([iyi])]);
    expect(y.bildir.mock.calls).toEqual([[{ baslik: 'Ortam düzeldi', govde: 'Bir ortam yeniden çalışıyor' }]]);
    expect(kayitli).toEqual({});
  });

  it('kaybolan panelin kayıtlı kesintisi düşer', async () => {
    let kayitli: Record<string, number> = { 'u|eski-panel|u9': BASLANGIC };
    const t = kur(true, { oku: () => kayitli, yaz: (d) => { kayitli = d; } });
    await t.gozle(() => [t.panel([iyi])]);
    expect(kayitli).toEqual({});
  });
});

describe('Coolify nöbeti köprü tikinde', () => {
  let k: TestKurulumu | null = null;
  afterEach(() => { k?.kopru.baglanti.kapat(); k?.db.kapat(); k = null; });

  /** Yeniden başlamada aynı SQLite, sırlar, telefon ve push aboneliği. */
  interface Onceki { db: Db; sirlar: BellekSirYazici; tel: SahteTelefon; ua: AnahtarCifti; auth: ReturnType<typeof rastgeleBaytlar>; simdi: number }

  async function kopruKur(abonelik: boolean, onceki?: Onceki) {
    const paneller: CoolifyNobetPaneli[] = [];
    const ek = { m5: { ortamlar: { coolifyDurumu: () => paneller } } };
    const t = kopruTestKur(onceki === undefined ? { ek } : { db: onceki.db, sirlar: onceki.sirlar, ek });
    k = t;
    if (onceki !== undefined) t.zaman.simdi = onceki.simdi;
    const { tel } = await t.hazirla(onceki?.tel);
    const ua = onceki?.ua ?? await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as AnahtarCifti;
    const uaAcik = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
    const auth = onceki?.auth ?? rastgeleBaytlar(16);
    if (abonelik && onceki === undefined) {
      t.db.run('UPDATE mobil_cihaz SET push_endpoint = ?, push_p256dh = ?, push_auth = ? WHERE id = ?',
        'https://fcm.googleapis.com/fcm/send/x', b64e(uaAcik), b64e(auth), tel.id);
    }
    await t.baglan();
    const tik = async (u: Uygulama): Promise<void> => {
      t.zaman.simdi += 60_000;
      paneller.splice(0, 1, { panelId: 'panel-gizli', observedAt: t.zaman.simdi, stale: false, sorun: null, uygulamalar: [u] });
      await t.kopru.tik({ simdi: t.zaman.simdi, acilis: false, uykudanDondu: false });
    };
    /** Telefon tarayıcısı gibi push gövdesini çözer. */
    const coz = async (govdeB64: string): Promise<Record<string, unknown>> => {
      const govde = b64d(govdeB64);
      const idlen = govde[20] ?? 0;
      const asAcik = new Uint8Array(govde.subarray(21, 21 + idlen));
      const { cek, nonce } = await webPushAnahtarTuret({
        gizli: ua.privateKey, karsiAcik: await p256AcikIceAktar(asAcik), auth, uaAcik, asAcik, tuz: new Uint8Array(govde.subarray(0, 16)),
      });
      const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
      const duz = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, new Uint8Array(govde.subarray(21 + idlen))));
      let son = duz.length - 1;
      while (son > 0 && duz[son] === 0) son--;
      return JSON.parse(utf8Coz(duz.subarray(0, son))) as Record<string, unknown>;
    };
    const anliklar = () => t.role.cerceveler.flatMap((c) => (c.t === 'push.simdi' ? [c.oge] : []));
    const sonraki = (): Onceki => ({ db: t.db, sirlar: t.sirlar, tel, ua, auth, simdi: t.zaman.simdi });
    return { t, tik, coz, anliklar, sonraki };
  }

  /** Push gövdelerinin başlıkları (en az `adet` push beklenir). */
  async function basliklar(n: Awaited<ReturnType<typeof kopruKur>>, adet: number): Promise<unknown[]> {
    const son = Date.now() + 5000;
    while (n.anliklar().length < adet && Date.now() < son) await akit(2);
    await akit(10);
    return Promise.all(n.anliklar().map(async (o) => (await n.coz(o.govde))['baslik']));
  }

  const kayitSatiri = (db: Db) => db.get<{ observed_at: number; data_json: string }>(
    "SELECT observed_at, data_json FROM env_snapshot WHERE kind = 'mobil-nobet' AND target = 'coolify'");

  it('kesinti tur=is ve sabit ortam etiketiyle nötr push olarak gider', async () => {
    const { tik, coz, anliklar } = await kopruKur(true);
    const gizli = { ...iyi, uuid: 'uuid-gizli', ad: 'ad-gizli' };
    for (const u of [gizli, { ...gizli, saglik: 'sagliksiz' }, { ...gizli, saglik: 'sagliksiz' }]) await tik(u);
    const son = Date.now() + 5000;
    while (anliklar().length < 1 && Date.now() < son) await akit(2);
    const pushlar = await Promise.all(anliklar().map((o) => coz(o.govde)));
    expect(pushlar).toEqual([expect.objectContaining({ tur: 'is', baslik: 'Ortam kesintisi', govde: 'Bir ortamda kesinti var', etiket: 'ortam' })]);
    expect(JSON.stringify(pushlar)).not.toMatch(/gizli/);
  });

  it('push aboneliği yokken anlık push çıkmaz', async () => {
    const { tik, anliklar } = await kopruKur(false);
    for (const u of [iyi, kotu, kotu]) await tik(u);
    await akit(20);
    expect(anliklar()).toEqual([]);
  });

  it('duyurulmuş kesinti köprü yeniden kurulumunu aşar: süren kesinti sessiz, iki iyi gözlem tek iyileşme', async () => {
    const ilk = await kopruKur(true);
    for (const u of [iyi, kotu, kotu]) await ilk.tik(u);
    expect(await basliklar(ilk, 1)).toEqual(['Ortam kesintisi']);
    const yazilan = kayitSatiri(ilk.t.db);
    expect(JSON.parse(yazilan?.data_json ?? '{}')).toEqual({ 'u|panel-gizli|u1': ilk.t.zaman.simdi });
    // Değişmeyen tik kaydı yeniden yazmaz.
    await ilk.tik(kotu);
    expect(kayitSatiri(ilk.t.db)).toEqual(yazilan);
    const onceki = ilk.sonraki();
    ilk.t.kopru.baglanti.kapat();
    await akit(5);

    const ikinci = await kopruKur(true, onceki);
    for (const u of [kotu, kotu]) await ikinci.tik(u);
    await akit(20);
    expect(ikinci.anliklar()).toEqual([]);
    await ikinci.tik(iyi);
    await akit(20);
    expect(ikinci.anliklar()).toEqual([]);
    await ikinci.tik(iyi);
    expect(await basliklar(ikinci, 1)).toEqual(['Ortam düzeldi']);
    expect(JSON.parse(kayitSatiri(ikinci.t.db)?.data_json ?? 'null')).toEqual({});
  });

  it('gönderilemeyen kesinti kalıcılaşmaz', async () => {
    const { t, tik } = await kopruKur(false);
    for (const u of [iyi, kotu, kotu, kotu]) await tik(u);
    await akit(20);
    expect(kayitSatiri(t.db)).toBeUndefined();
  });
});

describe('MobilDepo nöbet kaydı', () => {
  const kur = (): Db => { const db = dbAc(':memory:'); migrationUygula(db); return db; };
  const hamYaz = (db: Db, veri: string): void => {
    db.run("INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('mobil-nobet', 'coolify', 1, ?)", veri);
  };

  it('eksik, bozuk JSON ve geçersiz biçim boş kayıtla açılır', () => {
    for (const veri of [null, '{bozuk', '[1,2]', '{"u|p|a":"dun"}', '{"u|p|a":-5}', '{"u|p|a":1.5}']) {
      const db = kur();
      if (veri !== null) hamYaz(db, veri);
      expect(new MobilDepo(db).nobetKaydi(() => 7).oku()).toEqual({});
      db.kapat();
    }
  });

  it('yazılan eşleme geri okunur; yalnız kendi anahtarına yazar', () => {
    const db = kur();
    db.run("INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('git-ilk', 'coolify', 1, '{}')");
    const kayit = new MobilDepo(db).nobetKaydi(() => 42);
    kayit.yaz({ 'u|p|a': BASLANGIC });
    kayit.yaz({ 'u|p|a': BASLANGIC, 'p|p': BASLANGIC + 1 });
    expect(kayit.oku()).toEqual({ 'u|p|a': BASLANGIC, 'p|p': BASLANGIC + 1 });
    expect(db.all('SELECT kind, observed_at FROM env_snapshot ORDER BY kind'))
      .toEqual([{ kind: 'git-ilk', observed_at: 1 }, { kind: 'mobil-nobet', observed_at: 42 }]);
    db.kapat();
  });
});
