import { describe, expect, it } from 'vitest';
import { ucAnahtariUret, vapidAnahtarUret } from '@ofis/mobil-protokol';
import { ayarOku, AyarHatasi, soruSaglayiciSec, VARSAYILAN_PUSH_KOKLERI } from '../src/ayar.js';
import { logcuOlustur } from '../src/log.js';
import { soruIstemcisiKur } from '../src/sunucu.js';

describe('ayarOku', () => {
  it('boş ortamda varsayılanlar; soru ve push kapalı, Mac anahtarı yok', () => {
    const a = ayarOku({});
    expect(a).toMatchObject({
      port: 8787,
      adres: '127.0.0.1',
      veriDizini: './veri',
      macAnahtari: null,
      genelUrl: null,
      vapid: null,
      soruSaglayici: null,
      anthropicAnahtari: null,
      geminiAnahtari: null,
      soruModel: 'claude-sonnet-5-5',
      gunlukTokenTavani: 100_000,
      soruCiktiTavani: 1024,
      soruSaatlik: 30,
      saatDilimi: 'Europe/Istanbul',
      zarfEnBuyuk: 524_288,
      kuyrukEnCok: 1000,
      guvenilirVekil: 0,
      gelistirme: false,
    });
    expect(a.pushIzinliKokler).toEqual([...VARSAYILAN_PUSH_KOKLERI]);
    expect(a.pwaDizini).toMatch(/apps[/\\]cep[/\\]dist$/);
  });

  it('geçerli değerler ayrıştırılır; boş dizgeler varsayılan sayılır', async () => {
    const mac = await ucAnahtariUret('Ed25519');
    const vapid = await vapidAnahtarUret();
    const a = ayarOku({
      ROLE_PORT: '9000',
      ROLE_ADRES: '0.0.0.0',
      ROLE_MAC_ANAHTARI: mac.acik,
      ROLE_GENEL_URL: 'https://cep.ornek.example/',
      ROLE_VAPID_ACIK: vapid.acik,
      ROLE_VAPID_GIZLI: vapid.gizliD,
      ROLE_VAPID_KONU: 'mailto:kullanici@example.invalid',
      ROLE_ANTHROPIC_API_KEY: 'sk-test',
      ROLE_PUSH_IZINLI_KOKLER: 'https://fcm.googleapis.com, *.notify.windows.com',
      ROLE_GELISTIRME: '1',
      ROLE_SORU_SAATLIK: '',
      ROLE_GUVENILIR_VEKIL: '1',
    });
    expect(a.port).toBe(9000);
    expect(a.macAnahtari).toBe(mac.acik);
    expect(a.genelUrl).toBe('https://cep.ornek.example');
    expect(a.vapid).toEqual({ acik: vapid.acik, gizliD: vapid.gizliD, konu: 'mailto:kullanici@example.invalid' });
    expect(a.pushIzinliKokler).toEqual(['https://fcm.googleapis.com', '*.notify.windows.com']);
    expect(a.gelistirme).toBe(true);
    expect(a.soruSaatlik).toBe(30);
    expect(a.guvenilirVekil).toBe(1);
  });

  it('geçersiz değerler anlamlı hata verir ve sırrı mesaja koymaz', () => {
    const hata = (ortam: Record<string, string>): string => {
      try {
        ayarOku(ortam);
        return 'yok';
      } catch (h) {
        expect(h).toBeInstanceOf(AyarHatasi);
        return (h as Error).message;
      }
    };
    expect(hata({ ROLE_PORT: 'abc' })).toContain('ROLE_PORT');
    expect(hata({ ROLE_PORT: '70000' })).toContain('ROLE_PORT');
    expect(hata({ ROLE_MAC_ANAHTARI: 'kisa-gizli-deger' })).toContain('ROLE_MAC_ANAHTARI');
    expect(hata({ ROLE_MAC_ANAHTARI: 'kisa-gizli-deger' })).not.toContain('kisa-gizli-deger');
    expect(hata({ ROLE_VAPID_ACIK: 'x' })).toContain('ROLE_VAPID_ACIK');
    expect(hata({ ROLE_VAPID_KONU: 'mailto:a@b.c' })).toContain('birlikte');
    expect(hata({ ROLE_SAAT_DILIMI: 'Mars/Olympus' })).toContain('ROLE_SAAT_DILIMI');
    expect(hata({ ROLE_PUSH_IZINLI_KOKLER: 'ftp://x' })).toContain('ROLE_PUSH_IZINLI_KOKLER');
    expect(hata({ ROLE_GELISTIRME: 'evet' })).toContain('ROLE_GELISTIRME');
    expect(hata({ ROLE_GENEL_URL: 'bozuk' })).toContain('ROLE_GENEL_URL');
    expect(hata({ ROLE_GUVENILIR_VEKIL: '9' })).toContain('ROLE_GUVENILIR_VEKIL');
  });
});

describe('logcu', () => {
  it('yalnız izinli alanları yazar, kimliği kısaltır', () => {
    const satirlar: string[] = [];
    const log = logcuOlustur((s) => satirlar.push(s), () => 42);
    const ham = { kimlik: 'ABCDEFGHIJKLMNOPQRSTUV', yon: 'tm', sinif: 'is', boyut: 10, kod: 'alindi', metin: 'gizli' };
    log('zarf.alindi', ham as never);
    log('Bozuk Olay!', { kod: 'İçerik içeren kod' });
    expect(JSON.parse(satirlar[0] ?? '')).toEqual({ zaman: 42, olay: 'zarf.alindi', kimlik: 'ABCDEFGH', yon: 'tm', boyut: 10, kod: 'alindi' });
    expect(JSON.parse(satirlar[1] ?? '')).toEqual({ zaman: 42, olay: 'gecersiz_olay' });
  });
});

describe('soru sağlayıcı seçimi', () => {
  it('açık seçim kazanır; anahtarı yoksa soru kapalı', () => {
    const a = ayarOku({ ROLE_SORU_SAGLAYICI: 'gemini', ROLE_ANTHROPIC_API_KEY: 'sk-a' });
    expect(a.soruSaglayici).toBe('gemini');
    expect(a.geminiAnahtari).toBeNull();
    expect(a.soruModel).toBe('gemini-3.8-flash');
    expect(soruIstemcisiKur(a)).toBeNull();
    const b = ayarOku({ ROLE_SORU_SAGLAYICI: 'anthropic', ROLE_GEMINI_API_KEY: 'g-1', ROLE_ANTHROPIC_API_KEY: 'sk-a' });
    expect(b.soruSaglayici).toBe('anthropic');
    expect(b.soruModel).toBe('claude-sonnet-5-5');
    expect(soruIstemcisiKur(b)).not.toBeNull();
  });

  it('seçim yoksa önce Gemini, sonra Anthropic anahtarı; hiçbiri yoksa kapalı', () => {
    const iki = ayarOku({ ROLE_GEMINI_API_KEY: 'g-1', ROLE_ANTHROPIC_API_KEY: 'sk-a' });
    expect(iki).toMatchObject({ soruSaglayici: 'gemini', geminiAnahtari: 'g-1', anthropicAnahtari: 'sk-a', soruModel: 'gemini-3.8-flash' });
    expect(ayarOku({ ROLE_ANTHROPIC_API_KEY: 'sk-a' })).toMatchObject({ soruSaglayici: 'anthropic', soruModel: 'claude-sonnet-5-5' });
    const bos = ayarOku({ ROLE_GEMINI_API_KEY: '' });
    expect(bos.soruSaglayici).toBeNull();
    expect(soruIstemcisiKur(bos)).toBeNull();
    expect(soruSaglayiciSec({})).toBeNull();
  });

  it('ROLE_SORU_MODEL varsayılanı ezer; geçersiz sağlayıcı hata verir', () => {
    expect(ayarOku({ ROLE_GEMINI_API_KEY: 'g-1', ROLE_SORU_MODEL: 'gemini-3.1-pro' }).soruModel).toBe('gemini-3.1-pro');
    expect(() => ayarOku({ ROLE_SORU_SAGLAYICI: 'openai' })).toThrow(/ROLE_SORU_SAGLAYICI/);
  });

  it('enjekte istemci yalnız seçilen sağlayıcının anahtarı varken kullanılır', () => {
    const sahte = { akis: () => Promise.reject(new Error('çağrılmamalı')) };
    const temel = { anthropicAnahtari: null, geminiAnahtari: 'g-1' };
    expect(soruIstemcisiKur({ ...temel, soruSaglayici: 'gemini' }, { soruIstemcisi: sahte })).toBe(sahte);
    expect(soruIstemcisiKur({ ...temel, soruSaglayici: 'anthropic' }, { soruIstemcisi: sahte })).toBeNull();
    expect(soruIstemcisiKur({ ...temel, soruSaglayici: null }, { soruIstemcisi: sahte })).toBeNull();
  });
});
