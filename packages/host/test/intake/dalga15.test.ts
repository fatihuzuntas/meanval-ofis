// Dalga 15 (astra 2-6): gösterilen maske sabitlenir ve kanıt yalnız gösterilen biçimlerde mesaj mesaj aranır;
// istemde hizmet satırı opak kimlikle gider; fiyata dahil kararı yalnız formdan; kanıt muafiyeti satır anahtarına bağlı;
// şema ya da maske reddi bilinen eksik alanı formda sorar.
import { describe, expect, it } from 'vitest';
import { TUTAR_GIZLI, tutarMaskele } from '../../src/intake/finans.js';
import { bos, cevap, servis } from './yardimci.js';

const G = TUTAR_GIZLI;
const kok = process.cwd();

const hizmet = (key: string, ek: object = {}) => ({
  key, type: 'bakim' as const, label: 'Bakım', provider: null as string | null, periodStart: null as string | null,
  periodEnd: null as string | null, tutarKurus: null as number | null, paraBirimi: null as string | null, ...ek,
});

const istemler = (query: { mock: { calls: readonly (readonly [{ prompt: unknown }])[] } }) =>
  query.mock.calls.map((c) => String(c[0].prompt));

describe('astra 2: gösterilen maske ilk turda sabitlenir', () => {
  it('fiyat boşken gizlenen "Elli", fiyat formdan dolunca sonraki istemde açılmaz', async () => {
    const { query, oturumlar } = servis(kok, cevap(bos()), cevap(bos()));
    const { oturumId } = await oturumlar.baslat('Elli');
    expect(istemler(query)[0]).not.toMatch(/elli/i);
    await oturumlar.yanitla({ oturumId, alanlar: { fiyat: { tutarKurus: 5_000_000, paraBirimi: 'TRY' } } });
    await oturumlar.yanitla({ oturumId, mesaj: 'devam' });
    const ikinci = istemler(query)[1] ?? '';
    expect(ikinci).toContain(`[Kullanıcı] ${G}`);
    expect(ikinci).not.toMatch(/elli/i);
  });

  it('kanıt mesaj sınırını aşamaz', async () => {
    const { oturumlar } = servis(kok, cevap(bos()), cevap(bos({ guncellemeler: [
      { alan: 'firma', durum: 'dolu', deger: 'Acme Ltd', kanit: 'Acme Ltd' },
    ] })));
    const { oturumId } = await oturumlar.baslat('Firma Acme');
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'Ltd için site' });
    expect(d.reddedilenler).toContainEqual({ alan: 'firma', neden: 'kanit_yok' });
    expect(d.taslak.firma.durum).toBe('bilinmiyor');
  });

  it('sağlayıcıya hiç gösterilmemiş (bayraksız) maske biçimi kanıt sayılmaz', async () => {
    const m = 'Elli sayfa 5 dil, iletişim Ayşe Yılmaz';
    const bayraksiz = tutarMaskele(m);
    const kanit = bayraksiz.split(',')[0] ?? '';
    // Ön koşul: bayraksız biçim hem hamdan hem gösterilenden farklı.
    expect(m).not.toContain(kanit);
    expect(tutarMaskele(m, { zayifDa: true })).not.toContain(kanit);
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'aciklama', durum: 'dolu', deger: 'Çok dilli site', kanit },
    ] })));
    const d = await oturumlar.baslat(m);
    expect(d.reddedilenler).toContainEqual({ alan: 'aciklama', neden: 'kanit_yok' });
  });
});

describe('astra 3: istemde hizmet satırı opak kimlikle gider', () => {
  it('serbest yerel anahtar isteme girmez; modelin opak kimliği yerel anahtara eşlenir', async () => {
    const { query, oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: 'dönem sonu 2027-12-31',
        deger: [hizmet('h1', { periodEnd: '2027-12-31' })] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: {
      yenilenenHizmetler: [hizmet('bakim-45000-TRY', { tutarKurus: 4_500_000, paraBirimi: 'TRY' })],
    } });
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'bakım dönem sonu 2027-12-31' });
    const istem = istemler(query)[0] ?? '';
    expect(istem).not.toContain('bakim-45000-TRY');
    expect(istem).not.toContain('45000');
    expect(istem).toContain('"key":"h1"');
    expect(d.reddedilenler).toEqual([]);
    expect(d.taslak.yenilenenHizmetler.deger).toEqual([
      hizmet('bakim-45000-TRY', { tutarKurus: 4_500_000, paraBirimi: 'TRY', periodEnd: '2027-12-31' }),
    ]);
  });

  it('modelin yeni satırına yazdığı anahtar yerel anahtarla çakışırsa yeni anahtar alır', async () => {
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: 'domain de var',
        deger: [hizmet('h1'), { ...hizmet('gizli-anahtar'), type: 'domain', label: 'Domain' }] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: { yenilenenHizmetler: [hizmet('gizli-anahtar')] } });
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'domain de var' });
    const anahtarlar = (d.taslak.yenilenenHizmetler.deger ?? []).map((h) => h.key);
    expect(anahtarlar[0]).toBe('gizli-anahtar');
    expect(anahtarlar).toHaveLength(2);
    expect(new Set(anahtarlar).size).toBe(2);
  });
});

describe('astra 4: hizmetin fiyata dahil kararı yalnız yerel formdan', () => {
  it('formda false olan karar model güncellemesiyle değişmez', async () => {
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'hizmetFiyataDahil', durum: 'dolu', deger: true, kanit: 'tamam' },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: { hizmetFiyataDahil: false } });
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'tamam' });
    expect(d.reddedilenler).toContainEqual({ alan: 'hizmetFiyataDahil', neden: 'finans_formda' });
    expect(d.taslak.hizmetFiyataDahil.deger).toBe(false);
  });
});

describe('astra 5: kanıt muafiyeti aynı hizmet anahtarı ve alanla', () => {
  it('iki hizmetin dönem sonlarını ters çeviren yama kanıtsız reddedilir', async () => {
    const yerel = [hizmet('hizmet-1', { periodEnd: '2027-12-31' }), hizmet('hizmet-2', { periodEnd: '2028-12-31' })];
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: 'tamam',
        deger: [hizmet('h1', { periodEnd: '2028-12-31' }), hizmet('h2', { periodEnd: '2027-12-31' })] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: { yenilenenHizmetler: yerel } });
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'tamam' });
    expect(d.reddedilenler).toContainEqual({ alan: 'yenilenenHizmetler', neden: 'tarih_kanitsiz' });
    expect(d.taslak.yenilenenHizmetler.deger).toEqual(yerel);
  });
});

describe('astra 6: şema reddi bilinen eksik alanı formda sorar', () => {
  it('model maskeli e-postayı kopyalayınca e-posta sorusu açılır', async () => {
    const m = 'Fiyat için test24@example.com';
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'email', durum: 'dolu', deger: `test${G}@example.com`, kanit: 'Fiyat için' },
    ] })));
    const d = await oturumlar.baslat(m);
    expect(d.reddedilenler.map((r) => r.alan)).toContain('email');
    expect(d.reddedilenler.find((r) => r.alan === 'email')?.neden).toMatch(/^(sema|maskeli_deger)$/);
    expect(d.sorular.map((s) => s.alan)).toContain('email');
  });

  it('şema hatası (geçersiz e-posta) da soruyu açar', async () => {
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'email', durum: 'dolu', deger: 'test24@', kanit: 'test24' },
    ] })));
    const d = await oturumlar.baslat('Adres test24 diye başlıyor');
    expect(d.reddedilenler).toContainEqual({ alan: 'email', neden: 'sema' });
    expect(d.sorular.map((s) => s.alan)).toContain('email');
  });
});
