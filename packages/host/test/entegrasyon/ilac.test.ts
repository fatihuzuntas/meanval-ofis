// L1 uçtan uca (M1 kabul 17-19): gerçek `hostBaslat` + sahte saat + sahte Telegram sunucusu.
// Onaylı yapılandırmayla kasa açılır, ilaç hatırlatması üretim döngüsünden Telegram'a nötr metinle gider,
// gelen döngüsündeki "Aldım" tek geçiş üretir (ikinci basış durum değiştirmez). Sağlayıcı/süreç yok.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi } from '@ofis/contracts';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uretimPolitikaKaynagi } from '../../src/baslat/bildirim.js';
import { dbAc } from '../../src/db.js';
import { HATIRLATMA_KONUSU } from '../../src/kisisel/hatirlatma/depolar.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import type { CalisanHost } from '../../src/main.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { aliciOzeti, OutboxPolitikasi } from '../../src/outbox/politika.js';
import { baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from './yardimci.js';

const surecler = vi.hoisted(() => ({ cagrilar: [] as string[] }));
vi.mock('node:child_process', async (orijinal) => {
  const m = await orijinal<typeof import('node:child_process')>();
  const say = <T>(ad: string, fn: T): T => ((...a: unknown[]) => {
    surecler.cagrilar.push(`${ad}:${String(a[0])}`);
    return (fn as (...x: unknown[]) => unknown)(...a);
  }) as T;
  return { ...m, spawn: say('spawn', m.spawn), execFile: say('execFile', m.execFile), exec: say('exec', m.exec) };
});
vi.setConfig({ testTimeout: 60_000 });

const BOT = '876543210:AAH_YEREL_SAHTE_BOT_9876543210';
const SOHBET = 1111;
const KANARYA = 'KANARYA-ILAC-L1';
// 2026-11-22 07:59 İstanbul.
const BASLANGIC = Date.parse('2026-11-22T04:59:00Z');

function yaml(): string {
  return `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
telegram: {etkin: true, sir: ofis.telegram.bot, sohbetSir: ofis.telegram.sohbet, dugmeYaniti: true, olaylar: [kisisel_hatirlatma]}
kisisel:
  ilac: {etkin: true, gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 1}
`;
}

interface Giden { id: number; text: string; dugmeler: { text: string; callback_data: string }[] }

function sahteTelegram() {
  const mesajlar: Giden[] = [];
  const guncellemeler: unknown[] = [];
  const cevaplar: string[] = [];
  let sayac = 100;
  let updateId = 0;
  const fetchFn = vi.fn<typeof fetch>(async (girdi, init) => {
    const url = String(girdi instanceof Request ? girdi.url : girdi);
    if (!url.startsWith('https://api.telegram.org/')) return new Response('{}', { status: 404 });
    const ad = url.split('/').at(-1) ?? '';
    const govde = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (ad === 'sendMessage') {
      const markup = govde['reply_markup'] as { inline_keyboard: Giden['dugmeler'][] } | undefined;
      const m = { id: ++sayac, text: String(govde['text']), dugmeler: markup?.inline_keyboard.flat() ?? [] };
      mesajlar.push(m);
      return Response.json({ ok: true, result: { message_id: m.id, chat: { id: SOHBET, type: 'private' } } });
    }
    if (ad === 'getUpdates') {
      const offset = typeof govde['offset'] === 'number' ? govde['offset'] : 0;
      const bekleyen = guncellemeler.filter((g) => (g as { update_id: number }).update_id >= offset);
      if (bekleyen.length === 0) await new Promise((coz) => setTimeout(coz, 30));
      return Response.json({ ok: true, result: bekleyen });
    }
    if (ad === 'answerCallbackQuery') cevaplar.push(String(govde['text'] ?? ''));
    return Response.json({ ok: true, result: true });
  });
  return {
    fetchFn, mesajlar, cevaplar,
    bas(mesaj: Giden, eylem: 'Aldım' | 'Ertele'): void {
      const dugme = mesaj.dugmeler.find((d) => d.text === eylem);
      if (!dugme) throw new Error('Düğme yok');
      const id = ++updateId;
      guncellemeler.push({ update_id: id, callback_query: {
        id: String(id), from: { id: SOHBET }, data: dugme.callback_data,
        message: { message_id: mesaj.id, chat: { id: SOHBET, type: 'private' }, date: 1 },
      } });
    },
  };
}

async function bekle<T>(fn: () => Promise<T | undefined> | T | undefined, ms = 15_000): Promise<T> {
  const son = Date.now() + ms;
  for (;;) {
    const d = await fn();
    if (d !== undefined) return d;
    if (Date.now() > son) throw new Error('Bekleme zaman aşımı');
    await new Promise((coz) => setTimeout(coz, 25));
  }
}

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'oi-'));
  surecler.cagrilar.length = 0;
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

describe('ilaç hatırlatması üretim hostunda (Telegram düğmeli)', () => {
  it('sahte saatle hatırlatma nötr metinle gider; "Aldım" tek geçiş üretir', async () => {
    const k = await kurulumHazirla(kok, () => yaml());
    const tg = sahteTelegram();
    const durum = { simdi: BASLANGIC };
    const anahtar = new BellekAnahtarSaglayici();
    const s = sahteleriKur();
    const temel = hostSecenekleri(k, s);
    const sec = { ...temel, servis: {
      ...temel.servis, fetchFn: tg.fetchFn, saat: () => durum.simdi, kasaAnahtari: anahtar, telegramAcik: true, ilacAcik: true,
      sirOku: (ad: string) => (ad === 'ofis.telegram.bot' ? BOT : ad === 'ofis.telegram.sohbet' ? String(SOHBET) : null),
    } };

    // 1) İlk açılış: yapılandırma onayı; onaydan sonra kasa açılır (yeniden başlatma gerekmez).
    const ilk = await hostAc(sec, temizlik);
    const cagir0 = await baglan(ilk, temizlik);
    await ilkKurulumuOnayla(cagir0);
    await bekle(() => ilk.servisler.kasa.al()?.durum === 'acik' ? true : undefined);
    expect(await cagir0('hatirlatma.liste', {})).toMatchObject({ ok: true, result: { planlar: [] } });
    await ilk.kapat();

    // 2) Host kapalıyken kullanıcı politika kartını kabul etti (kabul RPC'si contracts'ta yok: LEAD'E NOT).
    const veri = OfisYamlSemasi.parse(parse(await readFile(k.yamlYolu, 'utf8')));
    const db = dbAc(ilk.yollar.ofisDb);
    const yazici = new OlayYazici(db);
    const kaynak = uretimPolitikaKaynagi(() => veri, () => true);
    new OutboxPolitikasi(db, kaynak).kabulEt(yazici, {
      channel: 'telegram', configHash: kaynak('telegram')?.configHash ?? '', aliciHash: aliciOzeti('telegram', String(SOHBET)),
      olaylar: [HATIRLATMA_KONUSU], simdi: durum.simdi,
    });
    yazici.kapat();
    db.kapat();

    // 3) Yeniden açılış: gelen döngüsü açık; deneme mesajı + "Aldım" kanalı doğrular.
    const host: CalisanHost = await hostAc(sec, temizlik);
    const cagir = await baglan(host, temizlik);
    expect(await cagir('hatirlatma.dene', { kanallar: ['telegram'] })).toMatchObject({ ok: true });
    await host.servisler.bildirim.tikle();
    const deneme = await bekle(() => tg.mesajlar.at(-1));
    tg.bas(deneme, 'Aldım');
    const plan = await bekle(async () => {
      const r = await cagir('hatirlatma.kaydet', {
        dilim: 'sabah', etkin: true, zamanlama: { saat: '08:00', kanallar: ['telegram'] },
        saglik: { ad: KANARYA, doz: KANARYA, not: KANARYA },
      });
      return r['ok'] === true ? r : undefined;
    });
    expect(plan).toMatchObject({ result: { sinif: 'saglik' } });

    // 4) 08:01: üretim döngüsü örneği oluşturur ve Telegram'a nötr metinle gönderir.
    durum.simdi = BASLANGIC + 2 * 60_000;
    const once = tg.mesajlar.length;
    await host.servisler.bildirim.tikle();
    const hatirlatma = await bekle(() => tg.mesajlar.length > once ? tg.mesajlar.at(-1) : undefined);
    expect(hatirlatma.text).toBe('Hatırlatma · Sabah');
    expect(hatirlatma.dugmeler.map((d) => d.text)).toEqual(['Aldım', 'Ertele']);
    expect(JSON.stringify(tg.mesajlar)).not.toContain(KANARYA);

    // 5) "Aldım" tek geçiş: ikinci basış (aynı jeton) durumu ve revizyonu değiştirmez.
    const liste = async () => ((await cagir('hatirlatma.liste', {}))['result'] as {
      hatirlatmalar: { durum: string; revizyon: number; islemKanali: string | null }[];
    }).hatirlatmalar;
    tg.bas(hatirlatma, 'Aldım');
    const alindi = await bekle(async () => (await liste()).find((h) => h.durum === 'alindi'));
    expect(alindi.islemKanali).toBe('telegram');
    const cevapSayisi = tg.cevaplar.length;
    tg.bas(hatirlatma, 'Aldım');
    await bekle(() => tg.cevaplar.length > cevapSayisi ? true : undefined);
    const son = (await liste()).filter((h) => h.durum === 'alindi');
    expect(son).toHaveLength(1);
    expect(son[0]?.revizyon).toBe(alindi.revizyon);

    // Sağlayıcı/süreç yok; ağ yalnız sahte Telegram.
    expect(surecler.cagrilar).toEqual([]);
    expect(s.query).not.toHaveBeenCalled();
    expect(tg.fetchFn.mock.calls.every(([u]) => String(u).startsWith('https://api.telegram.org/'))).toBe(true);
  });
});
