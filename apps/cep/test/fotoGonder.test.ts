import { b64d, EK_TEL_PARCA_BAYT, ROLE_YOLLARI, TelYukSemasi, zarfAc, ZarfSemasi, type Zarf } from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { isKartiMaskele } from '../src/cekirdek/durum.js';
import { fotoPlani } from '../src/cekirdek/fotoGonder.js';
import { GidenKutusu } from '../src/cekirdek/gidenKutusu.js';
import { kaliciDilimYaz, kaliciDurumYukle, SifreliOnbellek } from '../src/cekirdek/onbellek.js';
import { ElleSaat, eslenmisDepo, hataYanit, jsonYanit, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

describe('fotoğraf planı', () => {
  it('400.000 baytı üç parçaya ayırır; fotoğraflar boyunca tek zincir kurar (aynı anda tek parça yolda)', () => {
    const baytlar = Uint8Array.from({ length: 400_000 }, (_, i) => i % 251);
    const diger = new Uint8Array([7, 8, 9]);
    const plan = fotoPlani([{ baytlar }, { baytlar: diger }]);
    const [ilk, orta, son, ikinci] = plan.parcalar;
    expect(plan.parcalar).toHaveLength(4);
    expect(plan.ekler).toEqual([ilk?.yuk.ekId, ikinci?.yuk.ekId]);
    expect(new Set(plan.ekler).size).toBe(2);
    expect(plan.sonParcalar).toEqual([son?.yuk.islemId, ikinci?.yuk.islemId]);
    expect(plan.parcalar.map((p) => p.onkosul)).toEqual([[], [ilk?.yuk.islemId], [orta?.yuk.islemId], [son?.yuk.islemId]]);
    expect(plan.parcalar.map(({ yuk }) => [yuk.sira, yuk.toplam])).toEqual([[0, 3], [1, 3], [2, 3], [0, 1]]);
    expect(new Set(plan.parcalar.map(({ yuk }) => yuk.islemId)).size).toBe(4);
    expect(plan.parcalar.map(({ yuk }) => TelYukSemasi.parse(yuk))).toEqual(plan.parcalar.map((p) => p.yuk));
    expect(plan.parcalar.map(({ yuk }) => b64d(yuk.veri).length)).toEqual([EK_TEL_PARCA_BAYT, EK_TEL_PARCA_BAYT, 6784, 3]);
    expect(b64d(son?.yuk.veri ?? '')).toEqual(baytlar.subarray(2 * EK_TEL_PARCA_BAYT));
  });

  it.each([1, 2])('sonda %i bayt kalırsa geçerli bir son parça oluşturur', (kalan) => {
    const baytlar = new Uint8Array(EK_TEL_PARCA_BAYT + kalan).fill(71);
    const { parcalar } = fotoPlani([{ baytlar }]);
    const parcaBaytlari = parcalar.map(({ yuk }) => {
      TelYukSemasi.parse(yuk);
      return b64d(yuk.veri);
    });
    expect(parcaBaytlari.map((b) => b.length)).toEqual([baytlar.length - 3, 3]);
    expect(parcaBaytlari[0]).toEqual(baytlar.subarray(0, baytlar.length - 3));
    expect(parcaBaytlari[1]).toEqual(baytlar.subarray(baytlar.length - 3));
  });

  it('yedi fotoğrafı, dokuz parça gerektiren ve boş görseli reddeder', () => {
    expect(() => fotoPlani(Array.from({ length: 7 }, () => ({ baytlar: new Uint8Array(3) })))).toThrow(RangeError);
    expect(() => fotoPlani([{ baytlar: new Uint8Array(8 * EK_TEL_PARCA_BAYT + 1) }])).toThrow(RangeError);
    expect(() => fotoPlani([{ baytlar: new Uint8Array() }])).toThrow(RangeError);
  });
});

async function istemciKur() {
  const mac = await macKur();
  const { depo, tel } = await eslenmisDepo(mac);
  const zaman = new ElleSaat();
  const zarflar: Zarf[] = [];
  const roleDurumu = { cevrimici: true };
  const role = new SahteRole().yol('POST', ROLE_YOLLARI.zarf, (i) => {
    if (!roleDurumu.cevrimici) return hataYanit('gecici', 503);
    const zarf = ZarfSemasi.parse(JSON.parse(i.govde));
    zarflar.push(zarf);
    return jsonYanit({ alindi: zarf.id });
  });
  const ortam = { depo, fetch: role.fetch, saat: zaman.saat, zaman, kok: ROLE, wsFabrikasi: (url: string) => new SahteWs(url) };
  const istemci = new CepIstemcisi(ortam);
  const anahtar = await depo.onbellekAnahtariAl();
  if (anahtar === null) throw new Error('Önbellek anahtarı eksik.');
  const onbellek = new SifreliOnbellek(depo, anahtar);
  const zarflariAc = async () => Promise.all(zarflar.map(async (zarf) => TelYukSemasi.parse((await zarfAc(zarf, {
    aliciXGizli: mac.x.gizli,
    aliciXAcik: mac.x.acik,
    gonderenEdAcik: tel.e.acik,
    simdi: zaman.simdi,
  })).yuk)));
  return { istemci, onbellek, zarflariAc, depo, ortam, roleDurumu };
}

describe('Cep fotoğraf gönderimi', () => {
  it('iş ve yanıt eklerini şifreli taşır; ilerleme ve yanıt adedi önbellekte kalır', async () => {
    const { istemci, onbellek, zarflariAc } = await istemciKur();
    const kartId = await istemci.isGonder({ metin: ' Fotoğrafa bak ', kaynak: 'elle', fotolar: [{ baytlar: new Uint8Array(200_000) }] });
    await istemci.giden.bosalt();
    const yanitId = await istemci.isYanitla(kartId, 'gorev', ' Ek fotoğraf ', [{ baytlar: new Uint8Array(3) }]);
    await istemci.giden.bosalt();

    const yukler = await zarflariAc();
    const [ilk, son, is, yanitParcasi, yanit] = yukler;
    expect(yukler.map((y) => y.tur)).toEqual(['is.ek', 'is.ek', 'is.gonder', 'is.ek', 'is.yanitla']);
    expect(is).toMatchObject({ islemId: kartId, metin: 'Fotoğrafa bak', ekler: [ilk?.tur === 'is.ek' ? ilk.ekId : null] });
    expect(yanit).toMatchObject({ islemId: yanitId, metin: 'Ek fotoğraf', ekler: [yanitParcasi?.tur === 'is.ek' ? yanitParcasi.ekId : null] });
    const kayitlar = await istemci.giden.liste();
    expect(kayitlar.filter((k) => k.tur === 'is.ek').map((k) => k.sahip)).toEqual([kartId, kartId, yanitId]);
    expect(kayitlar.find((k) => k.islemId === kartId)?.onkosul).toEqual([son?.islemId]);
    expect(kayitlar.find((k) => k.islemId === yanitId)?.onkosul).toEqual([yanitParcasi?.islemId]);
    expect(Object.keys(istemci.anlik().islemler)).toEqual([yanitId]);

    const kart = istemci.anlik().isler[0];
    expect(kart?.foto).toEqual({ adet: 2, parca: 1, giden: 1, sahip: yanitId });
    expect(kart?.yanitlar?.[0]?.foto).toBe(1);
    if (kart === undefined) throw new Error('İş kartı eksik.');
    const maskeli = isKartiMaskele(kart);
    expect(maskeli.foto).toEqual(kart.foto);
    expect(maskeli.yanitlar?.[0]).toMatchObject({ foto: 1, metin: '' });
    await kaliciDilimYaz(onbellek, istemci.anlik(), 'isler');
    const tekrar = (await kaliciDurumYukle(onbellek)).isler?.[0];
    expect(tekrar?.foto).toEqual(kart.foto);
    expect(tekrar?.yanitlar).toEqual(kart.yanitlar);
  });

  it('fotoğrafsız iş ve yanıt aynı yükleri üretir', async () => {
    const { istemci, zarflariAc } = await istemciKur();
    const kartId = await istemci.isGonder({ metin: ' Test ', kaynak: 'elle', projeId: 'ofis' });
    const yanitId = await istemci.isYanitla(kartId, 'gorev', ' Devam ', []);
    expect(await zarflariAc()).toStrictEqual([
      { tur: 'is.gonder', islemId: kartId, metin: 'Test', kaynak: 'elle', projeId: 'ofis' },
      { tur: 'is.yanitla', islemId: yanitId, gorevId: 'gorev', metin: 'Devam' },
    ]);
  });

  it('iş yükü geçersizse kaydedilmiş parçaları geri alır', async () => {
    const { istemci, zarflariAc } = await istemciKur();
    await expect(istemci.isGonder({ metin: '', kaynak: 'elle', fotolar: [{ baytlar: new Uint8Array(3) }] })).rejects.toThrow();
    expect(await istemci.giden.liste()).toEqual([]);
    expect(await zarflariAc()).toEqual([]);
    expect(istemci.anlik().isler[0]).toMatchObject({ durum: 'ret', foto: { giden: 0, hata: true } });
  });

  it('kayıt modunda fotoğraflı iş ve yanıtı kuyruğa yazmaz', async () => {
    const { istemci } = await istemciKur();
    istemci.durum.guncelle((a) => ({ ...a, kayit: { ...a.kayit, acik: true } }));
    const fotolar = [{ baytlar: new Uint8Array(3) }];
    await expect(istemci.isGonder({ metin: 'İş', kaynak: 'elle', fotolar })).rejects.toThrow('Kayıt modunda');
    await expect(istemci.isYanitla('kart', 'gorev', 'Yanıt', fotolar)).rejects.toThrow('Kayıt modunda');
    expect(await istemci.giden.liste()).toEqual([]);
  });

  it('arka planda onaylanan parçaları yeniden açılışta karta yansıtır', async () => {
    const { istemci, onbellek, depo, ortam, roleDurumu } = await istemciKur();
    roleDurumu.cevrimici = false;
    await istemci.isGonder({ metin: 'İş', kaynak: 'elle', fotolar: [{ baytlar: new Uint8Array(200_000) }] });
    await istemci.giden.bosalt();
    await kaliciDilimYaz(onbellek, istemci.anlik(), 'isler');
    expect(istemci.anlik().isler[0]?.foto?.giden).toBe(0);
    const arkaPlan = new GidenKutusu({
      depo, saat: ortam.saat, isTtlSaat: () => 72,
      tasiyici: { wsGonder: () => false, httpGonder: async () => undefined },
    });
    expect(await arkaPlan.bosalt(true)).toBe(3);
    const yeniden = new CepIstemcisi(ortam);
    try {
      await yeniden.baslat();
      expect(yeniden.anlik().isler[0]?.foto).toMatchObject({ adet: 1, parca: 2, giden: 2 });
    } finally {
      yeniden.durdur();
    }
  });
});
