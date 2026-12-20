import { kimlikUret, ucAnahtariUret, type MacYuk } from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { DurumDeposu, hassasGorunurMu, isKartiEkle, modRevUyarisiVarMi } from '../src/cekirdek/durum.js';
import { GidenKutusu } from '../src/cekirdek/gidenKutusu.js';
import { GelenIsleyici } from '../src/cekirdek/isleyici.js';
import { SifreliOnbellek } from '../src/cekirdek/onbellek.js';
import { bugunPaketi, eslenmisDepo, macKur, macZarfi } from './sahte.js';

const SIMDI = 1_800_000_000_000;

async function kur() {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  const yazimlar: string[] = [];
  const asilYaz = e.depo.onbellekYaz.bind(e.depo);
  e.depo.onbellekYaz = async (ad, kayit) => {
    await new Promise((coz) => setTimeout(coz, 5));
    yazimlar.push(ad);
    await asilYaz(ad, kayit);
  };
  const anahtar = await e.depo.onbellekAnahtariAl();
  if (anahtar === null) throw new Error('anahtar yok');
  const onbellek = new SifreliOnbellek(e.depo, anahtar);
  const durum = new DurumDeposu();
  const giden = new GidenKutusu({
    depo: e.depo,
    saat: () => SIMDI,
    isTtlSaat: () => 72,
    tasiyici: { wsGonder: () => false, httpGonder: async () => undefined },
  });
  const isleyici = new GelenIsleyici({ depo: e.depo, durum, onbellek, giden, saat: () => SIMDI });
  const alici = { cihazId: e.cihazId, telX: e.tel.x.acik };
  return { mac, ...e, durum, giden, isleyici, onbellek, alici, yazimlar };
}

describe('gelen işleyici', () => {
  it('geçerli Mac zarfını uygular; teslim kalıcı yazımdan sonra döner', async () => {
    const k = await kur();
    const zarf = await macZarfi(k.mac, k.alici, bugunPaketi(0), { sira: 1, zaman: SIMDI });
    const s = await k.isleyici.isle(zarf);
    expect(s).toEqual({ sonuc: 'uygulandi', teslimId: zarf.id, tur: 'bugun.paket' });
    expect(k.yazimlar).toContain('bugun');
    expect(k.durum.anlik().bugun?.rev).toBe(1);
    expect(k.depo.tekrar.gorulduMu(zarf.id)).toBe(true);
  });

  it('yanlış imzalı zarfı atar', async () => {
    const k = await kur();
    const sahte = await ucAnahtariUret('Ed25519');
    const zarf = await macZarfi(k.mac, k.alici, bugunPaketi(0), { sira: 1, zaman: SIMDI, gonderenEd: sahte });
    const s = await k.isleyici.isle(zarf);
    expect(s).toMatchObject({ sonuc: 'atildi', neden: 'imza_gecersiz' });
    expect(k.durum.anlik().bugun).toBeNull();
    expect(k.yazimlar).toEqual([]);
  });

  it('yabancı alıcılı zarfı atar', async () => {
    const k = await kur();
    const zarf = await macZarfi(k.mac, { ...k.alici, cihazId: kimlikUret() }, bugunPaketi(0), { sira: 1, zaman: SIMDI });
    expect(await k.isleyici.isle(zarf)).toMatchObject({ sonuc: 'atildi', neden: 'yabanci_alici' });
    expect(k.durum.anlik().bugun).toBeNull();
  });

  it('eski modRev yükünü atar (yine teslim edilir)', async () => {
    const k = await kur();
    const z1 = await macZarfi(k.mac, k.alici, { tur: 'kayit.modu', modRev: 5, acik: false }, { sira: 1, zaman: SIMDI });
    const z2 = await macZarfi(k.mac, k.alici, bugunPaketi(4), { sira: 2, zaman: SIMDI });
    await k.isleyici.isle(z1);
    const s = await k.isleyici.isle(z2);
    expect(s).toEqual({ sonuc: 'atildi', neden: 'eski_modrev', teslimId: z2.id });
    expect(k.durum.anlik().bugun).toBeNull();
    expect(k.durum.anlik().modRev).toBe(5);
  });

  describe('eski kayit.modu uyarısı', () => {
    const kayitYuk = (modRev: number, acik = false): MacYuk => ({ tur: 'kayit.modu', modRev, acik });
    async function yuksek() {
      const k = await kur();
      await k.isleyici.isle(await macZarfi(k.mac, k.alici, bugunPaketi(5), { sira: 1, zaman: SIMDI }));
      k.yazimlar.length = 0;
      return k;
    }

    it('tek gecikmiş zarf uyarı vermez; içerik, modRev ve yazımlar değişmez', async () => {
      const k = await yuksek();
      const once = k.durum.anlik();
      const s = await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(2, true), { sira: 2, zaman: SIMDI }));
      expect(s).toMatchObject({ sonuc: 'atildi', neden: 'eski_modrev' });
      const sonra = k.durum.anlik();
      expect(sonra.eskiKayitSayisi).toBe(1);
      expect(modRevUyarisiVarMi(sonra)).toBe(false);
      expect({ ...sonra, eskiKayitSayisi: 0 }).toEqual(once);
      expect(sonra.bugun).not.toBeNull();
      expect(k.yazimlar).toEqual([]);
    });

    it('aynı zarfın tekrarı sayılmaz', async () => {
      const k = await yuksek();
      const z = await macZarfi(k.mac, k.alici, kayitYuk(2), { sira: 2, zaman: SIMDI });
      await k.isleyici.isle(z);
      expect(await k.isleyici.isle(z)).toEqual({ sonuc: 'ayni', teslimId: z.id });
      expect(k.durum.anlik().eskiKayitSayisi).toBe(1);
      expect(modRevUyarisiVarMi(k.durum.anlik())).toBe(false);
    });

    it('Mac geri yüklenip sıra da gerileyince eski sıralı kayit.modu zarfları uyarı verir', async () => {
      const k = await yuksek();
      await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(5), { sira: 2, zaman: SIMDI }));
      await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(5), { sira: 3, zaman: SIMDI }));
      // Yedekten dönen Mac aynı sıraları yeni kimlikli, daha düşük modRev'li zarflarla kullanır.
      const s = await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(2), { sira: 2, zaman: SIMDI }));
      expect(s).toMatchObject({ sonuc: 'atildi', neden: 'tekrar' });
      expect(modRevUyarisiVarMi(k.durum.anlik())).toBe(false);
      await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(3), { sira: 3, zaman: SIMDI }));
      expect(modRevUyarisiVarMi(k.durum.anlik())).toBe(true);
      expect(k.durum.anlik().modRev).toBe(5);
    });

    it('aynı sıralı başka türde zarf kurtarma sayacını artırmaz', async () => {
      const k = await yuksek();
      await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(5), { sira: 2, zaman: SIMDI }));
      const s = await k.isleyici.isle(await macZarfi(k.mac, k.alici, bugunPaketi(5, { rev: 2 }), { sira: 2, zaman: SIMDI }));
      expect(s).toMatchObject({ sonuc: 'atildi', neden: 'tekrar' });
      expect(k.durum.anlik().eskiKayitSayisi).toBe(0);
    });

    it('yanlış imzalı eski zarf sayılmaz', async () => {
      const k = await yuksek();
      const sahte = await ucAnahtariUret('Ed25519');
      const z = await macZarfi(k.mac, k.alici, kayitYuk(2), { sira: 2, zaman: SIMDI, gonderenEd: sahte });
      expect(await k.isleyici.isle(z)).toMatchObject({ sonuc: 'atildi', neden: 'imza_gecersiz' });
      expect(k.durum.anlik().eskiKayitSayisi).toBe(0);
    });

    it('iki ayrı eski zarf uyarı verir; güncel kayit.modu temizler', async () => {
      const k = await yuksek();
      await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(2), { sira: 2, zaman: SIMDI }));
      await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(3), { sira: 3, zaman: SIMDI }));
      expect(modRevUyarisiVarMi(k.durum.anlik())).toBe(true);
      expect(k.durum.anlik().modRev).toBe(5);
      expect(k.yazimlar).toEqual([]);
      const s = await k.isleyici.isle(await macZarfi(k.mac, k.alici, kayitYuk(6), { sira: 4, zaman: SIMDI }));
      expect(s).toMatchObject({ sonuc: 'uygulandi' });
      expect(k.durum.anlik().eskiKayitSayisi).toBe(0);
      expect(modRevUyarisiVarMi(k.durum.anlik())).toBe(false);
      expect(k.durum.anlik().modRev).toBe(6);
    });
  });

  it('aynı zarf yeniden işlenmez; aynı sıralı başka zarf tekrar sayılır', async () => {
    const k = await kur();
    const z1 = await macZarfi(k.mac, k.alici, bugunPaketi(0), { sira: 7, zaman: SIMDI });
    await k.isleyici.isle(z1);
    k.yazimlar.length = 0;
    expect(await k.isleyici.isle(z1)).toEqual({ sonuc: 'ayni', teslimId: z1.id });
    expect(k.yazimlar).toEqual([]);
    const z2 = await macZarfi(k.mac, k.alici, bugunPaketi(0, { rev: 2 }), { sira: 7, zaman: SIMDI });
    expect(await k.isleyici.isle(z2)).toMatchObject({ sonuc: 'atildi', neden: 'tekrar', teslimId: z2.id });
    expect(k.durum.anlik().bugun?.rev).toBe(1);
  });

  it('geç ulaşan kayit.modu acik:false tazeliği Mac zarf zamanından başlatır', async () => {
    const k = await kur();
    const zaman = SIMDI - 50 * 60_000;
    const zarf = await macZarfi(k.mac, k.alici, { tur: 'kayit.modu', modRev: 1, acik: false }, { sira: 1, zaman });
    expect(await k.isleyici.isle(zarf)).toMatchObject({ sonuc: 'uygulandi' });
    expect(k.durum.anlik().kayit).toEqual({ acik: false, sonKapali: zaman });
    expect(hassasGorunurMu(k.durum.anlik(), SIMDI)).toBe(false);
  });

  it('kayıt modu açılınca şifreli soru geçmişini teslimden önce siler', async () => {
    const k = await kur();
    await k.onbellek.yaz('soru', [{ rol: 'kullanici', metin: 'Özel soru' }]);
    expect(await k.depo.onbellekAl('soru')).not.toBeNull();
    const zarf = await macZarfi(k.mac, k.alici, { tur: 'kayit.modu', modRev: 1, acik: true }, { sira: 1, zaman: SIMDI });
    expect(await k.isleyici.isle(zarf)).toMatchObject({ sonuc: 'uygulandi' });
    expect(await k.depo.onbellekAl('soru')).toBeNull();
  });

  it('süresi dolmuş zarfı atar', async () => {
    const k = await kur();
    const zarf = await macZarfi(k.mac, k.alici, bugunPaketi(0), { sira: 1, zaman: SIMDI - 7_200_000 });
    expect(await k.isleyici.isle(zarf)).toMatchObject({ sonuc: 'atildi', neden: 'zaman_disi' });
  });

  it('islem.sonuc giden kaydını kapatır ve iş kartını ilerletir; is.durum/olay/sonuc kartı günceller', async () => {
    const k = await kur();
    const islemId = kimlikUret();
    k.durum.guncelle((a) => isKartiEkle(a, { islemId, metin: 'iş', durum: 'rolede', olaylar: [], olusturuldu: SIMDI, guncellendi: SIMDI }));
    await k.giden.ekle({ tur: 'is.gonder', islemId, metin: 'iş', kaynak: 'elle' });
    const yukler: MacYuk[] = [
      { tur: 'islem.sonuc', modRev: 0, islemId, durum: 'tamam', gorevId: 'g1' },
      { tur: 'is.durum', modRev: 0, islemId, gorevId: 'g1', asama: 'calisiyor', baslik: 'README', guncellendi: SIMDI + 1 },
      { tur: 'is.olay', modRev: 0, gorevId: 'g1', olaylar: [{ ts: SIMDI + 2, tur: 'adim', ozet: 'dosya okundu' }] },
      { tur: 'is.sonuc', modRev: 0, islemId, gorevId: 'g1', durum: 'bitti', ozet: 'Tamamlandı', bitti: SIMDI + 3 },
    ];
    const asamalar: string[] = [];
    for (const [i, y] of yukler.entries()) {
      await k.isleyici.isle(await macZarfi(k.mac, k.alici, y, { sira: i + 1, zaman: SIMDI }));
      asamalar.push(k.durum.anlik().isler[0]?.durum ?? '');
    }
    expect(asamalar).toEqual(['mac_aldi', 'calisiyor', 'calisiyor', 'bitti']);
    const kart = k.durum.anlik().isler[0];
    expect(kart?.olaylar).toHaveLength(1);
    expect(kart?.ozet).toBe('Tamamlandı');
    expect((await k.depo.gidenAl(islemId))?.durum).toBe('kapandi');
    // Geç gelen eski is.durum son durumu geri almaz.
    const gec = { tur: 'is.durum', modRev: 0, islemId, gorevId: 'g1', asama: 'calisiyor', guncellendi: SIMDI + 1 } as const;
    await k.isleyici.isle(await macZarfi(k.mac, k.alici, gec, { sira: 9, zaman: SIMDI }));
    expect(k.durum.anlik().isler[0]?.durum).toBe('bitti');
  });
});
