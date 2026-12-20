import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSarmalOlustur, TELEGRAM_HEDEF_ID, type FetchSarmal } from '../../src/ag/fetchSarmal.js';
import {
  hatirlatmaMesajiOlustur,
  TelegramApiHatasi,
  TelegramHizSiniriHatasi,
  TelegramIstemci,
} from '../../src/telegram/istemci.js';
import { opakJetonUret } from '../../src/telegram/jeton.js';
import { SahteTelegramSunucusu } from './sahteTelegram.js';

const SAHTE_TOKEN = '123456789:AAH_SAHTE_ISTEMCI_TOKEN_0123456789abcdef';
const KANARYA = 'KANARYA-ILAC-7f3a';

let sunucu: SahteTelegramSunucusu | undefined;

async function kur(ekSecenek?: { enFazla429Deneme?: number; bekleFn?: (ms: number) => Promise<void> }) {
  sunucu = new SahteTelegramSunucusu({ beklenenToken: SAHTE_TOKEN });
  const temelUrl = await sunucu.baslat();
  const fetchSarmal = fetchSarmalOlustur({
    hedefler: [{ id: TELEGRAM_HEDEF_ID, temelUrl, testLoopbackIzni: true }],
  });
  const istemci = new TelegramIstemci({
    fetchSarmal,
    botToken: SAHTE_TOKEN,
    ...(ekSecenek?.enFazla429Deneme !== undefined ? { enFazla429Deneme: ekSecenek.enFazla429Deneme } : {}),
    ...(ekSecenek?.bekleFn !== undefined ? { bekleFn: ekSecenek.bekleFn } : {}),
  });
  return { sunucu, istemci };
}

afterEach(async () => {
  if (sunucu) {
    await sunucu.kapat();
    sunucu = undefined;
  }
});

describe('TelegramIstemci', () => {
  it('sendMessage, editMessageReplyMarkup, answerCallbackQuery ve getUpdates çağrılarını doğru gövdeyle yollar', async () => {
    const { sunucu: s, istemci } = await kur();
    const aldimJeton = opakJetonUret();
    const erteleJeton = opakJetonUret();
    const mesaj = hatirlatmaMesajiOlustur({
      dilim: 'sabah',
      aldimJetonu: aldimJeton,
      erteleJetonu: erteleJeton,
    });

    const giden = await istemci.sendMessage({
      chatId: 4242,
      text: mesaj.text,
      replyMarkup: mesaj.replyMarkup,
    });
    expect(giden.message_id).toBeGreaterThan(0);

    await istemci.editMessageReplyMarkup({ chatId: 4242, messageId: giden.message_id });
    await istemci.answerCallbackQuery({ callbackQueryId: 'cb-1', text: 'Kaydedildi' });

    s.guncellemeEkle({
      update_id: 10,
      callback_query: {
        id: 'cb-1',
        from: { id: 99 },
        message: { message_id: giden.message_id, chat: { id: 4242, type: 'private' } },
        data: aldimJeton,
      },
    });
    const guncellemeler = await istemci.getUpdates({
      offset: 10,
      timeout: 0,
      allowedUpdates: ['callback_query'],
    });
    expect(guncellemeler).toHaveLength(1);
    expect(guncellemeler[0]?.update_id).toBe(10);

    // Giden isteklerde yalnız izinli alanlar var; kanarya hiç yok.
    const sendIstek = s.istekler.find(i => i.botYontemi === 'sendMessage');
    expect(sendIstek?.govde).toEqual({
      chat_id: 4242,
      text: 'Hatırlatma · Sabah',
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Aldım', callback_data: aldimJeton },
            { text: 'Ertele', callback_data: erteleJeton },
          ],
        ],
      },
    });
    const editIstek = s.istekler.find(i => i.botYontemi === 'editMessageReplyMarkup');
    expect(editIstek?.govde).toEqual({
      chat_id: 4242,
      message_id: giden.message_id,
      reply_markup: { inline_keyboard: [] },
    });
    for (const istek of s.istekler) {
      expect(istek.hamGovde).not.toContain(KANARYA);
    }

    // Kayıt modunda dilim etiketi de düşer.
    const kayitMesaji = hatirlatmaMesajiOlustur({
      dilim: 'sabah',
      kayitModu: true,
      aldimJetonu: aldimJeton,
      erteleJetonu: erteleJeton,
    });
    expect(kayitMesaji.text).toBe('Hatırlatma');
  });

  it('deleteMessage yalnız chat_id ve message_id gövdesini yollar', async () => {
    const { sunucu: s, istemci } = await kur();
    expect(await istemci.deleteMessage({ chatId: 4242, messageId: 77 })).toBe(true);
    const istek = s.istekler.find(i => i.botYontemi === 'deleteMessage');
    expect(istek?.yontem).toBe('POST');
    expect(istek?.govde).toEqual({ chat_id: 4242, message_id: 77 });
  });

  it('429 retry_after değerine uyar ve ardından isteği başarıyla tamamlar', async () => {
    const beklemeler: number[] = [];
    const { sunucu: s, istemci } = await kur({
      bekleFn: async ms => {
        beklemeler.push(ms);
      },
    });

    s.hizSiniriEkle({ yontem: 'sendMessage', retryAfterSn: 3 });
    s.hizSiniriEkle({ yontem: 'sendMessage', retryAfterSn: 2, yalnizBaslik: true });

    const yanit = await istemci.sendMessage({ chatId: 4242, text: 'Hatırlatma · Akşam' });
    expect(yanit.message_id).toBeGreaterThan(0);
    expect(beklemeler).toEqual([3000, 2000]);
    expect(s.istekler.filter(i => i.botYontemi === 'sendMessage')).toHaveLength(3);
  });

  it('429 deneme sınırı aşılınca TelegramHizSiniriHatasi fırlatır ve bot token gizli kalır', async () => {
    const bekleSpy = vi.fn(async () => undefined);
    const { sunucu: s, istemci } = await kur({ enFazla429Deneme: 1, bekleFn: bekleSpy });
    s.hizSiniriEkle({ yontem: 'getUpdates', retryAfterSn: 4 });
    s.hizSiniriEkle({ yontem: 'getUpdates', retryAfterSn: 5 });

    let yakalanan: Error | undefined;
    try {
      await istemci.getUpdates({ timeout: 0 });
    } catch (hata) {
      yakalanan = hata as Error;
    }

    expect(yakalanan).toBeInstanceOf(TelegramHizSiniriHatasi);
    expect((yakalanan as TelegramHizSiniriHatasi).retryAfterSn).toBe(5);
    expect(bekleSpy).toHaveBeenCalledWith(4000, undefined);
    expect(yakalanan?.message).not.toContain(SAHTE_TOKEN);
  });

  it('HTTP/API hatalarında ve kapalı sunucuda bot token hiçbir hata mesajında görünmez', async () => {
    const { sunucu: s, istemci } = await kur();
    s.hataEkle({
      yontem: 'sendMessage',
      httpDurum: 500,
      aciklama: `Sunucu hatası /bot${SAHTE_TOKEN}/sendMessage (${SAHTE_TOKEN})`,
    });

    let apiHatasi: Error | undefined;
    try {
      await istemci.sendMessage({ chatId: 1, text: 'Hatırlatma' });
    } catch (hata) {
      apiHatasi = hata as Error;
    }
    expect(apiHatasi).toBeInstanceOf(TelegramApiHatasi);
    expect(apiHatasi?.message).not.toContain(SAHTE_TOKEN);

    await s.kapat();
    sunucu = undefined;

    let agHatasi: Error | undefined;
    try {
      await istemci.getUpdates({ timeout: 0 });
    } catch (hata) {
      agHatasi = hata as Error;
    }
    expect(agHatasi).toBeInstanceOf(Error);
    expect(agHatasi?.message).not.toContain(SAHTE_TOKEN);
  });

  it('retry_after üst sınırı aşarsa beklemeden TelegramHizSiniriHatasi fırlatır (outbox yeniden planlar)', async () => {
    const bekleSpy = vi.fn(async () => undefined);
    const { sunucu: s, istemci } = await kur({ bekleFn: bekleSpy });
    s.hizSiniriEkle({ yontem: 'sendMessage', retryAfterSn: 3600 });

    await expect(istemci.sendMessage({ chatId: 1, text: 'Hatırlatma' })).rejects.toMatchObject({
      name: 'TelegramHizSiniriHatasi',
      retryAfterSn: 3600,
    });
    expect(bekleSpy).not.toHaveBeenCalled();
    expect(s.istekler.filter(i => i.botYontemi === 'sendMessage')).toHaveLength(1);
  });

  it('her çağrıya zaman aşımı verir: getUpdates (timeout+15) sn, diğerleri sabit üst sınır', async () => {
    const zamanAsimlari: Record<string, number | undefined> = {};
    const sahteSarmal = {
      hedefTemelUrl: () => 'https://api.telegram.org',
      cagir: async (url: string, sec: { zamanAsimiMs?: number }) => {
        zamanAsimlari[url.split('/').pop() ?? ''] = sec.zamanAsimiMs;
        return new Response(JSON.stringify({ ok: true, result: url.endsWith('getUpdates') ? [] : true }), { status: 200 });
      },
    } as unknown as FetchSarmal;
    const istemci = new TelegramIstemci({ fetchSarmal: sahteSarmal, botToken: SAHTE_TOKEN });

    await istemci.getUpdates({ timeout: 25 });
    await istemci.getUpdates({ timeout: 0 });
    await istemci.answerCallbackQuery({ callbackQueryId: 'cb' });
    expect(zamanAsimlari['getUpdates']).toBe(0 + 15_000); // son çağrı timeout=0
    expect(zamanAsimlari['answerCallbackQuery']).toBe(20_000);
  });

  it('askıda kalan sendMessage zaman aşımında reddedilir (süresiz beklemez)', async () => {
    const asili = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_coz, reddet) => {
          init?.signal?.addEventListener('abort', () => reddet(new Error('zaman aşımı')), { once: true });
        }),
    );
    const istemci = new TelegramIstemci({
      fetchSarmal: fetchSarmalOlustur({ fetchFn: asili }),
      botToken: SAHTE_TOKEN,
      sabitZamanAsimiMs: 30,
    });
    await expect(istemci.sendMessage({ chatId: 1, text: 'Hatırlatma' })).rejects.toMatchObject({ kod: 'ISTEK_HATASI' });
  });

  it('hatirlatmaMesajiOlustur geçersiz dilimi ve opak olmayan jetonu reddeder', () => {
    const j = opakJetonUret();
    const kotuDilim = { dilim: 'yok' as never, aldimJetonu: j, erteleJetonu: j };
    expect(() => hatirlatmaMesajiOlustur(kotuDilim)).toThrow(RangeError);
    expect(() => hatirlatmaMesajiOlustur({ dilim: 'sabah', aldimJetonu: 'fire-123', erteleJetonu: j })).toThrow(RangeError);
    expect(() => hatirlatmaMesajiOlustur({ dilim: 'sabah', aldimJetonu: j, erteleJetonu: 'ilac: KANARYA' })).toThrow(RangeError);
    expect(() => hatirlatmaMesajiOlustur({ dilim: 'toString' as never, aldimJetonu: j, erteleJetonu: j })).toThrow(RangeError);
  });
});
