// K3 kompozisyonu: geç bağlama, abonelik ömrü ve uçtan uca (sahte Telegram sunucusu + gerçek gelen
// döngüsü): /giris → serbest metin → görev yanıtı → düğme kararı; gelenDuraklat. Ağ yalnız 127.0.0.1.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi, type GmSonucu, type KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSarmalOlustur, TELEGRAM_HEDEF_ID } from '../../src/ag/fetchSarmal.js';
import { hatirlatmaKatmaniKur, type KasaTutucu } from '../../src/baslat/kisisel.js';
import { telegramYetkiKur, type TelegramYetkiBagi } from '../../src/baslat/telegramYetki.js';
import type { MacKanali } from '../../src/bildirim/macKanali.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { OutboxDeposu } from '../../src/outbox/depo.js';
import type { OutboxPolitikasi } from '../../src/outbox/politika.js';
import { TelegramGelenDinleyici } from '../../src/telegram/gelen.js';
import { TelegramIstemci } from '../../src/telegram/istemci.js';
import { bellekJetonDeposuOlustur, jetonCozucuOlustur } from '../../src/telegram/jeton.js';
import { TelegramKomutIsleyici } from '../../src/telegram/komut.js';
import type { OturumKapisi } from '../../src/telegram/yetkili.js';
import { testDb } from '../orkestrasyon/yardimci.js';
import { SahteTelegramSunucusu, type SahteIstek } from '../telegram/sahteTelegram.js';

const TOKEN = '123456789:AAH_SAHTE_YETKI_TOKEN_0123456789abcdef';
const CHAT = 4242;
const PIN = '482915';
const GOREV = 'cc33dd44-0000-4000-8000-000000000003';

let sunucu: SahteTelegramSunucusu | undefined;
const temizlik: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const f of temizlik.splice(0).reverse()) await f();
  await sunucu?.kapat();
  sunucu = undefined;
});

function sahteYazici() {
  const aboneler = new Set<(o: KayitliOlay) => void>();
  return { aboneler, yaz: vi.fn(), sonOlayId: () => 0, abone: (_s: number, fn: (o: KayitliOlay) => void) => { aboneler.add(fn); return () => { aboneler.delete(fn); }; } };
}

function sahteOturum(): OturumKapisi & { acik: boolean } {
  const o = {
    acik: false,
    giris: async (pin: string) => {
      if (pin !== PIN) return { tur: 'yanlis' as const, kalan: 4 };
      o.acik = true;
      return { tur: 'acildi' as const, bitis: Date.now() + 3_600_000 };
    },
    cikis: () => { o.acik = false; },
    acikMi: () => o.acik,
    durum: () => ({ durum: o.acik ? 'acik' as const : 'kapali' as const, bitis: null }),
  };
  return o;
}

const plan: GmSonucu = {
  tur: 'gorev', gorevId: GOREV, kaynak: 'router', durum: 'plan_bekliyor', ozet: 'Siteyi güncelle', routerCagrisi: 1,
  adimlar: [{ idx: 0, calisanId: 'yazar', projeId: null, saglayici: 'claude', yetenek: null, kosuId: null, sira: null, durum: 'bekliyor' }],
};

function bagKur(oturum: OturumKapisi) {
  const planla = vi.fn(async () => plan);
  const onayla = vi.fn(async () => plan);
  const bag: TelegramYetkiBagi = {
    oturum, gm: { planla, onayla },
    calistir: { profiller: vi.fn(), baslat: vi.fn(), uzaktanHazirlik: vi.fn(), uzaktanIstekler: { liste: () => [] } } as unknown as TelegramYetkiBagi['calistir'],
    kalkan: { onayCoz: vi.fn() }, simdi: { durum: vi.fn() } as unknown as TelegramYetkiBagi['simdi'],
  };
  return { bag, planla, onayla };
}

async function sunucuKur() {
  sunucu = new SahteTelegramSunucusu({ beklenenToken: TOKEN, uzunPollTavanMs: 30 });
  const temelUrl = await sunucu.baslat();
  const ag = fetchSarmalOlustur({ hedefler: [{ id: TELEGRAM_HEDEF_ID, temelUrl, testLoopbackIzni: true }] });
  return { s: sunucu, ag, istemci: new TelegramIstemci({ fetchSarmal: ag, botToken: TOKEN, enFazla429Deneme: 0 }) };
}

const mesaj = (update_id: number, text: string) => ({
  update_id, message: { message_id: 900 + update_id, chat: { id: CHAT, type: 'private' }, from: { id: CHAT }, date: Math.floor(Date.now() / 1000), text },
});

describe('telegramYetkiKur', () => {
  it('bagla öncesi yetkili komut "Ofis henüz hazır değil." alır; abonelik yalnız gönderici varken', async () => {
    const yazici = sahteYazici();
    const y = telegramYetkiKur({ db: testDb(), yazici, etkin: () => null, kayitModu: new KayitModu(), log: () => undefined });
    expect(yazici.aboneler.size).toBe(0);
    y.gondericiBagla({ gonder: async () => 1, dugmeKaldir: async () => undefined });
    expect(yazici.aboneler.size).toBe(1);
    y.gondericiBagla(null);
    expect(yazici.aboneler.size).toBe(0);
    y.gondericiBagla({ gonder: async () => 1, dugmeKaldir: async () => undefined });
    expect(await y.yetkili.giris(PIN)).toEqual({ metin: 'Ofis henüz hazır değil.' });
    expect(await y.yetkili.gorev('iş')).toEqual({ metin: 'Ofis henüz hazır değil.' });
    expect(y.yetkili.cikis()).toBe('Ofis henüz hazır değil.');
    expect(y.yetkili.acikMi()).toBe(false);
    y.kapat();
    expect(yazici.aboneler.size).toBe(0);
  });

  it('uçtan uca: /giris silinir → serbest metin görev olur → plan düğmesi kararı uygular', async () => {
    const { s, istemci } = await sunucuKur();
    const yazici = sahteYazici();
    const y = telegramYetkiKur({ db: testDb(), yazici, etkin: () => null, kayitModu: new KayitModu(), log: () => undefined });
    const oturum = sahteOturum();
    const { bag, planla, onayla } = bagKur(oturum);
    y.bagla(bag);
    const komutIsleyici = new TelegramKomutIsleyici({
      izinliChatId: CHAT, izinliFromId: CHAT, durumMetni: () => 'durum', calistir: async () => 'hata',
      yanitla: async (chatId, text, replyMarkup) => { await istemci.sendMessage({ chatId, text, ...(replyMarkup === undefined ? {} : { replyMarkup }) }); },
      yetkili: y.yetkili, mesajSil: (chatId, messageId) => istemci.deleteMessage({ chatId, messageId }),
    });
    let depo: number | undefined;
    const d = new TelegramGelenDinleyici({
      istemci, durumDeposu: { sonUpdateIdOku: () => depo, sonUpdateIdYaz: (id) => { depo = id; } },
      jetonCozucu: jetonCozucuOlustur(bellekJetonDeposuOlustur()), onEylem: () => undefined,
      izinliChatId: CHAT, izinliFromId: CHAT, komutIsleyici, ekCallback: y.ekCallback, pollTimeoutSn: 1,
    });
    expect(await d.baslat()).toEqual({ baslatildi: true });
    temizlik.push(() => d.durdur());
    y.gondericiBagla({ gonder: async (text, replyMarkup) => (await istemci.sendMessage({ chatId: CHAT, text, ...(replyMarkup === undefined ? {} : { replyMarkup }) })).message_id, dugmeKaldir: async () => undefined });

    const metinli = (parca: string) => (i: SahteIstek) => i.botYontemi === 'sendMessage' && String(i.govde.text).includes(parca);
    s.guncellemeEkle(mesaj(1, `/giris ${PIN}`));
    await s.istekBekle(metinli('Oturum açıldı'));
    expect(s.istekler.find(i => i.botYontemi === 'deleteMessage')?.govde).toEqual({ chat_id: CHAT, message_id: 901 });

    s.guncellemeEkle(mesaj(2, 'Siteyi güncelle'));
    const gorevMesaji = await s.istekBekle(metinli('Görev cc33dd44 oluşturuldu.'));
    expect(planla).toHaveBeenCalledExactlyOnceWith({ prompt: 'Siteyi güncelle' });
    const dugmeler = (gorevMesaji.govde.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard.flat();
    const onayJetonu = dugmeler.find(x => x.text === 'Onayla')?.callback_data ?? '';

    s.guncellemeEkle({ update_id: 3, callback_query: { id: 'cb-1', from: { id: CHAT }, data: onayJetonu, message: { message_id: 55, chat: { id: CHAT, type: 'private' } } } });
    const yanit = await s.istekBekle(i => i.botYontemi === 'answerCallbackQuery');
    expect(yanit.govde).toEqual({ callback_query_id: 'cb-1', text: 'Plan onaylandı' });
    expect(onayla).toHaveBeenCalledExactlyOnceWith(GOREV, true);
    await s.istekBekle(i => i.botYontemi === 'editMessageReplyMarkup');
    expect(s.istekler.filter(i => i.botYontemi === 'getUpdates').every(i =>
      JSON.stringify(i.govde.allowed_updates) === JSON.stringify(['callback_query', 'message']))).toBe(true);
    expect(s.istekler.some(i => i.hamGovde.includes(PIN))).toBe(false);
    y.kapat();
  });
});

describe('hatirlatmaKatmani.gelenDuraklat', () => {
  it('duraklatma sürerken gelenDenetle dinleyiciyi açmaz; devam işleviyle açılır (iki kez zararsız)', async () => {
    const { s, ag } = await sunucuKur();
    const veri = await mkdtemp(join(tmpdir(), 'ofis-yetki-'));
    temizlik.push(() => rm(veri, { recursive: true, force: true }));
    const db = testDb();
    const yaml = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
      telegram: { etkin: true, sir: 'ofis.telegram.bot', sohbetSir: 'ofis.telegram.sohbet', gelenKomutlar: true },
    });
    const yazici = sahteYazici();
    const yetki = telegramYetkiKur({ db, yazici, etkin: () => yaml, kayitModu: new KayitModu(), log: () => undefined });
    const kasa = { al: () => null } as unknown as KasaTutucu;
    const katman = hatirlatmaKatmaniKur({
      db, yollar: { veri, gelistirme: false }, etkin: () => yaml, kasa, kayitModu: new KayitModu(),
      yazici: yazici as never, macKanali: { sonucDinle: () => () => undefined } as unknown as MacKanali, log: () => undefined,
      telegram: { etkin: () => yaml, sirOku: (ad) => (ad === 'ofis.telegram.bot' ? TOKEN : String(CHAT)), ag },
      komutlar: { durumMetni: () => 'durum', calistir: async () => 'hata' }, yetki,
    }, {} as OutboxDeposu, {} as OutboxPolitikasi);
    temizlik.push(() => katman.kapat());

    await katman.gelenDenetle();
    expect(katman.telegramDinleme().dinleme).toBe('dinliyor');
    await s.istekBekle(i => i.botYontemi === 'getUpdates');

    const devam = await katman.gelenDuraklat();
    expect(katman.telegramDinleme().dinleme).toBe('kapali');
    await katman.gelenDenetle();
    expect(katman.telegramDinleme().dinleme).toBe('kapali');
    const once = s.istekler.length;
    await new Promise(coz => setTimeout(coz, 80));
    expect(s.istekler.length).toBe(once);

    await devam();
    await devam();
    expect(katman.telegramDinleme().dinleme).toBe('dinliyor');
    await s.istekBekle(i => i.botYontemi === 'getUpdates' && s.istekler.indexOf(i) >= once);
    yetki.kapat();
  });
});

describe('hatirlatmaKatmani hedef değişimi', () => {
  it('sohbet değişince PIN oturumu kapanır; aynı botun token yenilemesi dinleyiciyi yeni token’la kurar', async () => {
    const { s, ag } = await sunucuKur();
    const veri = await mkdtemp(join(tmpdir(), 'ofis-yetki-'));
    temizlik.push(() => rm(veri, { recursive: true, force: true }));
    const db = testDb();
    const yaml = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
      telegram: { etkin: true, sir: 'ofis.telegram.bot', sohbetSir: 'ofis.telegram.sohbet', gelenKomutlar: true },
    });
    const sirlar = new Map([['ofis.telegram.bot', TOKEN], ['ofis.telegram.sohbet', String(CHAT)]]);
    const oturum = sahteOturum();
    const yazici = sahteYazici();
    const yetki = telegramYetkiKur({ db, yazici, etkin: () => yaml, kayitModu: new KayitModu(), log: () => undefined, oturum });
    const katman = hatirlatmaKatmaniKur({
      db, yollar: { veri, gelistirme: false }, etkin: () => yaml, kasa: { al: () => null } as unknown as KasaTutucu,
      kayitModu: new KayitModu(), yazici: yazici as never,
      macKanali: { sonucDinle: () => () => undefined } as unknown as MacKanali, log: () => undefined,
      telegram: { etkin: () => yaml, sirOku: (ad) => sirlar.get(ad) ?? null, ag },
      komutlar: { durumMetni: () => 'durum', calistir: async () => 'hata' }, yetki,
    }, {} as OutboxDeposu, {} as OutboxPolitikasi);
    temizlik.push(() => katman.kapat());

    await katman.gelenDenetle();
    oturum.acik = true;
    await katman.gelenDenetle(); // aynı hedef: oturum sürer
    expect(oturum.acik).toBe(true);

    // Aynı bot kimliği, yeni token: istemci değişir, dinleyici yeni token'la açılır; hedef aynı.
    const yeni = '123456789:AAH_YENI_YETKI_TOKEN_9876543210fedcba';
    sirlar.set('ofis.telegram.bot', yeni);
    await katman.gelenDenetle();
    await s.istekBekle(i => i.botYontemi === 'getUpdates' && i.yol.includes(yeni));
    expect(oturum.acik).toBe(true);

    // Yeni sohbet eşlendi: önceki sohbetin oturumu devredilmez.
    sirlar.set('ofis.telegram.sohbet', String(CHAT + 1));
    await katman.gelenDenetle();
    expect(oturum.acik).toBe(false);
    yetki.kapat();
  });
});
