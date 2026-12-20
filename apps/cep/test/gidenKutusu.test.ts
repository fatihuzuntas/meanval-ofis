import { kimlikUret, zarfAc, type TelYuk, type Zarf } from '@ofis/mobil-protokol';
import { describe, expect, it, vi } from 'vitest';
import type { GidenKayit } from '../src/cekirdek/depo.js';
import { EslenmediHatasi, GidenKutusu, httpZamanAsimiMs, WS_ALINDI_BEKLEME_MS } from '../src/cekirdek/gidenKutusu.js';
import { RoleHatasi } from '../src/cekirdek/roleIstemci.js';
import { BellekDepo } from '../src/cekirdek/depo.js';
import { eslenmisDepo, macKur, type MacAnahtarlari } from './sahte.js';

type Kurulum = {
  mac: MacAnahtarlari;
  giden: GidenKutusu;
  depo: Awaited<ReturnType<typeof eslenmisDepo>>['depo'];
  saat: { simdi: number };
  ws: { acik: boolean; gonderilen: Zarf[] };
  http: { gonderilen: Zarf[]; hata: RoleHatasi | null };
  olaylar: GidenKayit[];
  telE: string;
};

async function kur(): Promise<Kurulum> {
  const mac = await macKur();
  const { depo, tel } = await eslenmisDepo(mac);
  const saat = { simdi: 1_800_000_000_000 };
  const ws = { acik: false, gonderilen: [] as Zarf[] };
  const http = { gonderilen: [] as Zarf[], hata: null as RoleHatasi | null };
  const olaylar: GidenKayit[] = [];
  const giden = new GidenKutusu({
    depo,
    saat: () => saat.simdi,
    isTtlSaat: () => 48,
    rastgele: () => 0.5,
    olay: (k) => { olaylar.push(k); },
    tasiyici: {
      wsGonder: (z) => {
        if (!ws.acik) return false;
        ws.gonderilen.push(z);
        return true;
      },
      httpGonder: async (z) => {
        if (http.hata !== null) throw http.hata;
        http.gonderilen.push(z);
      },
    },
  });
  return { mac, giden, depo, saat, ws, http, olaylar, telE: tel.e.acik };
}

function isYuku(islemId = kimlikUret()): TelYuk {
  return { tur: 'is.gonder', islemId, metin: 'README güncelle', kaynak: 'elle', projeId: 'ofis' };
}

function ekYuku(ekId = kimlikUret(), sira = 0, toplam = 1): TelYuk {
  return { tur: 'is.ek', islemId: kimlikUret(), ekId, sira, toplam, veri: 'AQID' };
}

describe('giden kutusu', () => {
  it('WS kapalıyken HTTP yedek; röle alınca rolede; Mac zarfı açabilir', async () => {
    const k = await kur();
    const yuk = isYuku();
    const kayit = await k.giden.ekle(yuk);
    expect(kayit.durum).toBe('rolede');
    expect(k.http.gonderilen).toHaveLength(1);
    expect(k.olaylar.map((o) => o.durum)).toEqual(['telefonda', 'rolede']);
    const zarf = k.http.gonderilen[0];
    expect(zarf?.yon).toBe('tm');
    // Başlık sınıf taşımaz; bitiş tüm tel yükleri için yapılandırılmış is TTL'i.
    expect(zarf === undefined ? [] : Object.keys(zarf)).not.toContain('sinif');
    expect((zarf?.bitis ?? 0) - (zarf?.zaman ?? 0)).toBe(48 * 3_600_000);
    const acik = await zarfAc(zarf, {
      aliciXGizli: k.mac.x.gizli,
      aliciXAcik: k.mac.x.acik,
      gonderenEdAcik: k.telE,
      simdi: k.saat.simdi,
    });
    expect(acik.yuk).toEqual(yuk);
  });

  it('WS açıkken WS ile gider; alindi gelince rolede, islem.sonuc ile kapandi', async () => {
    const k = await kur();
    k.ws.acik = true;
    const yuk = isYuku();
    const kayit = await k.giden.ekle(yuk);
    expect(kayit.durum).toBe('telefonda');
    expect(k.http.gonderilen).toHaveLength(0);
    expect(k.ws.gonderilen).toHaveLength(1);
    await k.giden.alindi(kayit.zarfId);
    expect((await k.depo.gidenAl(yuk.islemId))?.durum).toBe('rolede');
    await k.giden.sonucIsle(yuk.islemId, { durum: 'tamam', gorevId: 'g1' });
    const son = await k.depo.gidenAl(yuk.islemId);
    expect(son?.durum).toBe('kapandi');
    expect(son?.sonuc).toEqual({ durum: 'tamam', gorevId: 'g1' });
  });

  it('ağ hatasında geri çekilmeyle yeniden dener', async () => {
    const k = await kur();
    k.http.hata = new RoleHatasi('ag_hatasi', 0);
    const yuk = isYuku();
    const ilk = await k.giden.ekle(yuk);
    expect(ilk.durum).toBe('telefonda');
    expect(ilk.sonrakiDeneme).toBeGreaterThan(k.saat.simdi);
    k.http.hata = null;
    expect(await k.giden.bosalt()).toBe(0);
    expect(k.http.gonderilen).toHaveLength(0);
    k.saat.simdi = ilk.sonrakiDeneme;
    expect(await k.giden.bosalt()).toBe(1);
    expect((await k.depo.gidenAl(yuk.islemId))?.durum).toBe('rolede');
    expect(k.http.gonderilen[0]?.id).toBe(ilk.zarfId);
  });

  it('WS ile gidip alindi gelmezse bekleme sonunda yeniden gönderir', async () => {
    const k = await kur();
    k.ws.acik = true;
    const kayit = await k.giden.ekle(isYuku());
    k.saat.simdi += WS_ALINDI_BEKLEME_MS;
    await k.giden.bosalt();
    expect(k.ws.gonderilen.map((z) => z.id)).toEqual([kayit.zarfId, kayit.zarfId]);
  });

  it('kalıcı röle hatası reddedildi olur', async () => {
    const k = await kur();
    k.http.hata = new RoleHatasi('cihaz_iptal', 403);
    const kayit = await k.giden.ekle(isYuku());
    expect(kayit.durum).toBe('reddedildi');
    expect(kayit.hataKodu).toBe('cihaz_iptal');
  });

  it('sıra her yeni yükte tekil artar; aynı islemId aynı zarfı kullanır', async () => {
    const k = await kur();
    k.ws.acik = true;
    const yuk = isYuku();
    const a = await k.giden.ekle(yuk);
    const b = await k.giden.ekle(yuk);
    const c = await k.giden.ekle(isYuku());
    expect(b.zarfId).toBe(a.zarfId);
    expect(k.ws.gonderilen[1]).toEqual(k.ws.gonderilen[0]);
    expect(k.ws.gonderilen.map((z) => z.sira)).toEqual([1, 1, 2]);
    expect(c.zarf.sira).toBe(2);
    expect(k.depo.sira).toBe(2);
  });

  it('eşzamanlı eklemelerde sıra çakışmaz', async () => {
    const k = await kur();
    const kayitlar = await Promise.all([1, 2, 3, 4].map(() => k.giden.ekle(isYuku())));
    expect(new Set(kayitlar.map((x) => x.zarf.sira)).size).toBe(4);
  });

  it('röle suresi_doldu bildirince kayıt süresi doldu olur', async () => {
    const k = await kur();
    const kayit = await k.giden.ekle(isYuku());
    await k.giden.suresiDoldu([kayit.zarfId]);
    expect((await k.depo.gidenAl(kayit.islemId))?.durum).toBe('suresi_doldu');
  });

  it('süresi geçmiş telefonda kaydı gönderilmez', async () => {
    const k = await kur();
    k.http.hata = new RoleHatasi('ag_hatasi', 0);
    const kayit = await k.giden.ekle({ tur: 'onay.karar', islemId: kimlikUret(), jeton: 'a'.repeat(20), karar: 'onayla' });
    k.http.hata = null;
    k.saat.simdi = kayit.zarf.bitis;
    await k.giden.bosalt(true);
    expect((await k.depo.gidenAl(kayit.islemId))?.durum).toBe('suresi_doldu');
    expect(k.http.gonderilen).toHaveLength(0);
  });

  it('eşleme yoksa reddeder', async () => {
    const giden = new GidenKutusu({
      depo: new BellekDepo(),
      saat: () => 1,
      isTtlSaat: () => 72,
      tasiyici: { wsGonder: () => false, httpGonder: async () => undefined },
    });
    await expect(giden.ekle(isYuku())).rejects.toBeInstanceOf(EslenmediHatasi);
  });
});

describe('fotoğraf önkoşulları', () => {
  it('WS onayı gelene dek bağımlıyı değiştirmez; onaydan sonra hemen gönderir', async () => {
    const k = await kur();
    k.ws.acik = true;
    const yuk = isYuku();
    const parca = await k.giden.ekle(ekYuku(), { sahip: yuk.islemId });
    const is = await k.giden.ekle(yuk, { onkosul: [parca.islemId] });
    await k.giden.bosalt();
    expect(k.ws.gonderilen.map((z) => z.id)).toEqual([parca.zarfId]);
    expect(await k.depo.gidenAl(is.islemId)).toEqual(is);
    expect(parca.sahip).toBe(yuk.islemId);
    expect(is.onkosul).toEqual([parca.islemId]);

    await k.giden.alindi(parca.zarfId);
    await k.giden.alindi(parca.zarfId);
    expect(k.ws.gonderilen.map((z) => z.id)).toEqual([parca.zarfId, is.zarfId]);
  });

  it('HTTP boşaltması depo sırasından bağımsız olarak parçaları ve işi tek geçişte gönderir', async () => {
    const k = await kur();
    const ekId = kimlikUret();
    const ilk = ekYuku(ekId, 0, 2);
    const son = ekYuku(ekId, 1, 2);
    const is = isYuku();
    await k.giden.topluEkle([
      { yuk: ilk, ek: { sahip: is.islemId } },
      { yuk: son, ek: { sahip: is.islemId, onkosul: [ilk.islemId] } },
      { yuk: is, ek: { onkosul: [son.islemId] } },
    ]);
    expect(k.http.gonderilen).toEqual([]);
    const liste = k.depo.gidenListe.bind(k.depo);
    vi.spyOn(k.depo, 'gidenListe').mockImplementation(async () => (await liste()).reverse());

    expect(await k.giden.bosalt()).toBe(3);
    expect(k.http.gonderilen.map((z) => z.sira)).toEqual([1, 2, 3]);
    expect((await liste()).map((x) => x.durum)).toEqual(['rolede', 'rolede', 'rolede']);
  });

  it('iş, son parçalardan biri henüz onaylanmadıysa bekler', async () => {
    const k = await kur();
    k.ws.acik = true;
    const ilk = await k.giden.ekle(ekYuku());
    const son = await k.giden.ekle(ekYuku());
    const is = await k.giden.ekle(isYuku(), { onkosul: [ilk.islemId, son.islemId] });
    await k.giden.alindi(son.zarfId);
    expect(k.ws.gonderilen).toHaveLength(2);
    await k.giden.alindi(ilk.zarfId);
    expect(k.ws.gonderilen.at(-1)?.id).toBe(is.zarfId);
  });

  it.each(['reddedildi', 'suresi_doldu'] as const)('önkoşul %s ise bağımlıyı ek hatasıyla kapatır', async (durum) => {
    const k = await kur();
    k.ws.acik = true;
    const parca = await k.giden.ekle(ekYuku());
    const is = await k.giden.ekle(isYuku(), { onkosul: [parca.islemId] });
    if (durum === 'reddedildi') await k.giden.hata(parca.zarfId, 'cok_buyuk');
    else await k.giden.suresiDoldu([parca.zarfId]);

    await k.giden.bosalt(true);
    expect(await k.depo.gidenAl(is.islemId)).toMatchObject({ durum: 'reddedildi', hataKodu: 'ek_gonderilemedi' });
    expect(k.ws.gonderilen.map((z) => z.id)).toEqual([parca.zarfId]);
  });

  it('Mac sonucu parçayı kapatır, olayı yayımlar ve kaydı siler', async () => {
    const k = await kur();
    const parca = await k.giden.ekle(ekYuku());
    await k.giden.sonucIsle(parca.islemId, { durum: 'tamam' });
    expect(k.olaylar.at(-1)).toMatchObject({ islemId: parca.islemId, durum: 'kapandi', sonuc: { durum: 'tamam' } });
    expect(await k.depo.gidenAl(parca.islemId)).toBeNull();
    const is = await k.giden.ekle(isYuku(), { onkosul: [parca.islemId] });
    expect(is.durum).toBe('rolede');
  });

  it('Mac sonucu WS onayından önce gelirse bağımlı kayıt ilerler', async () => {
    const k = await kur();
    k.ws.acik = true;
    const parca = await k.giden.ekle(ekYuku());
    const is = await k.giden.ekle(isYuku(), { onkosul: [parca.islemId] });
    await k.giden.sonucIsle(parca.islemId, { durum: 'tamam' });
    expect(k.ws.gonderilen.map((z) => z.id)).toEqual([parca.zarfId, is.zarfId]);
    expect(k.olaylar.filter((o) => o.islemId === parca.islemId).map((o) => o.durum)).toEqual(['telefonda', 'rolede', 'kapandi']);
  });

  it('yalnız eşik üstündeki şifreli zarflar 30 saniye bekler', async () => {
    const k = await kur();
    const { zarf } = await k.giden.ekle(isYuku());
    expect(httpZamanAsimiMs({ ...zarf, sifreli: 'A'.repeat(65_536) })).toBe(5_000);
    expect(httpZamanAsimiMs({ ...zarf, sifreli: 'A'.repeat(65_537) })).toBe(30_000);
  });
});
