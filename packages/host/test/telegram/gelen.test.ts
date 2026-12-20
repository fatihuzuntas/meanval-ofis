import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchSarmalOlustur, TELEGRAM_HEDEF_ID } from '../../src/ag/fetchSarmal.js';
import {
  KILIT_DOSYASI,
  TelegramDinleyiciKilitHatasi,
  TelegramGelenDinleyici,
  type CallbackEylemOlayi,
  type TelegramDurumDeposu,
} from '../../src/telegram/gelen.js';
import {
  hatirlatmaMesajiOlustur,
  TelegramIstemci,
  type TelegramGuncelleme,
} from '../../src/telegram/istemci.js';
import {
  bellekJetonDeposuOlustur,
  eylemJetonuUret,
  jetonCozucuOlustur,
} from '../../src/telegram/jeton.js';
import { yollariBelirle } from '../../src/yollar.js';
import { SahteTelegramSunucusu } from './sahteTelegram.js';

const SAHTE_TOKEN = '555666777:AAH_SAHTE_GELEN_TOKEN_0123456789abcdef';
const IZINLI_CHAT = 1001;
const IZINLI_FROM = 2002;
const KANARYA = 'KANARYA-ILAC-7f3a';

const acikSunucular: SahteTelegramSunucusu[] = [];
const acikDinleyiciler: TelegramGelenDinleyici[] = [];
const geciciDizinler: string[] = [];

function bellekDurumDeposu(baslangic?: number): TelegramDurumDeposu & { oku(): number | undefined } {
  let son = baslangic;
  return {
    sonUpdateIdOku: () => son,
    sonUpdateIdYaz: id => {
      son = id;
    },
    oku: () => son,
  };
}

function cbGuncelleme(
  updateId: number,
  cbId: string,
  data: string,
  sec: { chatId?: number; fromId?: number; messageId?: number; isBot?: boolean; chatType?: string } = {},
): TelegramGuncelleme {
  return {
    update_id: updateId,
    callback_query: {
      id: cbId,
      from: { id: sec.fromId ?? IZINLI_FROM, ...(sec.isBot ? { is_bot: true } : {}) },
      message: {
        message_id: sec.messageId ?? 10,
        chat: { id: sec.chatId ?? IZINLI_CHAT, type: sec.chatType ?? 'private' },
      },
      data,
    },
  };
}

async function ortamKur(secenek?: {
  veriDizini?: string;
  gelistirmeModu?: boolean;
  gelistirmedeEtkinlestir?: boolean;
  durumDeposu?: TelegramDurumDeposu;
  simdiMs?: number;
}) {
  const sunucu = new SahteTelegramSunucusu({ beklenenToken: SAHTE_TOKEN, uzunPollTavanMs: 120 });
  acikSunucular.push(sunucu);
  const temelUrl = await sunucu.baslat();

  const fetchSarmal = fetchSarmalOlustur({
    hedefler: [{ id: TELEGRAM_HEDEF_ID, temelUrl, testLoopbackIzni: true }],
  });
  const istemci = new TelegramIstemci({
    fetchSarmal,
    botToken: SAHTE_TOKEN,
    bekleFn: async () => undefined,
  });

  const jetonDeposu = bellekJetonDeposuOlustur();
  const durumDeposu = secenek?.durumDeposu ?? bellekDurumDeposu();
  const eylemler: CallbackEylemOlayi[] = [];
  const hatalar: Error[] = [];
  const simdi = secenek?.simdiMs ?? 1_700_000_000_000;

  const dinleyici = new TelegramGelenDinleyici({
    istemci,
    durumDeposu,
    jetonCozucu: jetonCozucuOlustur(jetonDeposu),
    izinliChatId: IZINLI_CHAT,
    izinliFromId: IZINLI_FROM,
    dugmeYaniti: true,
    onEylem: olay => {
      eylemler.push(olay);
    },
    onHata: hata => {
      hatalar.push(hata);
    },
    simdiFn: () => simdi,
    hataBeklemeMs: 25,
    pollTimeoutSn: 1,
    ...(secenek?.veriDizini !== undefined ? { veriDizini: secenek.veriDizini } : {}),
    ...(secenek?.gelistirmeModu !== undefined ? { gelistirmeModu: secenek.gelistirmeModu } : {}),
    ...(secenek?.gelistirmedeEtkinlestir !== undefined
      ? { gelistirmedeEtkinlestir: secenek.gelistirmedeEtkinlestir }
      : {}),
  });
  acikDinleyiciler.push(dinleyici);

  return { sunucu, istemci, jetonDeposu, durumDeposu, dinleyici, eylemler, hatalar, simdi };
}

afterEach(async () => {
  while (acikDinleyiciler.length > 0) await acikDinleyiciler.pop()!.durdur();
  while (acikSunucular.length > 0) await acikSunucular.pop()!.kapat();
  while (geciciDizinler.length > 0) await rm(geciciDizinler.pop()!, { recursive: true, force: true });
});

describe('TelegramGelenDinleyici', () => {
  it('yanlış chat.id veya from.id için durum değiştirmez ama answerCallbackQuery yollar', async () => {
    const o = await ortamKur();
    const jeton = await eylemJetonuUret(o.jetonDeposu, {
      fireId: 'fire-1',
      revision: 1,
      action: 'aldim',
      expiresAt: o.simdi + 60_000,
    });

    o.sunucu.guncellemeEkle(
      cbGuncelleme(1, 'cb-yanlis-chat', jeton.token, { chatId: 9999 }),
      cbGuncelleme(2, 'cb-yanlis-from', jeton.token, { fromId: 8888 }),
      cbGuncelleme(3, 'cb-bot', jeton.token, { isBot: true }),
      cbGuncelleme(4, 'cb-grup', jeton.token, { chatType: 'group' }),
    );
    await o.dinleyici.uyanisBosalt();

    expect(o.eylemler).toHaveLength(0);
    const cevaplar = o.sunucu.istekler.filter(i => i.botYontemi === 'answerCallbackQuery');
    expect(cevaplar.map(c => c.govde.callback_query_id)).toEqual([
      'cb-yanlis-chat',
      'cb-yanlis-from',
      'cb-bot',
      'cb-grup',
    ]);
    expect(o.jetonDeposu.bul(jeton.token)?.usedAt).toBeNull();
  });

  it('kullanılmış, süresi dolmuş ve yanlış revizyonlu jeton 0 geçiş üretir ama answerCallbackQuery gider', async () => {
    const o = await ortamKur();
    const jeton = await eylemJetonuUret(o.jetonDeposu, {
      fireId: 'fire-2',
      revision: 1,
      action: 'aldim',
      expiresAt: o.simdi + 60_000,
    });
    const eskiRevJeton = await eylemJetonuUret(o.jetonDeposu, {
      fireId: 'fire-rev',
      revision: 1,
      action: 'ertele',
      expiresAt: o.simdi + 60_000,
    });
    o.jetonDeposu.revizyonAyarla('fire-rev', 2);

    const dolmusJeton = await eylemJetonuUret(o.jetonDeposu, {
      fireId: 'fire-dolmus',
      revision: 1,
      action: 'ertele',
      expiresAt: o.simdi - 1,
    });

    o.sunucu.guncellemeEkle(
      cbGuncelleme(10, 'cb-ilk', jeton.token, { messageId: 50 }),
      cbGuncelleme(11, 'cb-tekrar', jeton.token, { messageId: 50 }),
      cbGuncelleme(12, 'cb-eski-rev', eskiRevJeton.token, { messageId: 51 }),
      cbGuncelleme(13, 'cb-dolmus', dolmusJeton.token, { messageId: 52 }),
    );
    await o.dinleyici.uyanisBosalt();

    expect(o.eylemler).toHaveLength(1);
    expect(o.eylemler[0]?.fireId).toBe('fire-2');
    const cevaplar = o.sunucu.istekler.filter(i => i.botYontemi === 'answerCallbackQuery');
    expect(cevaplar.map(c => c.govde.callback_query_id)).toEqual([
      'cb-ilk',
      'cb-tekrar',
      'cb-eski-rev',
      'cb-dolmus',
    ]);
    const editler = o.sunucu.istekler.filter(i => i.botYontemi === 'editMessageReplyMarkup');
    expect(editler).toHaveLength(1);
    expect(editler[0]?.govde.message_id).toBe(50);
  });

  it('aynı update_id iki kez geldiğinde yalnız tek işlem yapılır ve metin mesajları yok sayılır', async () => {
    const durum = bellekDurumDeposu();
    const o = await ortamKur({ durumDeposu: durum });
    const j1 = await eylemJetonuUret(o.jetonDeposu, {
      fireId: 'fire-dup',
      revision: 1,
      action: 'aldim',
      expiresAt: o.simdi + 60_000,
    });

    const tekrarlanan = cbGuncelleme(77, 'cb-77', j1.token, { messageId: 7 });
    const metinMesaji: TelegramGuncelleme = {
      update_id: 78,
      message: {
        message_id: 8,
        chat: { id: IZINLI_CHAT, type: 'private' },
        from: { id: IZINLI_FROM },
        text: '/durum',
      },
    };

    o.sunucu.zorunluUpdateGrubuEkle([tekrarlanan, metinMesaji]);
    o.sunucu.zorunluUpdateGrubuEkle([tekrarlanan]);

    const sonuc = await o.dinleyici.uyanisBosalt();
    expect(sonuc.islenenEylemSayisi).toBe(1);
    expect(o.eylemler).toHaveLength(1);
    expect(durum.oku()).toBe(78);

    const getUpdatesIstek = o.sunucu.istekler.find(i => i.botYontemi === 'getUpdates');
    expect(getUpdatesIstek?.govde.allowed_updates).toEqual(['callback_query']);
    expect(o.sunucu.istekler.filter(i => i.botYontemi === 'answerCallbackQuery')).toHaveLength(1);
    expect(o.sunucu.istekler.filter(i => i.botYontemi === 'sendMessage')).toHaveLength(0);
  });

  it('uyku sonrası birikmiş 3 update boşaltmada işlenir, kaçırıldı hesabı ondan sonra çalışır ve döngü sürer', async () => {
    const o = await ortamKur();
    const jetonlar = await Promise.all(
      ['f1', 'f2', 'f3', 'f4'].map(fireId =>
        eylemJetonuUret(o.jetonDeposu, {
          fireId,
          revision: 1,
          action: 'aldim',
          expiresAt: o.simdi + 24 * 60 * 60 * 1000,
        }),
      ),
    );

    expect(await o.dinleyici.baslat()).toEqual({ baslatildi: true });
    await o.sunucu.istekBekle(i => i.botYontemi === 'getUpdates');

    o.sunucu.zorunluUpdateGrubuEkle([
      cbGuncelleme(201, 'cb-201', jetonlar[0]!.token, { messageId: 21 }),
      cbGuncelleme(202, 'cb-202', jetonlar[1]!.token, { messageId: 22 }),
      cbGuncelleme(203, 'cb-203', jetonlar[2]!.token, { messageId: 23 }),
    ]);

    const siraIzleme: string[] = [];
    const bosaltSonuc = await o.dinleyici.uyanisBosalt();
    siraIzleme.push(`bosaltma:${bosaltSonuc.islenenEylemSayisi}`);
    expect(o.eylemler.map(e => e.fireId)).toEqual(['f1', 'f2', 'f3']);
    expect(o.eylemler.every(e => e.uyanisBosaltmasi)).toBe(true);
    siraIzleme.push('kacirildi_hesabi');
    expect(siraIzleme).toEqual(['bosaltma:3', 'kacirildi_hesabi']);

    // Boşaltma sonrası normal long-poll döngüsü devam eder.
    o.sunucu.guncellemeEkle(cbGuncelleme(204, 'cb-204', jetonlar[3]!.token, { messageId: 24 }));
    await o.sunucu.istekBekle(
      i => i.botYontemi === 'answerCallbackQuery' && i.govde.callback_query_id === 'cb-204',
    );
    expect(o.eylemler.map(e => e.fireId)).toEqual(['f1', 'f2', 'f3', 'f4']);
    expect(o.eylemler[3]?.uyanisBosaltmasi).toBe(false);
  });

  it('uçtan uca hatırlatma akışında hiçbir giden istekte kanarya veya bot token sızmaz', async () => {
    const o = await ortamKur();
    const gizliKayit = { ad: KANARYA, doz: '500mg', not: 'Tok karnına', dilim: 'sabah' as const, fireId: 'fire-k1' };
    const aldimJ = await eylemJetonuUret(o.jetonDeposu, {
      fireId: gizliKayit.fireId,
      revision: 1,
      action: 'aldim',
      expiresAt: o.simdi + 24 * 60 * 60 * 1000,
    });
    const erteleJ = await eylemJetonuUret(o.jetonDeposu, {
      fireId: gizliKayit.fireId,
      revision: 1,
      action: 'ertele',
      expiresAt: o.simdi + 60 * 60 * 1000,
    });

    const icerik = hatirlatmaMesajiOlustur({
      dilim: gizliKayit.dilim,
      aldimJetonu: aldimJ.token,
      erteleJetonu: erteleJ.token,
    });
    const gonderilen = await o.istemci.sendMessage({
      chatId: IZINLI_CHAT,
      text: icerik.text,
      replyMarkup: icerik.replyMarkup,
    });

    o.sunucu.guncellemeEkle(cbGuncelleme(300, 'cb-kanarya', aldimJ.token, { messageId: gonderilen.message_id }));
    await o.dinleyici.uyanisBosalt();

    expect(o.eylemler).toHaveLength(1);
    for (const istek of o.sunucu.istekler) {
      expect(istek.hamGovde).not.toContain(KANARYA);
      expect(istek.hamGovde).not.toContain('500mg');
      expect(istek.hamGovde).not.toContain('Tok karnına');
      expect(istek.hamGovde).not.toContain(gizliKayit.fireId);
    }
    for (const hata of o.hatalar) {
      expect(hata.message).not.toContain(SAHTE_TOKEN);
    }
  });

  it('aynı veri dizininde ikinci dinleyiciyi kilitler; geliştirme dizininde varsayılan kapalıdır', async () => {
    const veriDizini = await mkdtemp(join(tmpdir(), 'ofis-tg-kilit-'));
    geciciDizinler.push(veriDizini);

    const birinci = await ortamKur({ veriDizini });
    const ikinci = await ortamKur({ veriDizini });

    expect(await birinci.dinleyici.baslat()).toEqual({ baslatildi: true });
    await expect(ikinci.dinleyici.baslat()).rejects.toThrow(TelegramDinleyiciKilitHatasi);

    await birinci.dinleyici.durdur();
    expect(await ikinci.dinleyici.baslat()).toEqual({ baslatildi: true });
    await ikinci.dinleyici.durdur();

    // Bayat kilit dosyası (ölü PID) temizlenip yeniden alınır.
    await writeFile(join(veriDizini, KILIT_DOSYASI), '999999\n', 'utf8');
    const ucuncu = await ortamKur({ veriDizini });
    expect(await ucuncu.dinleyici.baslat()).toEqual({ baslatildi: true });
    await ucuncu.dinleyici.durdur();

    // Geliştirme veri dizininde bayraksız başlamaz, bayrakla başlar.
    const ev = await mkdtemp(join(tmpdir(), 'ofis-tg-ev-'));
    geciciDizinler.push(ev);
    // Gerçek yol çözücü çıktısı (uydurma ad değil): plan §10.1.
    const gelistirmeDizini = yollariBelirle({ gelistirme: true, ev, ortam: {} }).veri;
    await mkdir(gelistirmeDizini, { recursive: true });

    const kapali = await ortamKur({ veriDizini: gelistirmeDizini });
    expect(await kapali.dinleyici.baslat()).toEqual({ baslatildi: false, neden: 'gelistirme_kapali' });
    expect(kapali.sunucu.istekler).toHaveLength(0);

    const bayrakli = await ortamKur({ veriDizini: gelistirmeDizini, gelistirmedeEtkinlestir: true });
    expect(await bayrakli.dinleyici.baslat()).toEqual({ baslatildi: true });
  });
});

describe('TelegramGelenDinleyici ekCallback (K3 onay kartları)', () => {
  function sahte(ekCallback: NonNullable<ConstructorParameters<typeof TelegramGelenDinleyici>[0]['ekCallback']>, dugmeYaniti?: boolean) {
    const kuyruk: TelegramGuncelleme[] = [];
    const istekler: { yontem: string; govde: unknown }[] = [];
    const istemci = {
      async getUpdates(i: { offset?: number; allowedUpdates?: readonly string[] }) {
        istekler.push({ yontem: 'getUpdates', govde: i.allowedUpdates });
        return kuyruk.filter(u => u.update_id >= (i.offset ?? 0));
      },
      async answerCallbackQuery(i: unknown) { istekler.push({ yontem: 'answer', govde: i }); return true; },
      async editMessageReplyMarkup(i: unknown) { istekler.push({ yontem: 'edit', govde: i }); return true; },
    } as unknown as TelegramIstemci;
    const depo = bellekDurumDeposu();
    const d = new TelegramGelenDinleyici({
      istemci, durumDeposu: depo, jetonCozucu: jetonCozucuOlustur(bellekJetonDeposuOlustur()), onEylem: () => undefined,
      izinliChatId: IZINLI_CHAT, izinliFromId: IZINLI_FROM, ekCallback, ...(dugmeYaniti === undefined ? {} : { dugmeYaniti }),
    });
    return { d, kuyruk, istekler, depo };
  }

  it('ekCallback yanıtı düğmeleri kaldırır; null ise hatırlatma yolu kapalıyken "Geçersiz veya kullanılmış"; yetkisiz çağrılmaz', async () => {
    const cagrilar: string[] = [];
    const s = sahte(async (cb) => { cagrilar.push(cb.data ?? ''); return cb.data === 'bizim' ? { yanit: 'İzin verildi' } : null; });
    s.kuyruk.push(cbGuncelleme(1, 'a', 'bizim'), cbGuncelleme(2, 'b', 'baska'), cbGuncelleme(3, 'c', 'bizim', { fromId: 9 }));
    const sonuc = await s.d.uyanisBosalt();
    expect(sonuc.islenenEylemSayisi).toBe(1);
    expect(cagrilar).toEqual(['bizim', 'baska']);
    expect(s.istekler[0]?.govde).toEqual(['callback_query']);
    expect(s.istekler.filter(i => i.yontem === 'answer').map(i => i.govde)).toEqual([
      { callbackQueryId: 'a', text: 'İzin verildi' }, { callbackQueryId: 'b', text: 'Geçersiz veya kullanılmış' }, { callbackQueryId: 'c' },
    ]);
    expect(s.istekler.filter(i => i.yontem === 'edit')).toHaveLength(1);
  });

  it('ekCallback fırlatırsa güncelleme yeniden denenir (tekrar davranışı korunur)', async () => {
    let n = 0;
    const s = sahte(async () => { n++; if (n === 1) throw new Error('geçici'); return null; });
    s.kuyruk.push(cbGuncelleme(5, 'x', 'jeton'));
    expect((await s.d.uyanisBosalt()).tamamlandi).toBe(false);
    expect(s.depo.oku()).toBeUndefined();
    await s.d.uyanisBosalt();
    expect(n).toBe(2);
    expect(s.depo.oku()).toBe(5);
    expect(s.istekler.filter(i => i.yontem === 'answer').map(i => i.govde)).toEqual([
      { callbackQueryId: 'x', text: 'İşlenemedi' }, { callbackQueryId: 'x', text: 'Geçersiz veya kullanılmış' },
    ]);
  });
});
