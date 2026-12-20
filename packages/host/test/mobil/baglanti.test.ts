import { afterEach, describe, expect, it } from 'vitest';
import { kimlikUret, NABIZ_ARALIGI_MS, WS_KAPANIS } from '@ofis/mobil-protokol';
import { wsAc, wsUrlHazirla, WsSarmalHatasi } from '../../src/ag/wsSarmal.js';
import { akit, kopruTestKur, ROLE_URL, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu;
afterEach(() => { t.kopru.baglanti.kapat(); t.db.kapat(); });

describe('wsSarmal', () => {
  it('yalnız izinli kökü wss/ws URL’sine çevirir; loopback dışında http reddedilir', () => {
    t = kopruTestKur();
    expect(wsUrlHazirla(ROLE_URL, ROLE_URL)).toBe('wss://role.ornek.test/v1/ws');
    expect(wsUrlHazirla('http://127.0.0.1:8787', 'http://127.0.0.1:8787')).toBe('ws://127.0.0.1:8787/v1/ws');
    expect(() => wsUrlHazirla('http://role.ornek.test', 'http://role.ornek.test')).toThrow(WsSarmalHatasi);
    expect(() => wsUrlHazirla('https://kotu.ornek.test', ROLE_URL)).toThrow(/izinli kök/);
    expect(() => wsUrlHazirla('https://kul:sifre@role.ornek.test', ROLE_URL)).toThrow(WsSarmalHatasi);
    const urller: string[] = [];
    const olaylar = { acildi: () => undefined, mesaj: () => undefined, kapandi: () => undefined, hata: () => undefined };
    expect(() => wsAc('https://baska.test', { izinliKok: ROLE_URL, olaylar, fabrika: (u) => { urller.push(u); return { gonder: () => true, kapat: () => undefined }; } }))
      .toThrow(WsSarmalHatasi);
    expect(urller).toEqual([]);
  });
});

describe('röle bağlantısı', () => {
  it('mobil kapalıyken hiçbir bağlantı açılmaz (sıfır ağ)', async () => {
    t = kopruTestKur({ yaml: { mobil: { etkin: false, roleUrl: ROLE_URL } } });
    await t.hazirla();
    await t.kopru.tik({ simdi: t.zaman.simdi, acilis: true, uykudanDondu: false });
    await akit(10);
    expect(t.role.baglantiSayisi).toBe(0);
    expect(t.kopru.baglanti.durum).toBe('kapali');
    expect(t.yayinci.aboneSayisi).toBe(0);
  });

  it('anahtar yoksa bağlanmaz (anahtar_yok)', async () => {
    t = kopruTestKur();
    await t.kopru.tik({ simdi: t.zaman.simdi, acilis: true, uykudanDondu: false });
    await akit(10);
    expect(t.kopru.baglanti.durum).toBe('anahtar_yok');
    expect(t.role.baglantiSayisi).toBe(0);
  });

  it('el sıkışma: merhaba → meydan → Ed25519 kanıt → hazır → canlı; yanlış anahtar 4401 ile reddedilir', async () => {
    t = kopruTestKur();
    await t.hazirla();
    await t.baglan();
    expect(t.kopru.baglanti.durum).toBe('canli');
    expect(t.role.turler().slice(0, 2)).toEqual(['merhaba', 'kanit']);
    expect(t.role.turler()).toContain('bekleyenler');
    // Yanlış Mac anahtarı tanıtılmış röle: kanıt doğrulanmaz, 4401 → bekliyor.
    t.role.macEd = 'A'.repeat(43);
    t.role.kapat(1006);
    await akit(5);
    expect(t.kopru.baglanti.durum).toBe('bekliyor');
    await t.zaman.ilerle(1000);
    for (let i = 0; i < 200 && !t.log.mock.calls.some((c) => String(c[0]).includes('doğrulayamadı')); i++) await akit(2);
    expect(t.role.baglantiSayisi).toBe(2);
    expect(t.kopru.baglanti.durum).toBe('bekliyor');
    expect(t.log.mock.calls.map((c) => String(c[0]))).toContain('mobil köprü: röle Mac anahtarını doğrulayamadı');
  });

  it('kopunca geri çekilmeyle yeniden bağlanır; uykudan dönüşte beklemeden bağlanır', async () => {
    t = kopruTestKur();
    await t.hazirla();
    await t.baglan();
    t.role.kapat(1006);
    await akit(5);
    expect(t.kopru.baglanti.durum).toBe('bekliyor');
    // rastgele 0.5 → ilk deneme 1 sn
    await t.zaman.ilerle(999);
    expect(t.role.baglantiSayisi).toBe(1);
    await t.zaman.ilerle(1);
    for (let i = 0; i < 200 && t.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    expect(t.role.baglantiSayisi).toBe(2);
    expect(t.kopru.baglanti.durum).toBe('canli');
    // Başka oturum (4409) → 60 sn bekleme; uykudan dönüş hemen bağlar.
    t.role.kapat(WS_KAPANIS.baskaOturum);
    await akit(5);
    expect(t.kopru.baglanti.durum).toBe('bekliyor');
    await t.kopru.tik({ simdi: t.zaman.simdi, acilis: false, uykudanDondu: true });
    for (let i = 0; i < 200 && t.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    expect(t.role.baglantiSayisi).toBe(3);
    expect(t.kopru.baglanti.durum).toBe('canli');
  });

  it('iki yanıtsız nabızda bağlantıyı düşürüp yeniden bağlanır', async () => {
    t = kopruTestKur();
    await t.hazirla();
    await t.baglan();
    t.role.nabizYanitla = false;
    await t.zaman.ilerle(NABIZ_ARALIGI_MS + 10_000);
    expect(t.kopru.baglanti.durum).toBe('canli');
    await t.zaman.ilerle(NABIZ_ARALIGI_MS);
    await akit(5);
    expect(t.role.kapanislar.length).toBeGreaterThan(0);
    expect(['bekliyor', 'baglaniyor', 'dogrulaniyor']).toContain(t.kopru.baglanti.durum);
    t.role.nabizYanitla = true;
    await t.zaman.ilerle(2000);
    for (let i = 0; i < 200 && t.kopru.baglanti.durum !== 'canli'; i++) await akit(2);
    expect(t.kopru.baglanti.durum).toBe('canli');
    expect(t.role.baglantiSayisi).toBe(2);
  });

  it('nabız yanıtı gecikse de arada gelen çerçeve bağlantıyı canlı tutar (büyük uyanış sayfası)', async () => {
    t = kopruTestKur();
    const { tel, macX } = await t.hazirla();
    await t.baglan();
    t.role.nabizYanitla = false;
    for (let i = 0; i < 3; i++) {
      await t.zaman.ilerle(NABIZ_ARALIGI_MS + 10_000);
      t.role.tmEkle(await tel.zarf({ tur: 'esitle.iste', islemId: kimlikUret(), neler: ['gorev'] }, macX, t.zaman.simdi));
      await akit(10);
    }
    expect(t.role.kapanislar).toHaveLength(0);
    expect(t.kopru.baglanti.durum).toBe('canli');
  });

  it('yapılandırma kaldırılınca bağlantı kapanır', async () => {
    t = kopruTestKur();
    await t.hazirla();
    await t.baglan();
    t.yamlYaz({ ...t.yaml, mobil: { etkin: false, roleUrl: ROLE_URL } });
    await t.kopru.tik({ simdi: t.zaman.simdi, acilis: false, uykudanDondu: false });
    await akit(5);
    expect(t.kopru.baglanti.durum).toBe('kapali');
    expect(t.role.kapanislar).toContain(1000);
    expect(t.yayinci.aboneSayisi).toBe(0);
  });
});
