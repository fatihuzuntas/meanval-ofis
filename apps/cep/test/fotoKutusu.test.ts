// Fotoğraflı iş giden kutusu: rölede gövde atılır, WS'te bekleyen zorla yeniden gönderilmez, Mac reddi ve iptal
// zinciri düşürür, toplu yazım atomik ve bekleyen fotoğraf baytı sınırlı.
import { kimlikUret, type TelYuk, type Zarf } from '@ofis/mobil-protokol';
import { describe, expect, it, vi } from 'vitest';
import type { GidenKayit } from '../src/cekirdek/depo.js';
import { isYanitiEkle, BOS_ANLIK, fotoIlerlet, type CepAnlik } from '../src/cekirdek/durum.js';
import { fotoPlani } from '../src/cekirdek/fotoGonder.js';
import {
  EK_BEKLEYEN_EN_COK, GidenDoluHatasi, GidenKutusu, kayitHataKodu, WS_ALINDI_BEKLEME_MS, WS_ALINDI_BUYUK_MS, wsAlindiBeklemeMs,
} from '../src/cekirdek/gidenKutusu.js';
import { eslenmisDepo, macKur } from './sahte.js';

async function kur() {
  const mac = await macKur();
  const { depo } = await eslenmisDepo(mac);
  const saat = { simdi: 1_800_000_000_000 };
  const ws = { acik: true, gonderilen: [] as Zarf[] };
  const http: Zarf[] = [];
  const olaylar: GidenKayit[] = [];
  const giden = new GidenKutusu({
    depo, saat: () => saat.simdi, isTtlSaat: () => 48, rastgele: () => 0.5, olay: (k) => { olaylar.push(k); },
    tasiyici: {
      wsGonder: (z) => { if (!ws.acik) return false; ws.gonderilen.push(z); return true; },
      httpGonder: async (z) => { http.push(z); },
    },
  });
  return { giden, depo, saat, ws, http, olaylar };
}

/** İki fotoğraf (2 + 1 parça) ve iş: tek zincir, iş son parçalara bağlı. */
async function fotografliIs(k: Awaited<ReturnType<typeof kur>>, boyut = 200_000) {
  const is: TelYuk = { tur: 'is.gonder', islemId: kimlikUret(), metin: 'Fotoğrafa bak', kaynak: 'elle' };
  const plan = fotoPlani([{ baytlar: new Uint8Array(boyut).fill(7) }, { baytlar: new Uint8Array(3).fill(9) }]);
  await k.giden.topluEkle([
    ...plan.parcalar.map((p) => ({ yuk: p.yuk, ek: { onkosul: p.onkosul, sahip: is.islemId } })),
    { yuk: { ...is, ekler: plan.ekler }, ek: { onkosul: plan.sonParcalar } },
  ]);
  return { is, parcalar: plan.parcalar.map((p) => p.yuk.islemId) };
}

const durumlar = async (k: Awaited<ReturnType<typeof kur>>, idler: string[]) =>
  Promise.all(idler.map(async (id) => (await k.depo.gidenAl(id))?.durum));

describe('fotoğraflı giden kutusu', () => {
  it('tek zincir: aynı anda tek parça yolda; rölede parçanın şifreli gövdesi atılır', async () => {
    const k = await kur();
    const { is, parcalar } = await fotografliIs(k);
    await k.giden.bosalt();
    expect(k.ws.gonderilen).toHaveLength(1);
    const ilk = await k.depo.gidenAl(parcalar[0]!);
    await k.giden.alindi(ilk!.zarfId);
    expect((await k.depo.gidenAl(parcalar[0]!))?.zarf.sifreli).toBe('');
    expect(k.ws.gonderilen).toHaveLength(2);
    for (const id of parcalar.slice(1)) await k.giden.alindi((await k.depo.gidenAl(id))!.zarfId);
    expect(k.ws.gonderilen.at(-1)?.id).toBe((await k.depo.gidenAl(is.islemId))?.zarfId);
    expect((await k.depo.gidenAl(is.islemId))?.zarf.sifreli).not.toBe('');
  });

  it('büyük zarfta WS alındı beklemesi uzun; zorla boşaltma WS\'te bekleyeni HTTP\'den yeniden göndermez', async () => {
    const k = await kur();
    const { parcalar } = await fotografliIs(k);
    await k.giden.bosalt();
    const ilk = await k.depo.gidenAl(parcalar[0]!);
    expect(wsAlindiBeklemeMs(ilk!.zarf)).toBe(WS_ALINDI_BUYUK_MS);
    expect(wsAlindiBeklemeMs({ ...ilk!.zarf, sifreli: 'A' })).toBe(WS_ALINDI_BEKLEME_MS);
    expect(ilk?.sonrakiDeneme).toBe(k.saat.simdi + WS_ALINDI_BUYUK_MS);
    k.ws.acik = false;
    await k.giden.bosalt(true);
    expect(k.http).toEqual([]);
    k.saat.simdi += WS_ALINDI_BUYUK_MS + 1;
    await k.giden.bosalt(true);
    expect(k.http.map((z) => z.id)).toEqual([ilk!.zarfId, ...await Promise.all(parcalar.slice(1).map(async (id) => (await k.depo.gidenAl(id))!.zarfId)),
      expect.any(String)]);
  });

  it('Mac parçayı reddederse kayıt reddedilir, aynı işin bekleyen parçaları ve iş düşer', async () => {
    const k = await kur();
    const { is, parcalar } = await fotografliIs(k);
    await k.giden.bosalt();
    await k.giden.sonucIsle(parcalar[0]!, { durum: 'ret', kod: 'gecersiz_yuk' });
    expect(await durumlar(k, parcalar)).toEqual(['reddedildi', 'reddedildi', 'reddedildi']);
    expect((await k.depo.gidenAl(parcalar[0]!))?.hataKodu).toBe('gecersiz_yuk');
    await k.giden.bosalt();
    expect(await k.depo.gidenAl(is.islemId)).toMatchObject({ durum: 'reddedildi', hataKodu: 'ek_gonderilemedi' });
    expect(k.ws.gonderilen).toHaveLength(1);
  });

  it('iptal röleye gitmemiş işi ve parçalarını telefonda düşürür', async () => {
    const k = await kur();
    const { is, parcalar } = await fotografliIs(k);
    await k.giden.bosalt();
    await k.giden.iptalEt(is.islemId);
    expect(await durumlar(k, [...parcalar, is.islemId])).toEqual(['reddedildi', 'reddedildi', 'reddedildi', 'reddedildi']);
    expect(k.ws.gonderilen).toHaveLength(1);
    expect((await k.depo.gidenAl(is.islemId))?.hataKodu).toBe('iptal');
  });

  it('toplu yazım tek işlemdir; bekleyen fotoğraf baytı sınırı aşılırsa hiçbir kayıt yazılmaz', async () => {
    const k = await kur();
    const toplu = vi.spyOn(k.depo, 'gidenTopluYaz');
    const tek = vi.spyOn(k.depo, 'gidenYaz');
    await fotografliIs(k);
    expect(toplu).toHaveBeenCalledTimes(1);
    expect(tek).not.toHaveBeenCalled();
    const sayi = (await k.giden.liste()).length;
    const liste = k.depo.gidenListe.bind(k.depo);
    vi.spyOn(k.depo, 'gidenListe').mockImplementation(async () => (await liste()).map((x) =>
      x.tur === 'is.ek' ? { ...x, zarf: { ...x.zarf, sifreli: 'A'.repeat(EK_BEKLEYEN_EN_COK / 2) } } : x));
    const hata = await fotografliIs(k).catch((h: unknown) => h);
    expect(hata).toBeInstanceOf(GidenDoluHatasi);
    expect(kayitHataKodu(hata)).toBe('telefon_kuyrugu_dolu');
    expect(kayitHataKodu(new DOMException('dolu', 'QuotaExceededError'))).toBe('telefon_depo_dolu');
    expect(kayitHataKodu(new Error('x'))).toBe('cihaz_yok');
    expect((await liste()).length).toBe(sayi);
  });
});

describe('kart fotoğraf ilerlemesi', () => {
  const kart = (a: CepAnlik): CepAnlik => ({
    ...a, isler: [{ islemId: 'is', metin: 'm', durum: 'bitti', olaylar: [], olusturuldu: 1, guncellendi: 1, foto: { adet: 2, parca: 2, giden: 0, sahip: 'is' } }],
  });

  it('başarısız grubun hatası yeni yanıtın fotoğraflarına taşınmaz; adet toplam kalır', () => {
    let a = fotoIlerlet(kart(BOS_ANLIK), 'is', 'reddedildi');
    expect(a.isler[0]?.foto?.hata).toBe(true);
    a = isYanitiEkle(a, 'is', 'y1', 'yanıt', 2, { adet: 1, parca: 1, giden: 0, sahip: 'y1' });
    expect(a.isler[0]?.foto).toEqual({ adet: 3, parca: 1, giden: 0, sahip: 'y1' });
    expect(fotoIlerlet(a, 'is', 'rolede')).toBe(a);
    expect(fotoIlerlet(a, 'y1', 'rolede').isler[0]?.foto).toMatchObject({ giden: 1 });
  });
});
