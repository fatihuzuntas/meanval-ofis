// M13-1 kabul (plan §21.4): yanlış chat/from, replay, eski/downtime komutu ve komut enjeksiyonu
// fixture'ları yürütme yapmaz. Sahte istemci, ağ yok, sağlayıcı yok.
import { describe, expect, it, vi } from 'vitest';
import { TelegramGelenDinleyici, type TelegramDurumDeposu } from '../../src/telegram/gelen.js';
import type { GetUpdatesIstek, TelegramGuncelleme, TelegramIstemci, TelegramMesaj } from '../../src/telegram/istemci.js';
import { bellekJetonDeposuOlustur, jetonCozucuOlustur } from '../../src/telegram/jeton.js';
import { komutAyristir, TelegramKomutIsleyici, type UzaktanCalistirSonucu } from '../../src/telegram/komut.js';

const CHAT = 1001;
const SIMDI = 1_800_000_000_000;
const SN = Math.floor(SIMDI / 1000);

function mesaj(metin: string, ek: Partial<TelegramMesaj> & { fromId?: number; isBot?: boolean } = {}): TelegramMesaj {
  const { fromId, isBot, ...kalan } = ek;
  return {
    message_id: 7, chat: { id: CHAT, type: 'private' }, date: SN, text: metin,
    from: { id: fromId ?? CHAT, ...(isBot ? { is_bot: true } : {}) }, ...kalan,
  };
}

function isleyiciKur(ek: { simdi?: () => number; calistirSonucu?: UzaktanCalistirSonucu } = {}) {
  const calistir = vi.fn(async (): Promise<UzaktanCalistirSonucu> => ek.calistirSonucu ?? 'baslatildi');
  const durumMetni = vi.fn(() => 'Ofis durumu (09:00)\nÇalışan: 0');
  const yanitlar: string[] = [];
  const retler: string[] = [];
  const i = new TelegramKomutIsleyici({
    izinliChatId: CHAT, izinliFromId: CHAT, durumMetni, calistir,
    yanitla: async (_c, m) => { yanitlar.push(m); },
    simdiFn: ek.simdi ?? (() => SIMDI), onReddedilen: (n) => retler.push(n),
  });
  return { i, calistir, durumMetni, yanitlar, retler };
}

describe('M13-1 komut ayrıştırma', () => {
  it('yalnız /durum ve /çalıştır <kimlik> kabul eder; argüman/yol/URL/enjeksiyon geçersizdir', () => {
    expect(komutAyristir('/durum')).toEqual({ tur: 'durum' });
    expect(komutAyristir('/durum@ofis_bot')).toEqual({ tur: 'durum' });
    expect(komutAyristir('/çalıştır siralama-programi')).toEqual({ tur: 'calistir', projeId: 'siralama-programi' });
    expect(komutAyristir('/calistir web')).toEqual({ tur: 'calistir', projeId: 'web' });
    expect(komutAyristir('merhaba')).toEqual({ tur: 'komut_degil' });
    for (const kotu of [
      '/durum ayrinti', '/çalıştır', '/çalıştır web dev', '/çalıştır web; rm -rf ~', '/çalıştır $(id)',
      '/çalıştır ../etc', '/çalıştır /Users/ornek/x', '/çalıştır https://ornek.com', '/çalıştır web\n/durum',
      '/çalıştır web‮', '/çalıştır  web', '/çalıştır -rf', '/çalıştır web`id`', '/sil web', '/çalıştır web|sh',
      `/çalıştır ${'a'.repeat(300)}`,
    ]) {
      expect(komutAyristir(kotu).tur, kotu).toBe('gecersiz');
    }
  });
});

describe('M13-1 komut işleyici', () => {
  it('yanlış chat, yanlış from, grup, bot ve kanal adına gelen mesaj yürütmez ve yanıt almaz', async () => {
    const { i, calistir, durumMetni, yanitlar, retler } = isleyiciKur();
    const fixturelar: TelegramMesaj[] = [
      { ...mesaj('/çalıştır web'), chat: { id: 999, type: 'private' } },
      mesaj('/çalıştır web', { fromId: 555 }),
      { ...mesaj('/çalıştır web'), chat: { id: CHAT, type: 'group' } },
      { ...mesaj('/çalıştır web'), chat: { id: CHAT } },
      mesaj('/çalıştır web', { isBot: true }),
      Object.fromEntries(Object.entries(mesaj('/durum')).filter(([a]) => a !== 'from')) as unknown as TelegramMesaj,
    ];
    for (const m of fixturelar) expect((await i.isle(m, 1, false)).yurutuldu).toBe(false);
    expect(calistir).not.toHaveBeenCalled();
    expect(durumMetni).not.toHaveBeenCalled();
    expect(yanitlar).toEqual([]);
    expect(retler.every(r => r === 'yetkisiz')).toBe(true);
  });

  it('yönlendirilmiş ya da bot aracılı komut, enjeksiyon ve bilinmeyen komut yürütülmez', async () => {
    const { i, calistir } = isleyiciKur();
    expect((await i.isle(mesaj('/çalıştır web', { forward_origin: { type: 'user' } }), 1, false)).neden).toBe('iletilmis');
    expect((await i.isle(mesaj('/çalıştır web', { via_bot: { id: 1 } }), 2, false)).neden).toBe('iletilmis');
    expect((await i.isle(mesaj('/çalıştır web && curl x'), 3, false)).neden).toBe('gecersiz_komut');
    expect((await i.isle(mesaj('/deploy web'), 4, false)).neden).toBe('gecersiz_komut');
    expect(calistir).not.toHaveBeenCalled();
  });

  it('TTL (120 sn) dışındaki, ileri tarihli ve uyanış boşaltmasındaki /çalıştır yürütülmez', async () => {
    const { i, calistir, durumMetni } = isleyiciKur();
    expect((await i.isle(mesaj('/çalıştır web', { date: SN - 121 }), 1, false)).neden).toBe('eski');
    expect((await i.isle(mesaj('/durum', { date: SN - 500 }), 2, false)).neden).toBe('eski');
    expect((await i.isle(mesaj('/çalıştır web', { date: SN + 600 }), 3, false)).neden).toBe('ileri_tarih');
    expect((await i.isle(mesaj('/çalıştır web'), 4, true)).neden).toBe('kapaliyken_geldi');
    expect(calistir).not.toHaveBeenCalled();
    expect(durumMetni).not.toHaveBeenCalled();
  });

  it('host kapalıyken (başlangıçtan önce) gönderilmiş /çalıştır TTL içinde olsa da yürütülmez', async () => {
    let simdi = SIMDI;
    const { i, calistir } = isleyiciKur({ simdi: () => simdi });
    simdi = SIMDI + 60_000;
    i.baslangicIsaretle();
    const sonuc = await i.isle(mesaj('/çalıştır web', { date: SN + 10 }), 1, false);
    expect(sonuc.neden).toBe('kapaliyken_geldi');
    expect(calistir).not.toHaveBeenCalled();
  });

  it('kişi başı hız sınırı aşılınca yürütme durur', async () => {
    const { i, durumMetni, retler } = isleyiciKur();
    for (let n = 0; n < 7; n++) await i.isle(mesaj('/durum'), n, false);
    expect(durumMetni).toHaveBeenCalledTimes(5);
    expect(retler.filter(r => r === 'hiz_siniri')).toHaveLength(2);
  });

  it('/durum şablonla yanıtlanır; /çalıştır yalnız proje kimliğiyle çağrılır', async () => {
    const { i, calistir, yanitlar } = isleyiciKur();
    expect(await i.isle(mesaj('/durum'), 1, false)).toEqual({ yurutuldu: true, tur: 'durum' });
    expect(await i.isle(mesaj('/çalıştır web'), 2, false)).toMatchObject({ yurutuldu: true, calistir: 'baslatildi' });
    expect(calistir).toHaveBeenCalledExactlyOnceWith('web');
    expect(yanitlar).toEqual(['Ofis durumu (09:00)\nÇalışan: 0', 'Başlatıldı.']);
  });

  it('yetkili verilmemişken K3 komutları eski davranışı verir (serbest metin yanıtsız)', async () => {
    const { i, calistir, yanitlar } = isleyiciKur();
    expect(await i.isle(mesaj('Merhaba, şu işi yap'), 1, false)).toEqual({ yurutuldu: false });
    expect((await i.isle(mesaj('/giris 1234'), 2, false)).neden).toBe('gecersiz_komut');
    expect((await i.isle(mesaj('/cikis'), 3, false)).neden).toBe('gecersiz_komut');
    expect((await i.isle(mesaj('/calistir web dev'), 4, false)).neden).toBe('gecersiz_komut');
    expect(calistir).not.toHaveBeenCalled();
    expect(yanitlar).toEqual(Array(3).fill('Geçersiz komut. Yalnız /durum ve /çalıştır <proje> (argümansız).'));
  });
});

function sahteIstemci(kuyruk: TelegramGuncelleme[]) {
  const istekler: GetUpdatesIstek[] = [];
  const gonderilen: string[] = [];
  const istemci = {
    async getUpdates(istek: GetUpdatesIstek = {}) {
      istekler.push(istek);
      if ((istek.timeout ?? 0) > 0) await new Promise(coz => setTimeout(coz, 5));
      return kuyruk.filter(u => u.update_id >= (istek.offset ?? 0));
    },
    async sendMessage(i: { text: string }) { gonderilen.push(i.text); return { message_id: 1, chat: { id: CHAT } }; },
    async answerCallbackQuery() { return true; },
    async editMessageReplyMarkup() { return true; },
  } as unknown as TelegramIstemci;
  return { istemci, istekler, gonderilen };
}

function kaliciDepo(): TelegramDurumDeposu & { son: number | undefined } {
  const d = { son: undefined as number | undefined, sonUpdateIdOku: () => d.son, sonUpdateIdYaz: (id: number) => { d.son = id; } };
  return d;
}

describe('M13-1 tek getUpdates döngüsü', () => {
  function dinleyici(istemci: TelegramIstemci, depo: TelegramDurumDeposu, calistir: (p: string) => Promise<UzaktanCalistirSonucu>) {
    const komutIsleyici = new TelegramKomutIsleyici({
      izinliChatId: CHAT, izinliFromId: CHAT, durumMetni: () => 'durum', calistir,
      yanitla: async (chatId, text) => { await istemci.sendMessage({ chatId, text }); }, simdiFn: () => SIMDI,
    });
    return new TelegramGelenDinleyici({
      istemci, durumDeposu: depo, jetonCozucu: jetonCozucuOlustur(bellekJetonDeposuOlustur()), onEylem: () => undefined,
      izinliChatId: CHAT, izinliFromId: CHAT, komutIsleyici, simdiFn: () => SIMDI,
    });
  }

  it('allowed_updates yalnız message ile genişler; replay (aynı update_id) yeniden yürütülmez', async () => {
    const calistir = vi.fn(async () => 'baslatildi' as const);
    const kuyruk: TelegramGuncelleme[] = [{ update_id: 40, message: mesaj('/çalıştır web', { date: Math.floor(SIMDI / 1000) }) }];
    const depo = kaliciDepo();
    const a = sahteIstemci(kuyruk);
    const ilk = await dinleyici(a.istemci, depo, calistir).uyanisBosalt();
    expect(ilk.guncellemeSayisi).toBe(1);
    expect(a.istekler[0]?.allowedUpdates).toEqual(['message']);
    // Uyanış boşaltmasındaki /çalıştır downtime komutu sayılır: yürütülmez.
    expect(calistir).not.toHaveBeenCalled();
    expect(depo.son).toBe(40);

    // Yeniden başlatma: aynı güncelleme tekrar gelse de imleç kalıcı → yürütme yok.
    const b = sahteIstemci(kuyruk);
    const d2 = dinleyici(b.istemci, depo, calistir);
    expect(await d2.baslat()).toEqual({ baslatildi: true });
    await new Promise(coz => setTimeout(coz, 30));
    await d2.durdur();
    expect(calistir).not.toHaveBeenCalled();
    expect(b.istekler.every(i => i.offset === 41)).toBe(true);
  });

  it('canlı döngüde imleç yürütmeden önce yazılır; komut tek kez yürür', async () => {
    let yazildiMi = false;
    const depo = kaliciDepo();
    const calistir = vi.fn(async () => { yazildiMi = depo.son === 50; return 'baslatildi' as const; });
    const kuyruk: TelegramGuncelleme[] = [
      { update_id: 50, message: mesaj('/çalıştır web', { date: SN }) },
      { update_id: 51, message: { ...mesaj('/çalıştır web', { date: SN }), chat: { id: 7, type: 'private' } } },
    ];
    const s = sahteIstemci(kuyruk);
    const d = dinleyici(s.istemci, depo, calistir);
    await d.baslat();
    await new Promise(coz => setTimeout(coz, 40));
    await d.durdur();
    expect(calistir).toHaveBeenCalledTimes(1);
    expect(yazildiMi).toBe(true);
    expect(depo.son).toBe(51);
    expect(s.gonderilen).toEqual(['Başlatıldı.']);
  });
});
