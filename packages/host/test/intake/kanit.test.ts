import { describe, expect, it } from 'vitest';
import { formUygula, katla, metinSayilari, yamaUygula, type ModelGuncellemesi } from '../../src/intake/kanit.js';
import { dogrula } from '../../src/intake/dogrulama.js';
import { bosTaslak } from '../../src/intake/taslak.js';
import { SIMDI } from './yardimci.js';

const METIN = 'Ahmet Yılmaz için site yapacağız, fiyat 15.000 TL, başlangıç önümüzdeki pazartesi, mail ahmet@yilmaz.com.tr';
const uygula = (g: ModelGuncellemesi[], metin = METIN, son = metin) =>
  yamaUygula(bosTaslak(), g, { kullaniciMetni: metin, sonMesaj: son, simdiMs: SIMDI });

describe('değer uydurma savunması', () => {
  it('kanıtlı değeri kabul eder; birebir geçen değer kaynak=kullanici', () => {
    const r = uygula([
      { alan: 'musteriAd', deger: 'Ahmet Yılmaz', durum: 'dolu', kanit: 'Ahmet Yılmaz' },
      { alan: 'fiyat', deger: { tutarKurus: 1500000, paraBirimi: 'TRY' }, durum: 'dolu', kanit: 'fiyat 15.000 TL' },
    ]);
    expect(r.reddedilenler).toEqual([]);
    expect(r.taslak.musteriAd).toEqual({ deger: 'Ahmet Yılmaz', kaynak: 'kullanici', durum: 'dolu' });
    expect(r.taslak.fiyat).toMatchObject({ kaynak: 'cikarim', durum: 'dolu' });
  });

  it('modelin uydurduğu tutar atılır, alan eksik kalır', () => {
    const r = uygula([{ alan: 'fiyat', deger: { tutarKurus: 9999900, paraBirimi: 'TRY' }, durum: 'dolu', kanit: 'fiyat 15.000 TL' }]);
    expect(r.reddedilenler).toEqual([{ alan: 'fiyat', neden: 'tutar_kanitsiz' }]);
    expect(r.taslak.fiyat.durum).toBe('bilinmiyor');
  });

  it('kuruş/lira birimi karışırsa (15000 kuruş) yakalanır', () => {
    const r = uygula([{ alan: 'fiyat', deger: { tutarKurus: 15000, paraBirimi: 'TRY' }, durum: 'dolu', kanit: 'fiyat 15.000 TL' }]);
    expect(r.reddedilenler[0]?.neden).toBe('tutar_kanitsiz');
  });

  it('kullanıcı metninde olmayan kanıt, kanıtsız güncelleme ve olmayan alan atılır', () => {
    const r = uygula([
      { alan: 'firma', deger: 'Yılmaz AŞ', durum: 'dolu', kanit: 'Yılmaz AŞ ile çalışıyoruz' },
      { alan: 'telefon', deger: '+90 555 111 22 33', durum: 'dolu' },
      { alan: 'uydurmaAlan', deger: 'x', durum: 'dolu', kanit: 'Ahmet' },
    ]);
    expect(r.reddedilenler.map((x) => x.neden)).toEqual(['kanit_yok', 'kanit_yok', 'bilinmeyen_alan']);
  });

  it('e-posta ve telefon kullanıcı metninde geçmiyorsa atılır', () => {
    const r = uygula([
      { alan: 'email', deger: 'baska@site.com', durum: 'dolu', kanit: 'mail ahmet@yilmaz.com.tr' },
      { alan: 'telefon', deger: '+90 532 000 00 00', durum: 'dolu', kanit: 'fiyat 15.000 TL' },
    ]);
    expect(r.reddedilenler.map((x) => x.neden)).toEqual(['metin_kanitsiz', 'metin_kanitsiz']);
    expect(uygula([{ alan: 'email', deger: 'AHMET@yilmaz.com.tr', durum: 'dolu', kanit: 'ahmet@yilmaz.com.tr' }]).taslak.email.durum).toBe('dolu');
  });

  it('göreli tarih mutlak tarihe çevrilir ve kullanıcıya bildirilir; ISO uydurma atılır', () => {
    const r = uygula([{ alan: 'baslangic', deger: 'önümüzdeki pazartesi', durum: 'dolu', kanit: 'başlangıç önümüzdeki pazartesi' }]);
    expect(r.taslak.baslangic.deger).toBe('2026-11-23');
    expect(r.tarihCevirileri).toEqual([{ alan: 'baslangic', metin: 'önümüzdeki pazartesi', tarih: '2026-11-23' }]);
    const u = uygula([{ alan: 'bitis', deger: '2027-03-01', durum: 'dolu', kanit: 'başlangıç önümüzdeki pazartesi' }]);
    expect(u.reddedilenler[0]?.neden).toBe('tarih_kanitsiz');
    expect(u.taslak.bitis.durum).toBe('bilinmiyor');
  });

  it('şemaya uymayan değer (yanlış tarih biçimi, negatif olmayan e-posta hatası) atılır', () => {
    const r = uygula([{ alan: 'bitis', deger: 'gelecek ay', durum: 'dolu', kanit: 'başlangıç önümüzdeki pazartesi' }]);
    expect(r.reddedilenler[0]?.neden).toBe('sema');
  });

  it('dolu değer yalnız son mesajdaki kanıtla değişir (çelişki)', () => {
    const ilk = uygula([{ alan: 'firma', deger: 'Acme Ltd', durum: 'dolu', kanit: 'Acme Ltd' }], 'firma Acme Ltd');
    const eskiKanit = yamaUygula(ilk.taslak, [{ alan: 'firma', deger: 'Beta AŞ', durum: 'dolu', kanit: 'Beta AŞ' }],
      { kullaniciMetni: 'firma Acme Ltd\nBeta AŞ diye de geçti', sonMesaj: 'başka şey', simdiMs: SIMDI });
    expect(eskiKanit.reddedilenler[0]?.neden).toBe('celiski_son_mesajda_kanitsiz');
    expect(eskiKanit.taslak.firma.deger).toBe('Acme Ltd');
    const duzeltme = yamaUygula(ilk.taslak, [{ alan: 'firma', deger: 'Beta AŞ', durum: 'dolu', kanit: 'Beta AŞ' }],
      { kullaniciMetni: 'firma Acme Ltd\nAslında Beta AŞ', sonMesaj: 'Aslında Beta AŞ', simdiMs: SIMDI });
    expect(duzeltme.taslak.firma.deger).toBe('Beta AŞ');
  });

  it('"sonra" ve "uygulanmaz" durumları değer uydurmadan işlenir; dolu alan sonraya atılamaz', () => {
    const r = uygula([
      { alan: 'iletisimTercihi', durum: 'sonra', kanit: 'fiyat 15.000 TL' },
      { alan: 'domain', durum: 'uygulanmaz' },
    ]);
    expect(r.taslak.iletisimTercihi).toEqual({ deger: null, kaynak: 'kullanici', durum: 'sonra' });
    expect(r.taslak.domain).toEqual({ deger: null, kaynak: 'cikarim', durum: 'uygulanmaz' });
    const dolu = yamaUygula(r.taslak, [{ alan: 'domain', deger: { alanAdi: 'x.com', registrar: null, sahibi: null, bitis: null }, durum: 'dolu', kanit: 'x' }],
      { kullaniciMetni: 'x', sonMesaj: 'x', simdiMs: SIMDI });
    expect(dolu.reddedilenler[0]?.neden).toBe('metin_kanitsiz'); // domain adı kullanıcı metninde tam yok
  });

  it('boş dizi ve null değer "dolu" sayılmaz', () => {
    const r = uygula([
      { alan: 'sayfalar', deger: [], durum: 'dolu', kanit: 'Ahmet' },
      { alan: 'baslik', deger: null, durum: 'dolu', kanit: 'Ahmet' },
    ]);
    expect(r.reddedilenler.map((x) => x.neden)).toEqual(['bos_deger', 'bos_deger']);
  });
});

describe('form yolu ve yardımcılar', () => {
  it('form değeri kaynak=kullanici; göreli tarih çevrilir; bozuk değer atılır; null alanı sıfırlar', () => {
    const r = formUygula(bosTaslak(), {
      email: 'x@y.co', bitis: 'haftaya cuma', baslik: 5, bilinmez: 1, kurum: null,
    }, { telefon: 'sonra', firma: 'uygulanmaz' }, SIMDI);
    expect(r.taslak.email).toEqual({ deger: 'x@y.co', kaynak: 'kullanici', durum: 'dolu' });
    expect(r.taslak.bitis.deger).toBe('2026-11-27');
    expect(r.taslak.telefon.durum).toBe('sonra');
    expect(r.taslak.firma).toMatchObject({ durum: 'uygulanmaz', kaynak: 'kullanici' });
    expect(r.taslak.kurum.durum).toBe('bilinmiyor');
    expect(r.reddedilenler.map((x) => x.alan).sort()).toEqual(['baslik', 'bilinmez']);
  });

  it('metinSayilari Türkçe/İngilizce ayraçları ve "bin"i kapsar; katla aksanı yok sayar', () => {
    expect(metinSayilari('15.000 TL').has(15000)).toBe(true);
    expect(metinSayilari('2.500,50 USD').has(2500.5)).toBe(true);
    expect(metinSayilari('15 bin').has(15000)).toBe(true);
    expect(metinSayilari('15,000.75').has(15000.75)).toBe(true);
    expect(katla('  ŞİMŞEK   Ağaç ')).toBe('simsek agac');
  });
});

describe('D3 tutar kanıtı', () => {
  it('500 TL, 500 USD veya USD ibaresi başka tutarın yanındaysa kanıt sayılmaz', () => {
    for (const kanit of ['500 TL', '500', '500 TL 250 USD', '500 TL, 500 USD']) {
      const r = uygula([{ alan: 'fiyat', deger: { tutarKurus: 50000, paraBirimi: 'USD' }, durum: 'dolu', kanit }], kanit);
      expect(r.reddedilenler).toEqual([{ alan: 'fiyat', neden: 'para_birimi_kanitsiz' }]);
      expect(r.taslak.fiyat.deger).toBeNull();
    }
    const kanit = '250 USD ve 500 TL';
    const r = uygula([{ alan: 'odemePlani', durum: 'dolu', kanit, deger: [
      { key: 'taksit', tutarKurus: 25000, paraBirimi: 'TRY', vade: null, aciklama: null },
    ] }], kanit);
    expect(r.reddedilenler[0]?.neden).toBe('para_birimi_kanitsiz');
  });

  it('“-5000 TL” işaretli tutarı doğrulamaya bırakır, eksi işaretini yutmaz', () => {
    const kanit = '-5000 TL';
    const r = uygula([{ alan: 'fiyat', deger: { tutarKurus: -500000, paraBirimi: 'TRY' }, durum: 'dolu', kanit }], kanit);
    expect(r.reddedilenler).toEqual([]);
    expect(dogrula(r.taslak, SIMDI)).toContainEqual(expect.objectContaining({
      alan: 'fiyat', kod: 'negatif_tutar', soru: expect.stringContaining('doğru tutar'),
    }));
    expect(metinSayilari(kanit).has(5000)).toBe(false);
  });

  it('15.000 TL ifadesi 1500 kuruşu kanıtlamaz; bozuk gruplar sayı üretmez', () => {
    const r = uygula([{ alan: 'fiyat', deger: { tutarKurus: 1500, paraBirimi: 'TRY' }, durum: 'dolu', kanit: '15.000 TL' }]);
    expect(r.reddedilenler[0]?.neden).toBe('tutar_kanitsiz');
    expect(metinSayilari('15.000 TL')).toEqual(new Set([15000]));
    expect(metinSayilari('1.10.000 TL')).toEqual(new Set());
  });
});
