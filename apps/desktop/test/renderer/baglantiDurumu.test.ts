// Bağlantı hazırlık mantığı: kalem kuralları, hazır oranı ve adım hedefleri (saf; DOM yok).
import type { BaglantiDurumSonucu, TakvimListeSonucu } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  HAL_ETIKETI, HAL_TONU, hazirlikKalemleri, hazirlikOrani, siradakiAdimlar, type HazirlikKalemi, type TakvimOzeti,
} from '../../src/renderer/sekmeler/baglantilar/baglantiDurumu.js';
import { YAPILANDIRMA_IPUCU } from '../../src/renderer/sekmeler/baglantilar/metinler.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => true }));

type Telegram = BaglantiDurumSonucu['telegram'];

const telegram = (ek: Partial<Telegram> = {}): Telegram => ({
  yapilandirma: 'etkin', bot: 'var', botAdi: 'ofis_deneme_bot', sohbet: 'var', sohbetEtiketi: '••1234',
  pin: 'var', dinleme: 'dinliyor', oturum: 'acik', ...ek,
});
const durum = (ek: Partial<BaglantiDurumSonucu> = {}): BaglantiDurumSonucu => ({
  telegram: telegram(), coolify: [], showcase: { hedef: 'var', okuma: 'var', yazma: 'var' }, ...ek,
});
const takvimListe = (ek: Partial<TakvimListeSonucu> = {}): TakvimListeSonucu => ({
  kaynaklar: [], olaylar: [], gorevler: [], eski: false, sonYenileme: null, mac: null,
  google: { istemci: 'hazir', akis: 'yok', baglantilar: [] }, ...ek,
});
const TAMAM: TakvimOzeti = { durum: 'tamam', veri: takvimListe({ mac: { takvim: 'tamam', animsatici: 'tamam' } }) };

const kalem = (d: BaglantiDurumSonucu, t: TakvimOzeti, id: string): HazirlikKalemi => {
  const k = hazirlikKalemleri(d, t).find((x) => x.id === id);
  if (k === undefined) throw new Error(`kalem yok: ${id}`);
  return k;
};

describe('hal tabloları', () => {
  it('ton ve etiket eşlemesi', () => {
    expect(HAL_TONU).toEqual({ bagli: 'iyi', eksik: 'uyari', hatali: 'hata', kapali: 'durgun', bilinmiyor: 'bilinmiyor' });
    expect(HAL_ETIKETI.bagli).toBe('Bağlı');
    expect(HAL_ETIKETI.hatali).toBe('Hatalı');
  });
});

describe('Telegram kalemleri', () => {
  it('bot: var/yok/geçersiz', () => {
    expect(kalem(durum(), TAMAM, 'telegram-bot').hal).toBe('bagli');
    const yok = kalem(durum({ telegram: telegram({ bot: 'yok' }) }), TAMAM, 'telegram-bot');
    expect(yok.hal).toBe('eksik');
    expect(yok.adim).toEqual({ metin: 'Bot anahtarını gir', hedefId: 'baglanti-telegram-bot' });
    expect(kalem(durum({ telegram: telegram({ bot: 'gecersiz' }) }), TAMAM, 'telegram-bot').hal).toBe('hatali');
  });

  it('sohbet: bot varken eşlemeye git, bot yokken önce bot', () => {
    const s1 = kalem(durum({ telegram: telegram({ sohbet: 'yok' }) }), TAMAM, 'telegram-sohbet');
    expect(s1.hal).toBe('eksik');
    expect(s1.adim).toEqual({ metin: 'Telefonu eşlemeye git', hedefId: 'baglanti-telegram-sohbet' });
    const s2 = kalem(durum({ telegram: telegram({ bot: 'yok', sohbet: 'yok' }) }), TAMAM, 'telegram-sohbet');
    expect(s2.adim).toEqual({ metin: 'Önce bot anahtarı', hedefId: 'baglanti-telegram-bot' });
    expect(kalem(durum({ telegram: telegram({ sohbet: 'gecersiz' }) }), TAMAM, 'telegram-sohbet').hal).toBe('hatali');
    expect(kalem(durum(), TAMAM, 'telegram-sohbet').adim).toBeNull();
  });

  it('PIN: var bağlı, yok eksik', () => {
    expect(kalem(durum(), TAMAM, 'telegram-pin').hal).toBe('bagli');
    const yok = kalem(durum({ telegram: telegram({ pin: 'yok' }) }), TAMAM, 'telegram-pin');
    expect(yok.hal).toBe('eksik');
    expect(yok.adim).toEqual({ metin: 'PIN belirlemeye git', hedefId: 'baglanti-telegram-pin' });
  });

  it('dinleme: dinliyor/hatalı/kapalı ve yapılandırma kapalıysa kapalı', () => {
    expect(kalem(durum(), TAMAM, 'telegram-dinleme').hal).toBe('bagli');
    expect(kalem(durum({ telegram: telegram({ dinleme: 'hatali' }) }), TAMAM, 'telegram-dinleme').hal).toBe('hatali');
    expect(kalem(durum({ telegram: telegram({ dinleme: 'kapali' }) }), TAMAM, 'telegram-dinleme').hal).toBe('eksik');
    const k = kalem(durum({ telegram: telegram({ yapilandirma: 'eksik', dinleme: 'kapali' }) }), TAMAM, 'telegram-dinleme');
    expect(k.hal).toBe('kapali');
    expect(k.ayrinti).toBe(YAPILANDIRMA_IPUCU.eksik);
  });
});

describe('Coolify, Takvim, Showcase kalemleri', () => {
  const panel = (okuma: 'var' | 'yok' | 'gecersiz') => ({ panelId: 'meanval', kurumId: 'meanval', okuma, yazma: 'yok' as const });

  it('panel başına yalnız okuma kalemi; yazma kalem değil', () => {
    const d = durum({ coolify: [panel('yok')] });
    const k = hazirlikKalemleri(d, TAMAM).filter((x) => x.grup === 'sunucular');
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ ad: 'meanval okuma', hal: 'eksik', adim: { metin: 'Okuma anahtarı ekle', hedefId: 'baglanti-coolify-meanval-okuma' } });
    expect(kalem(durum({ coolify: [panel('var')] }), TAMAM, 'coolify-meanval-okuma').hal).toBe('bagli');
    expect(kalem(durum({ coolify: [panel('gecersiz')] }), TAMAM, 'coolify-meanval-okuma').hal).toBe('hatali');
  });

  it('takvim durumları', () => {
    const d = durum();
    expect(kalem(d, { durum: 'kapali' }, 'takvim').hal).toBe('kapali');
    expect(kalem(d, { durum: 'kasa_kilitli' }, 'takvim').hal).toBe('hatali');
    expect(kalem(d, { durum: 'hata' }, 'takvim').hal).toBe('bilinmiyor');
    expect(kalem(d, { durum: 'yukleniyor' }, 'takvim').hal).toBe('bilinmiyor');
    expect(kalem(d, TAMAM, 'takvim').hal).toBe('bagli');
    const google = (durumu: 'bagli' | 'yeniden_baglan'): TakvimOzeti => ({
      durum: 'tamam', veri: takvimListe({ google: { istemci: 'hazir', akis: 'yok', baglantilar: [{ id: 'g1', durum: durumu, yazma: true }] } }),
    });
    expect(kalem(d, google('bagli'), 'takvim').hal).toBe('bagli');
    expect(kalem(d, google('yeniden_baglan'), 'takvim').hal).toBe('hatali');
    const karma: TakvimOzeti = {
      durum: 'tamam',
      veri: takvimListe({ google: { istemci: 'hazir', akis: 'yok', baglantilar: [{ id: 'g1', durum: 'bagli', yazma: true }, { id: 'g2', durum: 'yeniden_baglan', yazma: true }] } }),
    };
    const k = kalem(d, karma, 'takvim');
    expect(k.hal).toBe('hatali');
    expect(siradakiAdimlar([k])).toHaveLength(1);
    const eksik = kalem(d, { durum: 'tamam', veri: takvimListe() }, 'takvim');
    expect(eksik.hal).toBe('eksik');
    expect(eksik.adim).toEqual({ metin: 'Kişisel sekmesinde aç', sekme: 'kisisel' });
  });

  it('showcase: Keychain hatası "yok" değil, hatalı', () => {
    const k = kalem(durum({ showcase: { hedef: 'var', okuma: 'okunamadi', yazma: 'var' } }), TAMAM, 'showcase');
    expect(k.hal).toBe('hatali');
    expect(k.adim).toBeNull();
  });

  it('showcase: alan yok, hedef yok, okuma yok, okuma var', () => {
    const govde = durum();
    delete govde.showcase;
    expect(kalem(govde, TAMAM, 'showcase').hal).toBe('bilinmiyor');
    expect(kalem(durum({ showcase: { hedef: 'yok', okuma: 'yok', yazma: 'yok' } }), TAMAM, 'showcase').hal).toBe('kapali');
    const eksik = kalem(durum({ showcase: { hedef: 'var', okuma: 'yok', yazma: 'var' } }), TAMAM, 'showcase');
    expect(eksik.hal).toBe('eksik');
    expect(eksik.adim?.hedefId).toBe('baglanti-showcase-okuma');
    expect(kalem(durum({ showcase: { hedef: 'var', okuma: 'var', yazma: 'yok' } }), TAMAM, 'showcase').hal).toBe('bagli');
  });
});

describe('oran ve sıradaki adımlar', () => {
  it('kapalı paydaya girmez, bilinmiyor girer ama hazır sayılmaz', () => {
    const mk = (hal: HazirlikKalemi['hal']): HazirlikKalemi => ({ id: hal, grup: 'diger', ad: hal, hal, ayrinti: '', adim: null });
    expect(hazirlikOrani([mk('bagli'), mk('eksik'), mk('hatali'), mk('kapali'), mk('bilinmiyor')])).toEqual({ hazir: 1, toplam: 4 });
    expect(hazirlikOrani([mk('bagli'), mk('bilinmiyor')])).toEqual({ hazir: 1, toplam: 2 });
    expect(hazirlikOrani([mk('kapali')])).toEqual({ hazir: 0, toplam: 0 });
  });

  it('tam hazır sistemde oran dolu, adım yok', () => {
    const k = hazirlikKalemleri(durum(), TAMAM);
    const o = hazirlikOrani(k);
    expect(o.hazir).toBe(o.toplam);
    expect(siradakiAdimlar(k)).toEqual([]);
  });

  it('hatalı önce, eksik sonra; en çok 4', () => {
    const d = durum({ telegram: telegram({ bot: 'gecersiz', sohbet: 'yok', pin: 'yok' }), coolify: [
      { panelId: 'a', kurumId: 'x', okuma: 'yok', yazma: 'yok' }, { panelId: 'b', kurumId: 'x', okuma: 'yok', yazma: 'yok' },
    ] });
    const adimlar = siradakiAdimlar(hazirlikKalemleri(d, TAMAM));
    expect(adimlar).toHaveLength(4);
    expect(adimlar[0]?.hal).toBe('hatali');
    expect(adimlar.slice(1).every((k) => k.hal === 'eksik')).toBe(true);
  });
});
