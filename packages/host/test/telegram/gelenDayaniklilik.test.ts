// Telegram gelen dinleyici: düzeltme dalgası regresyon testleri (sahte istemci, ağ yok).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  gelistirmeVeriDiziniMi,
  KILIT_DOSYASI,
  TelegramDinleyiciKilitHatasi,
  TelegramGelenDinleyici,
  type CallbackEylemOlayi,
  type TelegramDurumDeposu,
} from '../../src/telegram/gelen.js';
import type { GetUpdatesIstek, TelegramGuncelleme, TelegramIstemci } from '../../src/telegram/istemci.js';
import { bellekJetonDeposuOlustur, eylemJetonuUret, jetonCozucuOlustur } from '../../src/telegram/jeton.js';
import { yollariBelirle } from '../../src/yollar.js';

const SUREC_BASLANGICI = 'Sun Nov 22 11:00:00 2026';
vi.mock('../../src/tekOrnek.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/tekOrnek.js')>(),
  surecBaslangici: async () => SUREC_BASLANGICI,
}));

const CHAT = 1001;
const FROM = 2002;
const SIMDI = 1_700_000_000_000;

const dinleyiciler: TelegramGelenDinleyici[] = [];
const dizinler: string[] = [];

afterEach(async () => {
  while (dinleyiciler.length > 0) await dinleyiciler.pop()!.durdur();
  while (dizinler.length > 0) await rm(dizinler.pop()!, { recursive: true, force: true });
});

async function geciciDizin(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'ofis-tg-dayan-'));
  dizinler.push(d);
  return d;
}

function guncelleme(id: number, data: string, chatType: string | null = 'private'): TelegramGuncelleme {
  return {
    update_id: id,
    callback_query: {
      id: `cb-${id}`,
      from: { id: FROM },
      message: { message_id: 5, chat: { id: CHAT, ...(chatType !== null ? { type: chatType } : {}) } },
      data,
    },
  };
}

/** offset'e saygılı sahte istemci; getUpdates davranışı enjekte edilebilir. */
function sahteIstemci(kuyruk: TelegramGuncelleme[], ozelGetUpdates?: (i: GetUpdatesIstek) => Promise<TelegramGuncelleme[]>) {
  const cevaplar: string[] = [];
  const getUpdatesIstekleri: GetUpdatesIstek[] = [];
  const istemci = {
    async getUpdates(istek: GetUpdatesIstek = {}) {
      getUpdatesIstekleri.push(istek);
      if (ozelGetUpdates) return ozelGetUpdates(istek);
      // Gerçek long-poll gibi: timeout>0 ise kısa süre bekle (aksi halde döngü mikro-görev yığar).
      if ((istek.timeout ?? 0) > 0) await new Promise(coz => setTimeout(coz, 10));
      return kuyruk.filter(u => u.update_id >= (istek.offset ?? 0));
    },
    async answerCallbackQuery(i: { callbackQueryId: string }) {
      cevaplar.push(i.callbackQueryId);
      return true;
    },
    async editMessageReplyMarkup() {
      return true;
    },
  } as unknown as TelegramIstemci;
  return { istemci, cevaplar, getUpdatesIstekleri };
}

function durumDeposu(): TelegramDurumDeposu & { oku(): number | undefined } {
  let son: number | undefined;
  return { sonUpdateIdOku: () => son, sonUpdateIdYaz: id => void (son = id), oku: () => son };
}

function kur(
  istemci: TelegramIstemci,
  ek: Partial<ConstructorParameters<typeof TelegramGelenDinleyici>[0]> = {},
  onEylem: (o: CallbackEylemOlayi) => void | Promise<void> = () => undefined,
) {
  const jetonDeposu = bellekJetonDeposuOlustur();
  const durum = durumDeposu();
  const hatalar: Error[] = [];
  const d = new TelegramGelenDinleyici({
    istemci,
    durumDeposu: durum,
    jetonCozucu: jetonCozucuOlustur(jetonDeposu),
    izinliChatId: CHAT,
    izinliFromId: FROM,
    onEylem,
    dugmeYaniti: true,
    onHata: h => hatalar.push(h),
    simdiFn: () => SIMDI,
    bekleFn: async () => undefined,
    hataBeklemeMs: 1,
    ...ek,
  });
  dinleyiciler.push(d);
  return { d, jetonDeposu, durum, hatalar };
}

async function jetonUret(depo: ReturnType<typeof bellekJetonDeposuOlustur>, fireId = 'f1'): Promise<string> {
  return (await eylemJetonuUret(depo, { fireId, revision: 1, action: 'aldim', expiresAt: SIMDI + 60_000 })).token;
}

describe('geliştirme ad alanı ve ön koşullar', () => {
  it('gerçek yollariBelirle geliştirme dizinini tanır; üretim dizinini tanımaz', async () => {
    const ev = await geciciDizin();
    expect(gelistirmeVeriDiziniMi(yollariBelirle({ gelistirme: true, ev, ortam: {} }).veri)).toBe(true);
    expect(gelistirmeVeriDiziniMi(yollariBelirle({ ev, ortam: {} }).veri)).toBe(false);
  });

  it('geliştirme dizininde ne baslat ne uyanisBosalt getUpdates çağırır', async () => {
    const ev = await geciciDizin();
    const veriDizini = yollariBelirle({ gelistirme: true, ev, ortam: {} }).veri;
    const { istemci, getUpdatesIstekleri } = sahteIstemci([guncelleme(1, 'x')]);
    const { d } = kur(istemci, { veriDizini });

    expect(await d.baslat()).toEqual({ baslatildi: false, neden: 'gelistirme_kapali' });
    const sonuc = await d.uyanisBosalt();
    expect(sonuc.atlandi).toBe('gelistirme_kapali');
    expect(getUpdatesIstekleri).toHaveLength(0);
  });

  it('düğme yanıtı kapalıyken uyanisBosalt da getUpdates çağırmaz', async () => {
    const { istemci, getUpdatesIstekleri } = sahteIstemci([guncelleme(1, 'x')]);
    const { d } = kur(istemci, { dugmeYaniti: false });
    expect((await d.uyanisBosalt()).atlandi).toBe('dugme_yaniti_kapali');
    expect(getUpdatesIstekleri).toHaveLength(0);
  });

  it('dugmeYaniti belirtilmemişse (varsayılan) döngü ve boşaltma kapalıdır; yalnız açık true çalıştırır', async () => {
    const { istemci, getUpdatesIstekleri } = sahteIstemci([guncelleme(1, 'x')]);
    const d = new TelegramGelenDinleyici({
      istemci,
      durumDeposu: durumDeposu(),
      jetonCozucu: jetonCozucuOlustur(bellekJetonDeposuOlustur()),
      izinliChatId: CHAT,
      izinliFromId: FROM,
      onEylem: () => undefined,
    }); // dugmeYaniti verilmedi
    dinleyiciler.push(d);
    expect(await d.baslat()).toEqual({ baslatildi: false, neden: 'dugme_yaniti_kapali' });
    expect((await d.uyanisBosalt()).atlandi).toBe('dugme_yaniti_kapali');
    expect(getUpdatesIstekleri).toHaveLength(0);
  });
});

describe('yetki ve işleme hatası', () => {
  it('chat.type alanı eksik callback fail-closed reddedilir, jeton tüketilmez', async () => {
    const eylemler: CallbackEylemOlayi[] = [];
    const kuyruk: TelegramGuncelleme[] = [];
    const { istemci } = sahteIstemci(kuyruk);
    const k = kur(istemci, {}, o => void eylemler.push(o));
    const jeton = await jetonUret(k.jetonDeposu);
    kuyruk.push(guncelleme(1, jeton, null));

    await k.d.uyanisBosalt();
    expect(eylemler).toHaveLength(0);
    expect(k.jetonDeposu.bul(jeton)?.usedAt).toBeNull();
  });

  it('onEylem geçici hata verirse jeton geri açılır, imleç ilerlemez, yeniden denemede işlenir', async () => {
    let cagri = 0;
    const eylemler: string[] = [];
    const kuyruk: TelegramGuncelleme[] = [];
    const { istemci, cevaplar } = sahteIstemci(kuyruk);
    const k = kur(istemci, {}, o => {
      if (++cagri === 1) throw new Error('SQLITE_BUSY');
      eylemler.push(o.fireId);
    });
    const jeton = await jetonUret(k.jetonDeposu, 'fire-hata');
    kuyruk.push(guncelleme(7, jeton));

    const ilk = await k.d.uyanisBosalt();
    expect(ilk.tamamlandi).toBe(false);
    expect(eylemler).toEqual([]);
    expect(k.durum.oku()).toBeUndefined(); // imleç ilerlemedi
    expect(k.jetonDeposu.bul(jeton)?.usedAt).toBeNull(); // jeton yanmadı

    const ikinci = await k.d.uyanisBosalt();
    expect(ikinci.islenenEylemSayisi).toBe(1);
    expect(eylemler).toEqual(['fire-hata']);
    expect(k.durum.oku()).toBe(7);
    expect(cevaplar).toEqual(['cb-7', 'cb-7']);
  });

  it('telafi (geriAc) tamamen bozuk olsa da onEylem hatasında jeton yanmaz: tüketim eylemle aynı atomik işlemde', async () => {
    let cagri = 0;
    const kuyruk: TelegramGuncelleme[] = [];
    const { istemci } = sahteIstemci(kuyruk);
    const depo = bellekJetonDeposuOlustur();
    const bozukGeriAc = (): void => { throw new Error('SQLITE_BUSY: telafi de başarısız'); };
    const cozucu = jetonCozucuOlustur({ ...depo, geriAc: bozukGeriAc });
    const k = kur(istemci, { jetonCozucu: { ...cozucu, geriAc: bozukGeriAc } }, () => {
      if (++cagri === 1) throw new Error('disk hatası');
    });
    const jeton = await jetonUret(depo, 'fire-atomik');
    kuyruk.push(guncelleme(11, jeton));
    await k.d.uyanisBosalt();
    expect(depo.bul(jeton)?.usedAt).toBeNull();
    expect((await k.d.uyanisBosalt()).islenenEylemSayisi).toBe(1);
    expect(depo.bul(jeton)?.usedAt).not.toBeNull();
  });

  it('sürekli başarısız zehirli güncelleme deneme sınırından sonra atlanır, döngü kilitlenmez', async () => {
    const kuyruk: TelegramGuncelleme[] = [];
    const { istemci } = sahteIstemci(kuyruk);
    const k = kur(istemci, { enFazlaIslemeDenemesi: 2 }, () => {
      throw new Error('kalici hata');
    });
    kuyruk.push(guncelleme(9, await jetonUret(k.jetonDeposu)));

    expect((await k.d.uyanisBosalt()).tamamlandi).toBe(false);
    expect(k.durum.oku()).toBeUndefined();
    await k.d.uyanisBosalt();
    expect(k.durum.oku()).toBe(9);
    expect(k.hatalar.some(h => h.message.includes('atlandı'))).toBe(true);
  });
});

describe('tek dinleyici kilidi ve durdur', () => {
  it('önceki sürümün canlı sahibinin kilidini korur ve Telegram çağrısı açmaz', async () => {
    const veriDizini = await geciciDizin();
    const yol = join(veriDizini, KILIT_DOSYASI);
    const icerik = `${process.pid}\n${SUREC_BASLANGICI}\n0123456789abcdef\n`;
    await writeFile(yol, icerik);
    const { istemci, getUpdatesIstekleri } = sahteIstemci([]);
    const { d } = kur(istemci, { veriDizini });
    await expect(d.baslat()).rejects.toBeInstanceOf(TelegramDinleyiciKilitHatasi);
    expect(await readFile(yol, 'utf8')).toBe(icerik);
    expect(getUpdatesIstekleri).toHaveLength(0);
  });

  it('yeniden kullanılan PID eski başlangıçla eşleşmez ve dosya dönüştürülür', async () => {
    const veriDizini = await geciciDizin();
    await writeFile(join(veriDizini, KILIT_DOSYASI), `${process.pid}\nSAHTE BASLANGIC\nx\n`, 'utf8');
    const { istemci } = sahteIstemci([]);
    const { d } = kur(istemci, { veriDizini });
    expect(await d.baslat()).toEqual({ baslatildi: true });
    // Aynı dizinde ikinci dinleyici hâlâ başlayamaz: kilit gerçekten tutuluyor.
    await expect(kur(sahteIstemci([]).istemci, { veriDizini }).d.baslat()).rejects.toBeInstanceOf(TelegramDinleyiciKilitHatasi);
  });

  it('eşzamanlı baslat çağrılarından yalnız biri kilidi alır', async () => {
    const veriDizini = await geciciDizin();
    await writeFile(join(veriDizini, KILIT_DOSYASI), '2147483647\nESKI BASLANGIC\n0123456789abcdef\n');
    const adaylar = Array.from({ length: 6 }, () => kur(sahteIstemci([]).istemci, { veriDizini }).d);
    const sonuclar = await Promise.allSettled(adaylar.map(a => a.baslat()));
    expect(sonuclar.filter(s => s.status === 'fulfilled')).toHaveLength(1);
    for (const s of sonuclar) {
      if (s.status === 'rejected') expect(s.reason).toBeInstanceOf(TelegramDinleyiciKilitHatasi);
    }
  });

  it('durdur() süren uyanış boşaltmasını iptal edip bekler; sonra kilit serbest kalır', async () => {
    const veriDizini = await geciciDizin();
    await mkdir(veriDizini, { recursive: true });
    let asiliBasladi!: () => void;
    const basladi = new Promise<void>(coz => (asiliBasladi = coz));
    const { istemci } = sahteIstemci([], istek =>
      new Promise<TelegramGuncelleme[]>((_coz, reddet) => {
        asiliBasladi();
        istek.sinyal?.addEventListener('abort', () => reddet(new Error('iptal')), { once: true });
      }),
    );
    const birinci = kur(istemci, { veriDizini });

    const bosaltma = birinci.d.uyanisBosalt(); // döngü yok: boşaltma kilidi kendi alır
    await basladi;
    await expect(stat(join(veriDizini, KILIT_DOSYASI))).resolves.toBeTruthy();
    // Boşaltma sürerken ikinci dinleyici başlayamaz.
    await expect(kur(sahteIstemci([]).istemci, { veriDizini }).d.baslat()).rejects.toBeInstanceOf(TelegramDinleyiciKilitHatasi);

    await birinci.d.durdur();
    const sonuc = await bosaltma;
    expect(sonuc.tamamlandi).toBe(false);
    expect(await kur(sahteIstemci([]).istemci, { veriDizini }).d.baslat()).toEqual({ baslatildi: true });
  });
});
