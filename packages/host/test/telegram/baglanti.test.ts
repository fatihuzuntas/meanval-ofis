// Telegram bağlantı durumu: Keychain sırları ve gelen getUpdates döngüsünün sağlığı (ağ yok).
import { BildirimPolitikaKabulSonucuSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { politikaMetotlariKaydet } from '../../src/baslat/politika.js';
import { telegramGunlukDurumu, telegramSirDurumu, TelegramDinlemeIzi } from '../../src/telegram/baglanti.js';
import { TelegramGelenDinleyici } from '../../src/telegram/gelen.js';
import type { TelegramIstemci } from '../../src/telegram/istemci.js';
import { jetonCozucuOlustur, bellekJetonDeposuOlustur } from '../../src/telegram/jeton.js';

const BOT = '123456:SAHTE-bot_anahtari';
const AYAR = { sir: 'ofis.telegram.bot', sohbetSir: 'ofis.telegram.sohbet' };

describe('Telegram sır durumu', () => {
  it('bot ya da sohbet sırrı yoksa, bozuksa ya da okunamıyorsa nedeni ayırır', async () => {
    const sirlar = (bot: string | null, sohbet: string | null) => (ad: string) => ad === AYAR.sir ? bot : sohbet;
    expect(await telegramSirDurumu(AYAR, sirlar(BOT, '1001'))).toBe('hazir');
    expect(await telegramSirDurumu(AYAR, sirlar(null, '1001'))).toBe('bot_yok');
    expect(await telegramSirDurumu(AYAR, sirlar('bozuk', '1001'))).toBe('bot_yok');
    expect(await telegramSirDurumu(AYAR, sirlar(BOT, null))).toBe('sohbet_yok');
    expect(await telegramSirDurumu({ sir: AYAR.sir }, sirlar(BOT, '1001'))).toBe('sohbet_yok');
    expect(await telegramSirDurumu(AYAR, () => { throw new Error('Keychain kilitli'); })).toBe('bot_yok');
  });
});

describe('Gelen döngüsü sağlığı', () => {
  it('getUpdates hata verince "hatali", sonra başarınca "dinliyor" olur', async () => {
    let hata = true;
    let cagri = 0;
    const istemci = {
      async getUpdates() {
        cagri += 1;
        await new Promise(coz => setTimeout(coz, 5));
        if (hata) throw new Error('ağ kapalı');
        return [];
      },
    } as unknown as TelegramIstemci;
    const izi = new TelegramDinlemeIzi();
    const d = new TelegramGelenDinleyici({
      istemci, durumDeposu: { sonUpdateIdOku: () => undefined, sonUpdateIdYaz: () => undefined },
      jetonCozucu: jetonCozucuOlustur(bellekJetonDeposuOlustur()), izinliChatId: 1, izinliFromId: 1,
      onEylem: () => undefined, dugmeYaniti: true, simdiFn: () => 42, bekleFn: async () => undefined, hataBeklemeMs: 1,
      onPoll: (sonuc, an) => { if (sonuc === 'basari') izi.basari(); else izi.hata(an); },
    });
    try {
      expect(izi.ozet()).toEqual({ dinleme: 'kapali', sonHata: null });
      izi.acildi();
      await d.baslat();
      await expect.poll(() => izi.ozet()).toEqual({ dinleme: 'hatali', sonHata: 42 });
      hata = false;
      const once = cagri;
      await expect.poll(() => cagri > once + 1 && izi.ozet().dinleme === 'dinliyor').toBe(true);
    } finally {
      await d.durdur();
      izi.kapandi();
    }
    expect(izi.ozet()).toEqual({ dinleme: 'kapali', sonHata: null });
  });
});

describe('Açılış günlüğü', () => {
  it('sır yokken "etkin" demez', async () => {
    expect(await telegramGunlukDurumu({ etkin: true, ...AYAR }, () => null)).toContain('kullanılamıyor (bot sırrı');
    expect(await telegramGunlukDurumu({ etkin: true, ...AYAR }, (ad) => ad === AYAR.sir ? BOT : '1001')).toMatch(/^etkin/);
    expect(await telegramGunlukDurumu(undefined, () => null)).toMatch(/^kapalı/);
  });
});

describe('Politika önizlemesi bağlantı durumunu taşır', () => {
  it('bot sırrı yoksa ve dinleme hatalıysa kart bunu söyler; Mac kartında alan yok', async () => {
    const isleyiciler = new Map<string, (p: unknown) => unknown>();
    let bot: string | null = null;
    politikaMetotlariKaydet({
      sunucu: { metotKaydet: ((ad: string, fn: (p: unknown) => unknown) => { isleyiciler.set(ad, fn); }) as never },
      yazici: {} as never, politika: { izin: () => null } as never,
      kaynak: () => ({ olaylar: ['payment_due'], configHash: 'a'.repeat(64) }) as never,
      etkin: () => ({ telegram: { etkin: true, ...AYAR } }) as never,
      sirOku: (ad) => ad === AYAR.sir ? bot : '1001',
      telegramDinleme: () => ({ dinleme: 'hatali', sonHata: 7 }),
    });
    const onizle = isleyiciler.get('bildirim.politikaKabul')!;
    const tg = BildirimPolitikaKabulSonucuSemasi.parse(await onizle({ kanal: 'telegram', karar: 'onizle' }));
    expect(tg.baglanti).toEqual({ sir: 'bot_yok', dinleme: 'hatali', sonHata: 7 });
    bot = BOT;
    expect(BildirimPolitikaKabulSonucuSemasi.parse(await onizle({ kanal: 'telegram', karar: 'onizle' })).baglanti?.sir).toBe('hazir');
    const mac = BildirimPolitikaKabulSonucuSemasi.parse(await onizle({ kanal: 'mac', karar: 'onizle' }));
    expect(mac.baglanti).toBeUndefined();
  });
});
