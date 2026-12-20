import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { birlesimAnahtari, kimlikUret, zarfOlustur, type Zarf } from '@ofis/mobil-protokol';
import { roleDbAc } from '../src/db.js';
import { KuyrukDeposu, SAYFA_BAYT_EN_COK } from '../src/kuyruk/depo.js';
import {
  elSikis,
  istek,
  macZarfi,
  ortamKur,
  telefonEsle,
  telZarfi,
  ucUret,
  yenidenAc,
  type Ortam,
  type Telefon,
  type TestIstemci,
} from './yardimci.js';

let ortam: Ortam | null = null;
afterEach(async () => {
  await ortam?.role.kapat();
  ortam = null;
});

async function hazirla(ek: Parameters<typeof ortamKur>[0] = {}): Promise<{ o: Ortam; mac: TestIstemci; tel: Telefon }> {
  const o = await ortamKur(ek);
  ortam = o;
  const mac = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
  const tel = await telefonEsle(o, mac);
  return { o, mac, tel };
}

const imzaOf = (o: Ortam, tel: Telefon) => ({ cihazId: tel.id, edGizli: tel.e.gizli, zaman: o.saat.simdi });

describe('kuyruk', () => {
  it('Mac çevrimdışıyken gelen zarflar kalıcıdır; yeniden açılışta geliş sırasıyla, teslime dek tekrar verilir', async () => {
    const { o, mac, tel } = await hazirla();
    mac.kapat();
    await mac.kapanis;
    const telWs = await elSikis(o.port, 'tel', tel.id, tel.e.gizli);
    const z1 = await telZarfi(o, tel);
    const z2 = await telZarfi(o, tel);
    const z3 = await telZarfi(o, tel);
    telWs.gonder({ t: 'zarf', zarf: z1 });
    expect((await telWs.bekle('alindi')).id).toBe(z1.id);
    expect((await istek(o.port, { yol: '/v1/zarf', govde: z2, imza: imzaOf(o, tel) })).govde).toEqual({ alindi: z2.id });
    telWs.gonder({ t: 'zarf', zarf: z3 });
    expect((await telWs.bekle('alindi')).id).toBe(z3.id);
    // Aynı id ikinci kez: yeniden yazılmaz, yine alindi.
    telWs.gonder({ t: 'zarf', zarf: z1 });
    expect((await telWs.bekle('alindi')).id).toBe(z1.id);
    telWs.kapat();
    await telWs.kapanis;

    const o2 = await yenidenAc(o);
    ortam = o2;
    const sirayla = async (): Promise<{ idler: string[]; m: TestIstemci }> => {
      const m = await elSikis(o2.port, 'mac', 'mac', o2.mac.e.gizli);
      m.gonder({ t: 'bekleyenler', en: 200 });
      expect((await m.bekle('bekleyen.bitti')).kalan).toBe(0);
      const idler = m.mesajlar.flatMap((x) => (x.t === 'zarf' ? [x.zarf.id] : []));
      return { idler, m };
    };
    const ilk = await sirayla();
    expect(ilk.idler).toEqual([z1.id, z2.id, z3.id]);
    // Teslim etmeden kopar → yeniden bağlanınca aynı zarflar.
    ilk.m.kapat();
    await ilk.m.kapanis;
    const ikinci = await sirayla();
    expect(ikinci.idler).toEqual([z1.id, z2.id, z3.id]);
    ikinci.m.gonder({ t: 'teslim', idler: [z1.id, z2.id, z3.id] });
    await ikinci.m.esitle();
    ikinci.m.kapat();
    await ikinci.m.kapanis;
    const ucuncu = await sirayla();
    expect(ucuncu.idler).toEqual([]);
    ucuncu.m.kapat();
  });

  it('kısmi parti: en=2 → kalan 1', async () => {
    const { o, mac, tel } = await hazirla();
    for (let i = 0; i < 3; i++) await macZarfi(o, tel).then((z) => mac.gonder({ t: 'zarf', zarf: z }));
    await mac.esitle();
    const yanit = await istek(o.port, { yol: '/v1/zarflar?en=2', imza: imzaOf(o, tel) });
    expect(yanit.durum).toBe(200);
    const g = yanit.govde as { zarflar: { id: string }[]; kalan: number };
    expect(g.zarflar).toHaveLength(2);
    expect(g.kalan).toBe(1);
    const teslim = await istek(o.port, { yol: '/v1/teslim', govde: { idler: g.zarflar.map((z) => z.id) }, imza: imzaOf(o, tel) });
    expect(teslim.govde).toEqual({ tamam: true });
    const sonra = await istek(o.port, { yol: '/v1/zarflar', imza: imzaOf(o, tel) });
    expect((sonra.govde as { zarflar: unknown[] }).zarflar).toHaveLength(1);
    mac.kapat();
  });

  it('boşaltma imleci: aynı bağlantıda ardışık bekleyenler zarf yinelemez; tur bitince baştan', async () => {
    const { o, mac, tel } = await hazirla();
    mac.kapat();
    await mac.kapanis;
    const zarflar = [];
    for (let i = 0; i < 5; i++) {
      const z = await telZarfi(o, tel);
      expect((await istek(o.port, { yol: '/v1/zarf', govde: z, imza: imzaOf(o, tel) })).durum).toBe(202);
      zarflar.push(z.id);
    }
    const m = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    const tur = async (en: number): Promise<{ idler: string[]; kalan: number }> => {
      m.gonder({ t: 'bekleyenler', en });
      const { kalan } = await m.bekle('bekleyen.bitti');
      const idler = m.mesajlar.flatMap((x) => (x.t === 'zarf' ? [x.zarf.id] : []));
      m.mesajlar.length = 0;
      return { idler, kalan };
    };
    // Teslim gelmeden üç ardışık istek: her zarf bir kez.
    expect(await tur(2)).toEqual({ idler: zarflar.slice(0, 2), kalan: 3 });
    expect(await tur(2)).toEqual({ idler: zarflar.slice(2, 4), kalan: 1 });
    expect(await tur(2)).toEqual({ idler: zarflar.slice(4), kalan: 0 });
    // Yeni tur: teslim edilmeyenler baştan.
    m.gonder({ t: 'teslim', idler: zarflar.slice(0, 1) });
    expect(await tur(200)).toEqual({ idler: zarflar.slice(1), kalan: 0 });
    m.kapat();
  });

  it('birleştirme: aynı birlesim için yalnız sonuncusu bekler; canlı zarf saklanmaz', async () => {
    const { o, mac, tel } = await hazirla();
    const birlesim = await birlesimAnahtari(o.mac.x.gizli, tel.x.acik, 'bugun');
    const eski = await macZarfi(o, tel, { birlesim });
    const yeni = await macZarfi(o, tel, { birlesim, yuk: { tur: 'kayit.modu', modRev: 2, acik: true } });
    const canli = await macZarfi(o, tel, { canli: true, yuk: { tur: 'is.olay', modRev: 1, gorevId: 'g1', olaylar: [] } });
    for (const z of [eski, yeni, canli]) mac.gonder({ t: 'zarf', zarf: z });
    for (const z of [eski, yeni, canli]) expect((await mac.bekle('alindi', (c) => c.id === z.id)).id).toBe(z.id);
    const yanit = await istek(o.port, { yol: '/v1/zarflar', imza: imzaOf(o, tel) });
    expect((yanit.govde as { zarflar: { id: string }[] }).zarflar.map((z) => z.id)).toEqual([yeni.id]);
    // Çevrimiçi telefona canlı zarf iletilir.
    const telWs = await elSikis(o.port, 'tel', tel.id, tel.e.gizli);
    const canli2 = await macZarfi(o, tel, { canli: true, yuk: { tur: 'is.olay', modRev: 1, gorevId: 'g1', olaylar: [] } });
    mac.gonder({ t: 'zarf', zarf: canli2 });
    expect((await telWs.bekle('zarf')).zarf.id).toBe(canli2.id);
    telWs.kapat();
    mac.kapat();
  });

  it('TTL dolan tm zarfı silinir, telefon bağlanınca suresi_doldu alır', async () => {
    const { o, mac, tel } = await hazirla();
    mac.kapat();
    await mac.kapanis;
    const z = await telZarfi(o, tel, { bitis: o.saat.simdi + 60_000 });
    expect((await istek(o.port, { yol: '/v1/zarf', govde: z, imza: imzaOf(o, tel) })).durum).toBe(202);
    o.saat.simdi += 61_000;
    o.role.tikler.bakim();
    const telWs = await elSikis(o.port, 'tel', tel.id, tel.e.gizli);
    expect((await telWs.bekle('suresi_doldu')).idler).toEqual([z.id]);
    const m = await elSikis(o.port, 'mac', 'mac', o.mac.e.gizli);
    m.gonder({ t: 'bekleyenler', en: 10 });
    expect((await m.bekle('bekleyen.bitti')).kalan).toBe(0);
    expect(m.mesajlar.some((x) => x.t === 'zarf')).toBe(false);
    telWs.kapat();
    m.kapat();
  });

  it('yön başına kuyruk sınırı kuyruk_dolu döner', async () => {
    const { o, mac, tel } = await hazirla({ kuyrukEnCok: 2 });
    mac.kapat();
    for (let i = 0; i < 2; i++) {
      const z = await telZarfi(o, tel);
      expect((await istek(o.port, { yol: '/v1/zarf', govde: z, imza: imzaOf(o, tel) })).durum).toBe(202);
    }
    const fazla = await istek(o.port, { yol: '/v1/zarf', govde: await telZarfi(o, tel), imza: imzaOf(o, tel) });
    expect(fazla.durum).toBe(503);
    expect((fazla.govde as { hata: { kod: string } }).hata.kod).toBe('kuyruk_dolu');
  });
});

describe('imza ve sınırlar', () => {
  it('yabancı imza, yön/gönderen tutarsızlığı, boyut ve zaman → doğru kodlar', async () => {
    const { o, mac, tel } = await hazirla({ zarfEnBuyuk: 2048 });
    const telWs = await elSikis(o.port, 'tel', tel.id, tel.e.gizli);
    const yabanci = await ucUret();
    const sahte = await zarfOlustur({
      yon: 'tm', gonderen: tel.id, alici: 'mac', sira: 99, zaman: o.saat.simdi, bitis: o.saat.simdi + 60_000,
      birlesim: null, canli: false, yuk: { tur: 'is.gonder', islemId: kimlikUret(), metin: 'x', kaynak: 'elle' },
      gonderenEd: yabanci.e.gizli, aliciX: o.mac.x.acik,
    });
    telWs.gonder({ t: 'zarf', zarf: sahte });
    expect(await telWs.bekle('hata')).toEqual({ t: 'hata', kod: 'imza_gecersiz', id: sahte.id });
    // Telefon Mac adına (mt) zarf gönderemez.
    const mt = await macZarfi(o, tel);
    telWs.gonder({ t: 'zarf', zarf: mt });
    expect(await telWs.bekle('hata')).toEqual({ t: 'hata', kod: 'yetkisiz', id: mt.id });
    // Mac, telefon adına (tm) zarf gönderemez.
    const tm = await telZarfi(o, tel);
    mac.gonder({ t: 'zarf', zarf: tm });
    expect((await mac.bekle('hata')).kod).toBe('yetkisiz');
    // Sınır üstü boyut.
    const buyuk = await telZarfi(o, tel, { yuk: { tur: 'is.gonder', islemId: kimlikUret(), metin: 'a'.repeat(4000), kaynak: 'elle' } });
    telWs.gonder({ t: 'zarf', zarf: buyuk });
    expect((await telWs.bekle('hata')).kod).toBe('cok_buyuk');
    const http = await istek(o.port, { yol: '/v1/zarf', govde: buyuk, imza: imzaOf(o, tel) });
    expect([413]).toContain(http.durum);
    // Gelecekten zarf.
    const ileri = await telZarfi(o, tel, { zaman: o.saat.simdi + 600_000 });
    telWs.gonder({ t: 'zarf', zarf: ileri });
    expect((await telWs.bekle('hata')).kod).toBe('zaman_disi');
    telWs.kapat();
    mac.kapat();
  });

  it('HTTP imza: ±120 sn penceresi, tekrar reddi, kayıtsız cihaz', async () => {
    const { o, mac, tel } = await hazirla();
    const eski = await istek(o.port, { yol: '/v1/durum', imza: { ...imzaOf(o, tel), zaman: o.saat.simdi - 121_000 } });
    expect(eski.durum).toBe(401);
    expect((eski.govde as { hata: { kod: string } }).hata.kod).toBe('zaman_disi');
    const sinir = await istek(o.port, { yol: '/v1/durum', imza: { ...imzaOf(o, tel), zaman: o.saat.simdi - 119_000 } });
    expect(sinir.durum).toBe(200);
    expect(sinir.govde).toMatchObject({ macCevrimici: true, bekleyenTm: 0, bekleyenMt: 0, pushDurumu: 'abone_yok' });
    // Aynı imza ikinci kez.
    const imza = imzaOf(o, tel);
    expect((await istek(o.port, { yol: '/v1/durum', imza })).durum).toBe(200);
    const tekrar = await istek(o.port, { yol: '/v1/durum', imza });
    expect(tekrar.durum).toBe(401);
    expect((tekrar.govde as { hata: { kod: string } }).hata.kod).toBe('tekrar');
    // Yabancı anahtar.
    const yabanci = await ucUret();
    const yanlis = await istek(o.port, { yol: '/v1/durum', imza: { cihazId: tel.id, edGizli: yabanci.e.gizli, zaman: o.saat.simdi + 1 } });
    expect((yanlis.govde as { hata: { kod: string } }).hata.kod).toBe('imza_gecersiz');
    const kayitsiz = await istek(o.port, { yol: '/v1/durum', imza: { cihazId: kimlikUret(), edGizli: yabanci.e.gizli, zaman: o.saat.simdi } });
    expect(kayitsiz.durum).toBe(404);
    const imzasiz = await istek(o.port, { yol: '/v1/durum' });
    expect(imzasiz.durum).toBe(401);
    mac.kapat();
  });
});

describe('kuyruk sayfası bayt sınırı', () => {
  it('sayfa 4 MB\'ı aşmaz (ilk zarf her zaman girer); imleç kalanları sonraki sayfaya bırakır', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'role-sayfa-'));
    const db = roleDbAc(dizin);
    try {
      const k = new KuyrukDeposu(db, 1000);
      const boyutlar = [1_500_000, 1_500_000, 1_500_000, 5_000_000, 10];
      boyutlar.forEach((boyut, i) => {
        const zarf = { id: `z${i}`, yon: 'tm', gonderen: 't', alici: 'mac', birlesim: null, bitis: 10_000 } as unknown as Zarf;
        k.ekle(zarf, JSON.stringify({ id: zarf.id }), boyut);
      });
      const idler = (s: { zarflar: Zarf[] }) => s.zarflar.map((z) => z.id);
      const s1 = k.bekleyenler('mac', 200, 0);
      expect(SAYFA_BAYT_EN_COK).toBe(4 * 1024 * 1024);
      expect([idler(s1), s1.kalan]).toEqual([['z0', 'z1'], 3]);
      const s2 = k.bekleyenler('mac', 200, 0, s1.sonNo);
      expect([idler(s2), s2.kalan]).toEqual([['z2'], 2]);
      const s3 = k.bekleyenler('mac', 200, 0, s2.sonNo);
      expect([idler(s3), s3.kalan]).toEqual([['z3'], 1]);
      expect(idler(k.bekleyenler('mac', 200, 0, s3.sonNo))).toEqual(['z4']);
    } finally {
      db.kapat();
      await rm(dizin, { recursive: true, force: true });
    }
  });
});
