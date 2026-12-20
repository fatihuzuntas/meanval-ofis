// Dalga 14 (Fable 4b, 5, 6, 7, 8; canlı B, C): kanıt mesaj mesaj maskeli metinde aranır, maskeli değer reddi soru açar,
// dönem sonu sorusu tekilleşir, hizmet tarihleri yerelden korunur, dolu alanda işaret veri silmez,
// vadesi boş taksit eksik sayılır, sağlayıcı kanıtsız modelden alınmaz.
import { describe, expect, it } from 'vitest';
import type { IntakeTaslagi } from '@ofis/contracts';
import { formUygula } from '../../src/intake/kanit.js';
import { tutarMaskele } from '../../src/intake/finans.js';
import { bosTaslak, eksikMi, formSorulari } from '../../src/intake/taslak.js';
import { SIMDI, bos, cevap, servis } from './yardimci.js';

const hizmet = (key: string, ek: object = {}) => ({
  key, type: 'hosting' as const, label: 'Hosting', provider: null as string | null, periodStart: null, periodEnd: null as string | null,
  tutarKurus: null as number | null, paraBirimi: null as string | null, ...ek,
});

describe('Fable 4b: kanıt, modelin gördüğü mesaj mesaj maskeli metinde aranır', () => {
  it('önceki mesaj finans bağlamı olsa da sonraki mesajın maskeli alıntısı kabul edilir', async () => {
    const m1 = 'Ödeme konusunu sonra konuşuruz', m2 = 'İki dilli olacak, 5 sayfa';
    // Model m2'yi istemde gösterilen (fiyat boş: zayıf token da maskeli) biçimde görür ve onu alıntılar.
    const kanit = tutarMaskele(m2, { zayifDa: true });
    // Ön koşul: gösterilen biçim bayraksız maskeden farklı (yalnız gösterilen biçim kanıt sayılır).
    expect(tutarMaskele(m2)).not.toBe(kanit);
    const { oturumlar } = servis(process.cwd(), cevap(bos()), cevap(bos({ guncellemeler: [
      { alan: 'aciklama', durum: 'dolu', kanit, deger: 'İki dilli kurumsal site' },
    ] })));
    const { oturumId } = await oturumlar.baslat(m1);
    const d = await oturumlar.yanitla({ oturumId, mesaj: m2 });
    expect(d.reddedilenler).toEqual([]);
    expect(d.taslak.aciklama.deger).toBe('İki dilli kurumsal site');
  });
});

describe('Fable 5: maskeli değer reddi alanı formda sorar', () => {
  it('eksik alan maskeli_deger ile reddedilince soru açılır', async () => {
    const m = 'Binbir Çiçek için site';
    const { oturumlar } = servis(process.cwd(), cevap(bos({ guncellemeler: [
      { alan: 'aciklama', durum: 'dolu', kanit: tutarMaskele(m), deger: tutarMaskele(m) },
    ] })));
    const d = await oturumlar.baslat(m);
    expect(d.reddedilenler).toContainEqual({ alan: 'aciklama', neden: 'maskeli_deger' });
    expect(d.sorular.map((s) => s.alan)).toContain('aciklama');
  });
});

describe('Fable 6 ve 8: dönem sonu sorusu indekssiz ve tekil; dolu alanda işaret satırları silmez', () => {
  it('üç dönem sonsuz hizmet tek soru üretir, diğer sorular da yer bulur', async () => {
    const { oturumlar } = servis(process.cwd());
    const { oturumId } = await oturumlar.baslat();
    const d = await oturumlar.yanitla({ oturumId, alanlar: {
      musteriAd: 'Sentetik', yenilenenHizmetler: [hizmet('hizmet-1'), hizmet('hizmet-2'), hizmet('hizmet-3')],
    } });
    const alanlar = d.sorular.map((s) => s.alan);
    expect(alanlar.filter((a) => a.startsWith('yenilenenHizmetler'))).toEqual(['yenilenenHizmetler']);
    expect(alanlar.length).toBeGreaterThan(1);
  });

  it('formUygula dolu alanda "sonra"/"uygulanmaz" işaretini reddeder, değer korunur', () => {
    const t = structuredClone(bosTaslak()) as unknown as Record<string, unknown>;
    const satirlar = [hizmet('hizmet-1', { tutarKurus: 120_000, paraBirimi: 'TRY', provider: 'Hetzner' })];
    t['yenilenenHizmetler'] = { deger: satirlar, kaynak: 'kullanici', durum: 'dolu' };
    t['email'] = { deger: 'a@ornek.com', kaynak: 'kullanici', durum: 'dolu' };
    const r = formUygula(t as unknown as IntakeTaslagi, {}, { yenilenenHizmetler: 'sonra', email: 'uygulanmaz' }, SIMDI);
    expect(r.reddedilenler).toEqual([
      { alan: 'yenilenenHizmetler', neden: 'dolu_alan_sonra_olamaz' }, { alan: 'email', neden: 'dolu_alan_uygulanmaz_olamaz' },
    ]);
    expect(r.taslak.yenilenenHizmetler.deger).toEqual(satirlar);
    expect(r.taslak.email.deger).toBe('a@ornek.com');
  });
});

describe('Fable 7: hizmet dönem tarihleri yerelden geri konur, mevcut tarih kanıt istemez', () => {
  const yerel = hizmet('hizmet-1', { periodEnd: '2027-03-01', tutarKurus: 120_000, paraBirimi: 'TRY' });
  const yeni = hizmet('', { key: 'alan-adi', type: 'domain', label: 'Alan adı' });

  async function tur(modelSatiri: object) {
    const metin = 'alan adı da yenilenecek';
    const { oturumlar } = servis(process.cwd(), cevap(bos({ guncellemeler: [
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: metin, deger: [modelSatiri, yeni] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: { yenilenenHizmetler: [yerel], hizmetFiyataDahil: true } });
    return oturumlar.yanitla({ oturumId, mesaj: metin });
  }

  it('model tarihi aynen geri yazarsa güncelleme kabul edilir', async () => {
    const d = await tur(hizmet('h1', { periodEnd: '2027-03-01' })); // model istemdeki opak kimliği yazar
    expect(d.reddedilenler).toEqual([]);
    expect(d.taslak.yenilenenHizmetler.deger).toEqual([yerel, yeni]);
  });

  it('model tarihi null yazarsa yerel bitiş silinmez', async () => {
    const d = await tur(hizmet('h1'));
    expect(d.reddedilenler).toEqual([]);
    expect(d.taslak.yenilenenHizmetler.deger).toEqual([yerel, yeni]);
  });
});

describe('canlı C: sağlayıcı kanıtsız modelden alınmaz', () => {
  async function tur(metin: string, provider: string) {
    const { oturumlar } = servis(process.cwd(), cevap(bos({ guncellemeler: [
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: metin, deger: [hizmet('h1', { periodEnd: '2027-06-01', provider })] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: { yenilenenHizmetler: [hizmet('hizmet-1', { label: 'Hosting – yerel' })] } });
    return oturumlar.yanitla({ oturumId, mesaj: metin });
  }

  it('metinde olmayan sağlayıcı reddedilir; yerel satır korunur', async () => {
    const d = await tur('hosting bitişi 2027-06-01', 'ModelSaglayici');
    expect(d.reddedilenler).toContainEqual({ alan: 'yenilenenHizmetler', neden: 'metin_kanitsiz' });
    expect(d.taslak.yenilenenHizmetler.deger).toEqual([hizmet('hizmet-1', { label: 'Hosting – yerel' })]);
  });

  it('kullanıcının yazdığı sağlayıcı alınır', async () => {
    const d = await tur("hosting Hetzner'de, bitişi 2027-06-01", 'Hetzner');
    expect(d.reddedilenler).toEqual([]);
    expect(d.taslak.yenilenenHizmetler.deger).toEqual([
      hizmet('hizmet-1', { label: 'Hosting – yerel', provider: 'Hetzner', periodEnd: '2027-06-01' }),
    ]);
  });
});

describe('canlı B: vadesi boş taksit eksik sayılır ve formda yeniden sorulur', () => {
  it('eksikMi ve formSorulari ödeme planını yakalar', () => {
    const t = structuredClone(bosTaslak()) as unknown as Record<string, unknown>;
    t['fiyat'] = { deger: { tutarKurus: 1_000_000, paraBirimi: 'TRY' }, kaynak: 'kullanici', durum: 'dolu' };
    t['odemePlani'] = { deger: [{ key: 'taksit-1', tutarKurus: 1_000_000, paraBirimi: 'TRY', vade: null, aciklama: 'Tek' }],
      kaynak: 'kullanici', durum: 'dolu' };
    const taslak = t as unknown as IntakeTaslagi;
    expect(eksikMi(taslak, 'odemePlani')).toBe(true);
    for (const ad of ['musteriAd', 'firma', 'mevcutMusteri', 'email', 'telefon', 'iletisimKisi', 'baslik', 'aciklama', 'sayfalar'] as const) {
      t[ad] = { deger: ad === 'mevcutMusteri' ? false : ad === 'sayfalar' ? ['Ana'] : 'x', kaynak: 'kullanici', durum: 'dolu' };
    }
    t['hizmetFiyataDahil'] = { deger: null, kaynak: 'kullanici', durum: 'uygulanmaz' };
    expect(formSorulari(taslak).map((s) => s.alan)).toContain('odemePlani');
  });
});
