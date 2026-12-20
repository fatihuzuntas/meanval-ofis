import { describe, expect, it } from 'vitest';
import {
  birlesimHamAnahtari, HataGovdesiSemasi, IstemciCercevesiSemasi, kimlikUret, MAC_CERCEVE_TURLERI, MacYukSemasi,
  onerilenIsAyir, PushDuzMetinSemasi, PushOgesiSemasi, RoleCercevesiSemasi, SoruIstegiSemasi, TelYukSemasi,
  TUR_SINIFI, wsKanitMesaji, ZarflarYanitiSemasi, RoleDurumYanitiSemasi, type MacYuk,
} from '../src/index.js';

const ID = kimlikUret();
const FIRE = '11111111-1111-4111-8111-111111111111';
const B64 = (n: number) => 'A'.repeat(Math.ceil((n * 4) / 3));
const P256 = `B${'A'.repeat(86)}`;

describe('tel → mac yükleri', () => {
  const gecerli = [
    { tur: 'is.gonder', islemId: ID, metin: 'x', kaynak: 'soru' },
    { tur: 'is.iptal', islemId: ID, hedefIslemId: kimlikUret() },
    { tur: 'onay.karar', islemId: ID, jeton: 'a'.repeat(16), karar: 'onayla' },
    { tur: 'oturum.ac', islemId: ID, pin: '1234' },
    { tur: 'oturum.kapat', islemId: ID },
    { tur: 'calistir.iste', islemId: ID, projeId: 'selvi', profilId: 'dev' },
    { tur: 'hatirlatma.eylem', islemId: ID, fireId: FIRE, tabanRevizyon: 1, adim: 0, eylem: 'ertele', eylemAni: 1 },
    { tur: 'not.tamamla', islemId: ID, notId: 'n1', revizyon: 2 },
    { tur: 'not.ertele', islemId: ID, notId: 'n1', revizyon: 1 },
    { tur: 'push.abone', islemId: ID, endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: P256, auth: B64(16) },
    { tur: 'push.abone', islemId: ID, endpoint: 'http://127.0.0.1:9000/push', p256dh: P256, auth: B64(16) },
    { tur: 'esitle.iste', islemId: ID, neler: ['bugun', 'gorev'] },
    { tur: 'push.deneme', islemId: ID },
    { tur: 'push.deneme', islemId: ID, istendi: 1_700_000_000_000 },
    { tur: 'yonetici.karar', islemId: ID, istekId: ID, karar: 'reddet' },
    { tur: 'yonetici.karar', islemId: ID, istekId: ID, karar: 'onayla', imza: B64(64) },
    { tur: 'yonetici.anahtar', islemId: ID, acik: B64(32) },
  ];
  it.each(gecerli)('kabul: $tur', (y) => {
    expect(TelYukSemasi.safeParse(y).success).toBe(true);
  });

  const gecersiz = [
    { tur: 'is.gonder', islemId: ID, metin: '   ', kaynak: 'elle' },
    { tur: 'is.gonder', islemId: ID, metin: 'x'.repeat(20001), kaynak: 'elle' },
    { tur: 'is.gonder', islemId: 'kisa', metin: 'x', kaynak: 'elle' },
    { tur: 'is.gonder', islemId: ID, metin: 'x', kaynak: 'elle', fazla: 1 },
    { tur: 'oturum.ac', islemId: ID, pin: '12a4' },
    { tur: 'onay.karar', islemId: ID, jeton: 'kisa', karar: 'onayla' },
    { tur: 'hatirlatma.eylem', islemId: ID, fireId: FIRE, tabanRevizyon: 0, adim: 0, eylem: 'aldim', eylemAni: 1 },
    { tur: 'hatirlatma.eylem', islemId: ID, fireId: FIRE, tabanRevizyon: 1, adim: 21, eylem: 'aldim', eylemAni: 1 },
    { tur: 'not.ertele', islemId: ID, notId: 'n1', revizyon: 0 },
    { tur: 'not.ertele', islemId: ID, notId: 'n1', revizyon: -1 },
    { tur: 'not.ertele', islemId: ID, notId: 'n1', revizyon: 1, vade: '2026-11-25' },
    { tur: 'not.ertele', islemId: ID, notId: 'n1', revizyon: 1, tarih: 1 },
    { tur: 'not.ertele', islemId: ID, notId: '', revizyon: 1 },
    { tur: 'not.ertele', islemId: ID, revizyon: 1 },
    { tur: 'push.abone', islemId: ID, endpoint: 'http://fcm.googleapis.com/x', p256dh: P256, auth: B64(16) },
    { tur: 'push.abone', islemId: ID, endpoint: 'https://a.com', p256dh: B64(32), auth: B64(16) },
    { tur: 'esitle.iste', islemId: ID, neler: [] },
    { tur: 'push.deneme', islemId: ID, istendi: -1 },
    { tur: 'push.deneme', islemId: ID, baslik: 'x' },
    { tur: 'yonetici.karar', islemId: ID, istekId: ID, karar: 'onayla' },
    { tur: 'yonetici.karar', islemId: ID, istekId: ID, karar: 'reddet', imza: B64(64) },
    { tur: 'yonetici.anahtar', islemId: ID, acik: B64(33) },
    { tur: 'bilinmiyor', islemId: ID },
  ];
  it.each(gecersiz)('red: %j', (y) => {
    expect(TelYukSemasi.safeParse(y).success).toBe(false);
  });

  it('not.ertele kişisel sınıftadır', () => {
    expect(TUR_SINIFI['not.ertele']).toBe('kisisel');
  });

  it('push.deneme anlık sınıftadır', () => {
    expect(TUR_SINIFI['push.deneme']).toBe('anlik');
  });

  it('is.gonder metni kırpılır', () => {
    const s = TelYukSemasi.parse({ tur: 'is.gonder', islemId: ID, metin: '  a  ', kaynak: 'elle' });
    expect(s).toMatchObject({ metin: 'a' });
  });
});

describe('mac → tel yükleri', () => {
  const bugun: MacYuk = {
    tur: 'bugun.paket', modRev: 1, rev: 4, uretildi: 1, gun: '2026-11-23', kayitModu: false, kasa: 'acik',
    isTtlSaat: 72, pushPlaniBitis: null, onaySayisi: 0,
    hatirlatmalar: [{ sinif: 'saglik', id: FIRE, planId: 'p', zaman: 1, dilim: 'sabah', durum: 'bekliyor', revizyon: 1, eylemler: ['aldim', 'ertele'] }],
    yapilacaklar: [{ sinif: 'is', id: 'y', kaynak: 'google', baslik: 'Rapor', vade: null, revizyon: null, tamamlanabilir: false }],
    rutinler: [{ id: 'r', saat: '07:30', durum: 'bekliyor' }],
    takvim: [{ sinif: 'ozel', id: 't', baslangic: 1, bitis: 2, tumGun: false }],
    vadeler: [{ sinif: 'finans', id: 'v', tarih: '2026-11-30' }],
    sayilar: { hatirlatma: 1, yapilacak: 1, takvim: 1, vade: 1 },
  };
  const ornekler: MacYuk[] = [
    { tur: 'islem.sonuc', modRev: 0, islemId: ID, durum: 'ret', kod: 'cevrimdisi_onay_yok', oturum: { durum: 'acik', bitis: null } },
    { tur: 'is.durum', modRev: 0, islemId: ID, gorevId: 'g1', asama: 'calisiyor', adimlar: [{ calisanId: 'opus', durum: 'yaziyor' }], guncellendi: 1 },
    { tur: 'is.olay', modRev: 0, gorevId: 'g1', olaylar: [{ ts: 1, tur: 'arac', ozet: 'dosya okundu' }] },
    { tur: 'is.sonuc', modRev: 0, islemId: ID, gorevId: 'g1', durum: 'bitti', ozet: 'tamam', bitti: 2 },
    { tur: 'onay.liste', modRev: 0, rev: 1, kartlar: [{ tur: 'kalkan', hedefId: 'h', baslik: 'b', ayrinti: 'a', etki: 'yuksek', bitis: 9, jetonReddet: 'b'.repeat(20) }] },
    { tur: 'proje.liste', modRev: 0, rev: 1, projeler: [{ id: 'selvi', ad: 'Selvi', durum: 'aktif', profiller: ['dev'] }], calisanlar: [{ id: 'opus', ad: 'Opus', saglayici: 'claude' }] },
    { tur: 'ortam.ozet', modRev: 0, rev: 1, guncellendi: 1, uygulamalar: [{ id: 'u', ad: 'site', panel: 'ana', saglik: 'iyi', durum: 'running' }] },
    bugun,
    { tur: 'kayit.modu', modRev: 2, acik: true },
    { tur: 'oturum.durum', modRev: 0, durum: 'kilitli', bitis: null, kalanDeneme: 0 },
    { tur: 'yonetici.liste', modRev: 0, rev: 1, kurulum: { durum: 'kurulu_degil' }, istekler: [] },
  ];
  it.each(ornekler)('kabul: $tur', (y) => {
    expect(MacYukSemasi.safeParse(y).success).toBe(true);
    expect(TUR_SINIFI[y.tur]).toBe('durum');
  });

  it('birleştirme anahtarları', () => {
    expect(ornekler.map(birlesimHamAnahtari)).toEqual([null, 'g1', null, null, 'onay', 'proje', 'ortam', 'bugun', 'kayit', 'oturum', 'yonetici']);
  });

  it('bugün paketinde biçim denetimleri', () => {
    expect(MacYukSemasi.safeParse({ ...bugun, gun: '23.11.2026' }).success).toBe(false);
    expect(MacYukSemasi.safeParse({ ...bugun, rutinler: [{ id: 'r', saat: '24:00', durum: 'x' }] }).success).toBe(false);
    expect(MacYukSemasi.safeParse({ ...bugun, hatirlatmalar: [{ ...bugun.hatirlatmalar[0], sinif: 'is' }] }).success).toBe(false);
    expect(MacYukSemasi.safeParse({ tur: 'islem.sonuc', modRev: 0, islemId: ID, durum: 'ret', kod: 'uydurma' }).success).toBe(false);
  });
});

describe('WS çerçeveleri', () => {
  it('istemci çerçeveleri', () => {
    expect(IstemciCercevesiSemasi.safeParse({ t: 'merhaba', rol: 'mac', kimlik: 'mac', surum: 1 }).success).toBe(true);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'merhaba', rol: 'tel', kimlik: ID, surum: 1 }).success).toBe(true);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'merhaba', rol: 'tel', kimlik: 'mac', surum: 1 }).success).toBe(false);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'merhaba', rol: 'mac', kimlik: ID, surum: 1 }).success).toBe(false);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'teslim', idler: [] }).success).toBe(false);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'bekleyenler', en: 201 }).success).toBe(false);
    const oge = { pushId: ID, zaman: 1, govde: 'AAAA', ttlSn: 60, aciliyet: 'high', ertele: { dk: 10, hak: 3 } };
    expect(PushOgesiSemasi.safeParse(oge).success).toBe(true);
    expect(PushOgesiSemasi.safeParse({ ...oge, ttlSn: 59 }).success).toBe(false);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'push.plan', cihazId: ID, ogeler: [oge], ufukBitis: 5 }).success).toBe(true);
    expect(MAC_CERCEVE_TURLERI.has('push.plan')).toBe(true);
    expect(MAC_CERCEVE_TURLERI.has('zarf')).toBe(false);
  });

  it('röle çerçeveleri ve kanıt mesajı', () => {
    expect(RoleCercevesiSemasi.safeParse({ t: 'hazir', karsi: { cevrimici: false, sonGorulme: null }, zaman: 1 }).success).toBe(true);
    expect(RoleCercevesiSemasi.safeParse({ t: 'hata', kod: 'cihaz_iptal' }).success).toBe(true);
    expect(RoleCercevesiSemasi.safeParse({ t: 'hata', kod: 'uydurma' }).success).toBe(false);
    expect(RoleCercevesiSemasi.safeParse({ t: 'push.durum', cihazId: ID, durum: 'gecersiz_uc' }).success).toBe(true);
    expect(wsKanitMesaji('tel', ID, 'n', 5)).toBe(`meanval-cep/v1/ws\ntel\n${ID}\nn\n5`);
  });
});

describe('röle HTTP gövdeleri', () => {
  it('soru isteği sınırları', () => {
    const m = (rol: 'kullanici' | 'asistan', metin = 'soru') => ({ rol, metin });
    expect(SoruIstegiSemasi.safeParse({ mesajlar: [m('kullanici')] }).success).toBe(true);
    expect(SoruIstegiSemasi.safeParse({ mesajlar: [m('kullanici'), m('asistan')] }).success).toBe(false);
    expect(SoruIstegiSemasi.safeParse({ mesajlar: [] }).success).toBe(false);
    expect(SoruIstegiSemasi.safeParse({ mesajlar: Array.from({ length: 21 }, () => m('kullanici')) }).success).toBe(false);
    const uzun = Array.from({ length: 6 }, () => m('kullanici', 'x'.repeat(7000)));
    expect(SoruIstegiSemasi.safeParse({ mesajlar: uzun }).success).toBe(false);
  });

  it('hata, zarflar, durum ve push düz metni', () => {
    expect(HataGovdesiSemasi.safeParse({ hata: { kod: 'soru_tavan', mesaj: 'günlük sınır' } }).success).toBe(true);
    expect(ZarflarYanitiSemasi.safeParse({ zarflar: [], kalan: 0 }).success).toBe(true);
    expect(RoleDurumYanitiSemasi.safeParse({ macCevrimici: true, macSonGorulme: 1, bekleyenTm: 0, bekleyenMt: 2, pushPlaniBitis: null, pushDurumu: 'abone_yok' }).success).toBe(true);
    const push = { v: 1, pushId: ID, tur: 'ilac', baslik: 'Hatırlatma', govde: 'Sabah hatırlatması', etiket: 'ilac-1', zaman: 1, fireId: FIRE, tabanRevizyon: 1, eylemler: ['aldim', 'ertele'] };
    expect(PushDuzMetinSemasi.safeParse(push).success).toBe(true);
    expect(PushDuzMetinSemasi.safeParse({ ...push, baslik: 'x'.repeat(61) }).success).toBe(false);
  });

  it('önerilen iş satırı ayrıştırılır', () => {
    expect(onerilenIsAyir('Yanıt.\n\nÖNERİLEN İŞ: README güncelle')).toEqual({ govde: 'Yanıt.', onerilenIs: 'README güncelle' });
    expect(onerilenIsAyir('Yalnız yanıt')).toEqual({ govde: 'Yalnız yanıt', onerilenIs: null });
  });
});
