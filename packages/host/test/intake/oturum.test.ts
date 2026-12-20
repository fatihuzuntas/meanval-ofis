import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IntakeHatasi } from '../../src/intake/oturum.js';
import { LIMIT, bos, cevap, servis } from './yardimci.js';

let cwd = '';
beforeEach(() => { cwd = mkdtempSync(join(tmpdir(), 'intake-oturum-')); });
afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

const guncelle = (alan: string, deger: unknown, kanit: string) => ({ alan, deger, durum: 'dolu', kanit });
const sor = (alan: string, soru = `${alan}?`) => ({ alan, soru });

describe('çok turlu sohbet (sahte query)', () => {
  it('üç tur: çıkarım, soru, düzeltme; bilinen tekrar sorulmaz, en çok 3 soru', async () => {
    const { query, oturumlar } = servis(
      cwd,
      cevap(bos({
        guncellemeler: [
          guncelle('musteriAd', 'Ahmet Yılmaz', 'Ahmet Yılmaz'),
          guncelle('fiyat', { tutarKurus: 1500000, paraBirimi: 'TRY' }, '15.000 TL'),
        ],
        // Model dolu alanı (musteriAd) ve 4 soruyu birden soruyor: dolu olan elenir, en çok 3 kalır.
        sorular: [sor('musteriAd'), sor('email'), sor('telefon'), sor('baslik'), sor('aciklama')],
        ozet: 'Ahmet Yılmaz, 15.000 TL',
      })),
      cevap(bos({
        guncellemeler: [guncelle('email', 'ahmet@yilmaz.com.tr', 'ahmet@yilmaz.com.tr')],
        sorular: [sor('telefon')],
      })),
      cevap(bos({
        guncellemeler: [{ alan: 'telefon', durum: 'sonra', kanit: 'telefonu sonra' }],
      })),
    );

    const d1 = await oturumlar.baslat('Ahmet Yılmaz için site yapacağım, 15.000 TL');
    expect(d1.mod).toBe('model');
    expect(d1.taslak.musteriAd.deger).toBe('Ahmet Yılmaz');
    // Finans yalnız formdan: model fiyatı görmedi, yazdığı fiyat atılır.
    expect(d1.taslak.fiyat.durum).toBe('bilinmiyor');
    expect(d1.reddedilenler).toContainEqual({ alan: 'fiyat', neden: 'finans_formda' });
    // Atılan fiyat formdan sorulur (önce); sonra modelin hâlâ eksik alan soruları.
    expect(d1.sorular.map((s) => s.alan)).toEqual(['fiyat', 'email', 'telefon']);
    expect(d1.sorular.length).toBeLessThanOrEqual(3);

    const d2 = await oturumlar.yanitla({ oturumId: d1.oturumId, mesaj: 'mail ahmet@yilmaz.com.tr' });
    expect(d2.taslak.email).toMatchObject({ deger: 'ahmet@yilmaz.com.tr', durum: 'dolu' });
    expect(d2.taslak.musteriAd.deger).toBe('Ahmet Yılmaz'); // korunur
    expect(d2.sorular.map((s) => s.alan)).toEqual(['telefon']);

    const d3 = await oturumlar.yanitla({ oturumId: d1.oturumId, mesaj: 'telefonu sonra veririm' });
    expect(d3.taslak.telefon).toEqual({ deger: null, kaynak: 'kullanici', durum: 'sonra' });
    expect(d3.sorular.map((s) => s.alan)).not.toContain('telefon');

    // Konuşma geçmişi sonraki istemde: önceki kullanıcı mesajı ve sorulan sorular.
    const sonIstem = String(query.mock.calls[2]?.[0].prompt);
    expect(sonIstem).toContain('mail ahmet@yilmaz.com.tr');
    expect(sonIstem).toContain('Önceki konuşma:');
    expect(sonIstem).not.toContain('15.000');
    await oturumlar.yanitla({ oturumId: d1.oturumId, alanlar: { fiyat: { tutarKurus: 1500000, paraBirimi: 'TRY' } } });
    expect(oturumlar.onizle(d1.oturumId)).toMatchObject({ kabulTamam: true });
  });

  it('model değer uydurursa doğrulama yakalar; alan eksik kalır ve yeniden sorulur', async () => {
    const { oturumlar } = servis(cwd, cevap(bos({
      guncellemeler: [
        guncelle('fiyat', { tutarKurus: 777700, paraBirimi: 'TRY' }, '15.000 TL'),
        guncelle('telefon', '+90 532 111 22 33', '15.000 TL'),
      ],
      sorular: [sor('fiyat')],
    })));
    const d = await oturumlar.baslat('Site yapacağım, 15.000 TL');
    expect(d.reddedilenler.map((r) => r.alan)).toEqual(['fiyat', 'telefon']);
    expect(d.taslak.fiyat.durum).toBe('bilinmiyor');
    expect(d.taslak.telefon.durum).toBe('bilinmiyor');
    expect(d.sorular.map((s) => s.alan)).toEqual(['fiyat']);
  });

  it('taksit toplamı fiyatla uyuşmazsa fark sorusu çalışanın sorularına girer (form yolu)', async () => {
    const { query, oturumlar } = servis(cwd);
    const { oturumId } = await oturumlar.baslat();
    const d = await oturumlar.yanitla({ oturumId, alanlar: {
      fiyat: { tutarKurus: 1500000, paraBirimi: 'TRY' },
      odemePlani: [
        { key: '1', tutarKurus: 500000, paraBirimi: 'TRY', vade: null, aciklama: null },
        { key: '2', tutarKurus: 500000, paraBirimi: 'TRY', vade: null, aciklama: null },
      ],
    } });
    expect(query).not.toHaveBeenCalled();
    expect(d.sorunlar.map((s) => s.kod)).toContain('taksit_fark');
    expect(d.sorular[0]?.soru).toContain('5.000,00 TRY fark');
  });

  it('göreli tarih mutlak tarih olarak gösterilir (Europe/Istanbul)', async () => {
    const { oturumlar } = servis(cwd, cevap(bos({
      guncellemeler: [guncelle('baslangic', 'önümüzdeki pazartesi', 'önümüzdeki pazartesi')],
    })));
    const d = await oturumlar.baslat('İşe önümüzdeki pazartesi başlarız');
    expect(d.taslak.baslangic.deger).toBe('2026-11-23');
    expect(d.tarihCevirileri).toEqual([{ alan: 'baslangic', metin: 'önümüzdeki pazartesi', tarih: '2026-11-23' }]);
    expect(oturumlar.onizle(d.oturumId).satirlar).toContain('Başlangıç: 2026-11-23, pazartesi (çıkarım)');
  });

  it('Claude limitte: model çağrılmaz hâle gelir, form 0 token ile sürer ve hiçbir alan kaybolmaz', async () => {
    const { query, oturumlar } = servis(cwd, LIMIT);
    const d1 = await oturumlar.baslat();
    expect(d1.sorular.map((s) => s.alan)).toEqual(['musteriAd', 'firma', 'mevcutMusteri']);
    const d2 = await oturumlar.yanitla({ oturumId: d1.oturumId, mesaj: 'Ahmet için site' });
    expect(d2).toMatchObject({ mod: 'form', modNedeni: 'limit' });
    expect(d2.sorular.map((s) => s.alan)).toEqual(['musteriAd', 'firma', 'mevcutMusteri']);
    expect(query).toHaveBeenCalledTimes(1);

    // Form yolu: model çağrısı yok.
    const d3 = await oturumlar.yanitla({
      oturumId: d1.oturumId,
      alanlar: { musteriAd: 'Ahmet Yılmaz', firma: 'Yılmaz Ltd', fiyat: { tutarKurus: 100000, paraBirimi: 'TRY' }, bitis: 'yarın' },
      isaretler: { mevcutMusteri: 'uygulanmaz' },
    });
    expect(d3.taslak.musteriAd).toEqual({ deger: 'Ahmet Yılmaz', kaynak: 'kullanici', durum: 'dolu' });
    expect(d3.taslak.bitis.deger).toBe('2026-11-23');
    expect(d3.sorular.map((s) => s.alan)).toEqual(['email', 'telefon', 'iletisimKisi']);
    // Limitte sonraki serbest metin de model çağırmaz.
    await oturumlar.yanitla({ oturumId: d1.oturumId, mesaj: 'tekrar dene' });
    expect(query).toHaveBeenCalledTimes(1);
    expect(oturumlar.onizle(d1.oturumId).taslak.musteriAd.deger).toBe('Ahmet Yılmaz'); // alan kaybolmadı
  });

  it('geçersiz model çıktısı bu tur formu açar; sonraki tur model yeniden denenir', async () => {
    const { oturumlar } = servis(cwd, cevap('json değil'), cevap('yine değil'), cevap(bos({ ozet: 'geri geldi' })));
    const d1 = await oturumlar.baslat('merhaba');
    expect(d1).toMatchObject({ mod: 'form', modNedeni: 'gecersiz' });
    const d2 = await oturumlar.yanitla({ oturumId: d1.oturumId, mesaj: 'tekrar' });
    expect(d2).toMatchObject({ mod: 'model', ozet: 'geri geldi' });
  });

  it('aynı oturumdaki eşzamanlı yanıtlar sırayla işlenir; bilinmeyen oturum hata verir', async () => {
    const { oturumlar } = servis(cwd, cevap(bos()), cevap(bos({ guncellemeler: [guncelle('musteriAd', 'Ali', 'Ali')] })));
    const d = await oturumlar.baslat();
    const [a, b] = await Promise.all([
      oturumlar.yanitla({ oturumId: d.oturumId, mesaj: 'bir' }),
      oturumlar.yanitla({ oturumId: d.oturumId, mesaj: 'Ali' }),
    ]);
    expect(a.taslak.musteriAd.durum).toBe('bilinmiyor');
    expect(b.taslak.musteriAd.deger).toBe('Ali');
    await expect(oturumlar.yanitla({ oturumId: 'yok', mesaj: 'x' })).rejects.toBeInstanceOf(IntakeHatasi);
  });

  it('kurum varsayılanı Meanval; "diger" kurum adı olmadan soru üretir', async () => {
    const { oturumlar } = servis(cwd, cevap(bos({
      guncellemeler: [guncelle('kurum', { secim: 'diger' }, 'başka kurum')],
    })));
    const d = await oturumlar.baslat('başka kurum için');
    expect(d.taslak.kurum.deger).toEqual({ secim: 'diger' });
    expect(d.sorunlar.map((s) => s.kod)).toContain('kurum_eksik');
    const yeni = await servis(cwd).oturumlar.baslat();
    expect(yeni.taslak.kurum.deger).toEqual({ secim: 'meanval' });
  });
});
