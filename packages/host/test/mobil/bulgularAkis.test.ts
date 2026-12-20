// İnceleme bulguları (akış): uyanış boşaltmasında canlı zarf, sayfalama, röle reddi, açılış kurtarması ve
// bitiş bildiriminin kalıcılık sırası. Sahte röle, sahte saat; ağ yok.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redact } from '@ofis/contracts';
import { kimlikUret, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OLAY_OBEK_MS } from '../../src/mobil/isler.js';
import { akit, kopruTestKur, type SahteTelefon, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
afterEach(() => { t?.kopru.baglanti.kapat(); t = null; });

const isGonder = (metin: string): Extract<TelYuk, { tur: 'is.gonder' }> => ({ tur: 'is.gonder', islemId: kimlikUret(), metin, kaynak: 'elle' });

async function sonuc(k: TestKurulumu, tel: SahteTelefon, macEd: string, islemId: string): Promise<Extract<MacYuk, { tur: 'islem.sonuc' }>[]> {
  return (await k.yukler(tel, macEd)).filter((y): y is Extract<MacYuk, { tur: 'islem.sonuc' }> => y.tur === 'islem.sonuc' && y.islemId === islemId);
}

/** Koşul ya da gerçek süre sınırı (WebCrypto iş parçacığı havuzu tur sayısına bağlı değil). */
async function kosul(f: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const son = Date.now() + ms;
  while (!(await f()) && Date.now() < son) await akit(2);
}

/** Mac uyur (röle kapatır), fn kuyruğu doldurur, Mac uyanır (geri çekilme süresi). */
async function uyuVeUyan(k: TestKurulumu, fn: () => Promise<void>): Promise<void> {
  k.role.kapat(1006);
  await akit(5);
  await fn();
  await k.zaman.ilerle(1000);
}

describe('uyanış boşaltması', () => {
  it('boşaltma sürerken canlı gelen zarf kaybolmaz: yeniden bağlanmadan hemen işlenir', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    let birak: () => void = () => undefined;
    const kapi = new Promise<void>((coz) => { birak = coz; });
    const asil = k.gm.planla.getMockImplementation();
    k.gm.planla.mockImplementationOnce(async (p) => { await kapi; return asil!(p); });
    const bekleyen = isGonder('bekleyen');
    await uyuVeUyan(k, async () => { k.role.tmEkle(await tel.zarf(bekleyen, macX, k.zaman.simdi), false); });
    await kosul(() => k.gm.planla.mock.calls.length === 1);
    expect(k.kopru.baglanti.durum).toBe('bosaltiyor');
    // GM ilk işi planlarken telefondan yeni iş: röle canlı iletir.
    const canli = isGonder('canli');
    k.role.tmEkle(await tel.zarf(canli, macX, k.zaman.simdi));
    await akit(10);
    birak();
    await kosul(() => k.gm.planla.mock.calls.length === 2 && k.role.kuyrukTm.length === 0);
    await k.kopru.bekle();
    expect(k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['bekleyen', 'canli']);
    expect(k.role.kuyrukTm).toEqual([]);
    expect(k.role.baglantiSayisi).toBe(2);
    expect((await sonuc(k, tel, macEd, canli.islemId))[0]).toMatchObject({ durum: 'tamam' });
  });

  it('200 üstü kuyruk sayfa sayfa toplanır (imleç teslimden bağımsız), son zarf da işlenir', async () => {
    const k = kopruTestKur();
    t = k;
    const { macX, tel } = await k.hazirla();
    await k.baglan();
    const yukler: TelYuk[] = Array.from({ length: 201 }, () => ({ tur: 'not.tamamla', islemId: kimlikUret(), notId: 'yok', revizyon: 1 }));
    const zarflar = await Promise.all(yukler.map((y, i) => tel.zarf(y, macX, k.zaman.simdi, i + 1)));
    const once = k.role.bekleyenIstekleri;
    await uyuVeUyan(k, async () => { for (const z of zarflar) k.role.tmEkle(z, false); });
    await kosul(() => k.kopru.baglanti.durum === 'canli', 20_000);
    await k.kopru.bekle();
    expect(k.role.kuyrukTm).toEqual([]);
    expect(k.role.bekleyenIstekleri - once).toBe(2);
    expect(k.db.get("SELECT COUNT(*) AS n FROM mobil_gelen WHERE tur = 'not.tamamla'")).toEqual({ n: 201 });
    expect(new Set(k.role.teslimler).size).toBeGreaterThanOrEqual(201);
  }, 30_000);

  /** 201 zarf: 1. bağımsız iş, 198 not, 200. hedef iş, 201. onun iptali (ikinci sayfada). */
  async function iptalKumesi(k: TestKurulumu, tel: SahteTelefon, macX: string) {
    const bagimsiz = isGonder('bağımsız');
    const hedef = isGonder('hedef');
    const iptal: TelYuk = { tur: 'is.iptal', islemId: kimlikUret(), hedefIslemId: hedef.islemId };
    const notlar: TelYuk[] = Array.from({ length: 198 }, () => ({ tur: 'not.tamamla', islemId: kimlikUret(), notId: 'yok', revizyon: 1 }));
    const yukler: TelYuk[] = [bagimsiz, ...notlar, hedef, iptal];
    const zarflar = await Promise.all(yukler.map((y) => tel.zarf(y, macX, k.zaman.simdi)));
    return { bagimsiz, hedef, iptal, zarflar };
  }

  it('200. zarf iş, 201. zarf onun iptali: bütün sayfalar toplanıp öncelik kümeye uygulanır, hedef GM\'e gitmez', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    const { bagimsiz, hedef, iptal, zarflar } = await iptalKumesi(k, tel, macX);
    const once = k.role.bekleyenIstekleri;
    await uyuVeUyan(k, async () => { for (const z of zarflar) k.role.tmEkle(z, false); });
    await kosul(() => k.kopru.baglanti.durum === 'canli' && k.role.kuyrukTm.length === 0, 20_000);
    await k.kopru.bekle();
    expect(k.role.bekleyenIstekleri - once).toBe(2);
    expect(k.role.kuyrukTm).toEqual([]);
    expect(k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['bağımsız']);
    expect((await sonuc(k, tel, macEd, bagimsiz.islemId))[0]).toMatchObject({ durum: 'tamam' });
    expect((await sonuc(k, tel, macEd, iptal.islemId))[0]).toMatchObject({ durum: 'tamam' });
    const h = await sonuc(k, tel, macEd, hedef.islemId);
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((s) => s.durum === 'ret')).toBe(true);
  }, 30_000);

  it('ikinci sayfa gelmeden bağlantı koparsa yarım küme işlenmez ve teslim edilmez; yeniden bağlantıda tamamlanır', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    const { bagimsiz, hedef, zarflar } = await iptalKumesi(k, tel, macX);
    const once = k.role.bekleyenIstekleri;
    const teslimOnce = k.role.teslimler.length;
    // Bu bağlantıdaki ikinci `bekleyenler` yanıtsız kalır (ilk sayfa gelmiş, kalan 1).
    k.role.bekleyenTut = (no) => no === 2;
    await uyuVeUyan(k, async () => { for (const z of zarflar) k.role.tmEkle(z, false); });
    await kosul(() => k.role.bekleyenIstekleri - once === 2);
    await akit(20);
    await k.kopru.bekle();
    expect(k.kopru.baglanti.durum).toBe('bosaltiyor');
    expect(k.role.teslimler.length).toBe(teslimOnce);
    expect(k.gm.planla).not.toHaveBeenCalled();
    expect(k.role.kuyrukTm).toHaveLength(201);
    k.role.bekleyenTut = null;
    await uyuVeUyan(k, async () => undefined);
    await kosul(() => k.kopru.baglanti.durum === 'canli' && k.role.kuyrukTm.length === 0, 20_000);
    await k.kopru.bekle();
    expect(k.role.kuyrukTm).toEqual([]);
    expect(k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['bağımsız']);
    expect((await sonuc(k, tel, macEd, bagimsiz.islemId))[0]).toMatchObject({ durum: 'tamam' });
    const h = await sonuc(k, tel, macEd, hedef.islemId);
    expect(h.length).toBeGreaterThan(0);
    expect(h.every((s) => s.durum === 'ret')).toBe(true);
    expect(k.role.baglantiSayisi).toBe(3);
  }, 30_000);
});

describe('röle giden zarfı reddederse', () => {
  it('kalıcı ret satırı düşürür; geçici ret tikte yeniden gönderilir; süresi geçen gönderilmez', async () => {
    const k = kopruTestKur();
    t = k;
    const { macX, tel } = await k.hazirla();
    await k.baglan();
    const esitle = (): Promise<void> => tel.zarf({ tur: 'esitle.iste', islemId: kimlikUret(), neler: ['proje'] }, macX, k.zaman.simdi)
      .then((z) => { k.role.tmEkle(z); });
    k.role.mtRet = 'zaman_disi';
    await esitle();
    await kosul(() => k.role.gelenMt.length >= 2);
    await k.kopru.bekle();
    await akit(10);
    expect(k.db.get('SELECT COUNT(*) AS n FROM mobil_giden')).toEqual({ n: 0 });
    // Geçici: satırlar kalır, sonraki tikte yeniden gider ve `alindi` ile silinir.
    k.role.mtRet = 'kuyruk_dolu';
    const once = k.role.gelenMt.length;
    await esitle();
    await kosul(() => k.role.gelenMt.length >= once + 2);
    await k.kopru.bekle();
    await akit(10);
    const kalan = (k.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM mobil_giden')?.n ?? 0);
    expect(kalan).toBeGreaterThan(0);
    k.role.mtRet = null;
    const yeniden = k.role.gelenMt.length;
    await k.kopru.tik({ simdi: k.zaman.simdi, acilis: false, uykudanDondu: false });
    await akit(10);
    expect(k.role.gelenMt.length).toBeGreaterThanOrEqual(yeniden + kalan);
    expect(k.db.get('SELECT COUNT(*) AS n FROM mobil_giden')).toEqual({ n: 0 });
    // Süresi geçmiş satır bir daha gönderilmez.
    k.role.mtRet = 'kuyruk_dolu';
    await esitle();
    await kosul(() => (k.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM mobil_giden')?.n ?? 0) > 0);
    await k.kopru.bekle();
    await akit(10);
    const eskiler = k.db.all<{ id: string }>('SELECT id FROM mobil_giden').map((r) => r.id);
    k.role.mtRet = null;
    k.zaman.simdi += 30 * 86_400_000;
    const sonra = k.role.gelenMt.length;
    await k.kopru.tik({ simdi: k.zaman.simdi, acilis: false, uykudanDondu: false });
    await akit(10);
    expect(k.db.get('SELECT COUNT(*) AS n FROM mobil_giden')).toEqual({ n: 0 });
    expect(k.role.gelenMt.slice(sonra).map((z) => z.id).filter((id) => eskiler.includes(id))).toEqual([]);
  });
});

describe('açılış kurtarması (teslim edilmiş, bitmemiş iş)', () => {
  /**
   * `gorevler`: önceki örnekte (alındıktan sonra) açılmış görevlerin DB'deki (redakte) prompt'ları.
   * `bagli`: ilk görev bu işleme mobil_is ile kalıcı bağlanmış mı.
   */
  async function yarimKalan(metin: string, yetkili: boolean, gorevler: string[], bagli = false) {
    const db = dbAc(':memory:');
    migrationUygula(db);
    const sirlar = new BellekSirYazici();
    let k = kopruTestKur({ db, sirlar });
    const { macEd, macX, tel } = await k.hazirla();
    const yuk = isGonder(metin);
    const zarf = await tel.zarf(yuk, macX, k.zaman.simdi);
    db.run(`INSERT INTO mobil_gelen(islem_id, cihaz_id, tur, durum, alindi_at, guncellendi_at, zarf_json, yetkili)
      VALUES (?, ?, 'is.gonder', 'isleniyor', ?, ?, ?, ?)`, yuk.islemId, tel.id, k.zaman.simdi, k.zaman.simdi, JSON.stringify(zarf), yetkili ? 1 : 0);
    for (const [i, prompt] of gorevler.entries()) {
      db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES (?, ?, 'kullanici', ?, 'gm', 'planlaniyor')",
        i === 0 ? 'onceki-gorev' : `onceki-gorev-${i}`, k.zaman.simdi + 5 + i, prompt);
    }
    if (bagli) db.run("INSERT INTO mobil_is(gorev_id, islem_id, son_asama) VALUES ('onceki-gorev', ?, 'alindi')", yuk.islemId);
    k.kopru.baglanti.kapat();
    k = kopruTestKur({ db, sirlar });
    t = k;
    await k.hazirla(tel);
    const durdur = k.kopru.baslat();
    await k.baglan();
    await kosul(async () => (await sonuc(k, tel, macEd, yuk.islemId)).length > 0);
    return { k, s: (await sonuc(k, tel, macEd, yuk.islemId))[0], durdur, yuk, db };
  }

  it('GM çağrılmadan kapanan yetkili iş yeniden yürür (içerik kalıcıydı)', async () => {
    const { k, s, durdur, yuk, db } = await yarimKalan('kurtarılacak', true, []);
    expect(k.gm.planla.mock.calls.map((c) => c[0].prompt)).toEqual(['kurtarılacak']);
    expect(s).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
    expect(db.get('SELECT durum, zarf_json AS z FROM mobil_gelen WHERE islem_id = ?', yuk.islemId)).toEqual({ durum: 'tamam', z: null });
    await durdur();
  });

  it('kalıcı bağlı görev yeniden planlanmaz; adayı olmayan yetkisiz yarım iş zorunlu plan onayıyla planlanır', async () => {
    const a = await yarimKalan('oluşmuş', true, ['oluşmuş'], true);
    expect(a.k.gm.planla).not.toHaveBeenCalled();
    expect(a.s).toMatchObject({ durum: 'tamam', gorevId: 'onceki-gorev' });
    expect(a.db.get('SELECT COUNT(*) AS n FROM mobil_is')).toEqual({ n: 1 });
    await a.durdur();
    a.k.kopru.baglanti.kapat();
    const b = await yarimKalan('yetkisiz', false, []);
    expect(b.k.gm.planla.mock.calls.map((c) => [c[0].prompt, c[1]])).toEqual([['yetkisiz', { planOnayiZorla: true }]]);
    expect(b.s).toMatchObject({ durum: 'tamam', gorevId: 'gorev-1' });
    await b.durdur();
  });

  it('bağsız aday (tek ya da iki) sahiplenilmez: `belirsiz`, yeni bağ ve GM çağrısı yok; redakte prompt eşleşir', async () => {
    const metin = 'Siteyi güncelle ghp_abcdefghijklmnopqrstuvwxyz0123456789 ile';
    expect(redact(metin)).not.toBe(metin);
    // Tek aday, sır içeren metnin redakte prompt'u: eşleşme olmasa GM çağrılırdı.
    const a = await yarimKalan(metin, true, [redact(metin)]);
    expect(a.k.gm.planla).not.toHaveBeenCalled();
    expect(a.s).toMatchObject({ durum: 'belirsiz', kod: 'belirsiz' });
    expect(a.db.get('SELECT COUNT(*) AS n FROM mobil_is')).toEqual({ n: 0 });
    await a.durdur();
    a.k.kopru.baglanti.kapat();
    const b = await yarimKalan('ikiz', true, ['ikiz', 'ikiz']);
    expect(b.k.gm.planla).not.toHaveBeenCalled();
    expect(b.s).toMatchObject({ durum: 'belirsiz', kod: 'belirsiz' });
    expect(b.db.get('SELECT COUNT(*) AS n FROM mobil_is')).toEqual({ n: 0 });
    await b.durdur();
  });
});

describe('iş bitişi', () => {
  it('`is.sonuc` kalıcı yazılamazsa bitiş bildirildi işaretlenmez; eşitleme yeniden gönderir', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    const yuk = isGonder('bitecek');
    k.role.tmEkle(await tel.zarf(yuk, macX, k.zaman.simdi));
    await kosul(() => k.gm.planla.mock.calls.length === 1);
    await k.kopru.bekle();
    k.db.run("UPDATE task SET status = 'bitti' WHERE id = 'gorev-1'");
    // Sıra: `is.durum` (1. yazım) → `is.sonuc` (2. yazım, başarısız).
    const depo = k.kopru.depo;
    const asil = depo.gidenEkle.bind(depo);
    let n = 0;
    const yaz = vi.spyOn(depo, 'gidenEkle').mockImplementation((...a) => {
      if (++n === 2) throw new Error('disk dolu');
      asil(...a);
    });
    k.yayinci.yay({ type: 'gorev.bitti', ts: k.zaman.simdi, gorevId: 'gorev-1', calisanId: 'x' });
    await k.zaman.ilerle(OLAY_OBEK_MS);
    await kosul(() => n >= 2);
    await k.kopru.bekle();
    await akit(10);
    expect(n).toBeGreaterThanOrEqual(2);
    yaz.mockRestore();
    expect(k.db.get("SELECT bitti_bildirildi AS b FROM mobil_is WHERE gorev_id = 'gorev-1'")).toEqual({ b: 0 });
    // Yeniden bağlanınca eşitleme bitişi gönderir ve ancak o zaman işaretler.
    k.role.kapat(1006);
    await akit(5);
    await k.zaman.ilerle(1000);
    await kosul(() => k.kopru.baglanti.durum === 'canli');
    await k.kopru.bekle();
    await kosul(async () => (await k.yukler(tel, macEd)).some((y) => y.tur === 'is.sonuc'));
    expect((await k.yukler(tel, macEd)).filter((y) => y.tur === 'is.sonuc')).toHaveLength(1);
    expect(k.db.get("SELECT bitti_bildirildi AS b FROM mobil_is WHERE gorev_id = 'gorev-1'")).toEqual({ b: 1 });
  });
});
