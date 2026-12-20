// Telegram askıda (TELEGRAM_ACIK=false): host Telegram'a hiç ağ çağrısı yapmaz, bekleyen Telegram satırı
// iptal olur, yalnız Telegram'lı ilaç planı Mac'e düşer; telefon PIN'i çalışmaya devam eder.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi, TELEGRAM_ACIK, type OfisYaml } from '@ofis/contracts';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agKur } from '../../src/baslat/showcase.js';
import { uretimPolitikaKaynagi } from '../../src/baslat/bildirim.js';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { MacKanali } from '../../src/bildirim/macKanali.js';
import { dbAc } from '../../src/db.js';
import { hatirlatmaServisiKur } from '../../src/kisisel/hatirlatma/bildirim.js';
import { HATIRLATMA_KONUSU } from '../../src/kisisel/hatirlatma/depolar.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { OutboxDeposu } from '../../src/outbox/depo.js';
import { aliciOzeti, OutboxPolitikasi } from '../../src/outbox/politika.js';
import { telegramAcikMi, telegramGorunumu } from '../../src/telegram/anahtar.js';
import { acikYaml, baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from '../entegrasyon/yardimci.js';
import { DK, kur } from '../kisisel/hatirlatma/kurulum.js';

vi.setConfig({ testTimeout: 60_000 });

const BOT = '876543210:AAH_YEREL_SAHTE_BOT_9876543210';
const TELEGRAM = 'telegram: {etkin: true, sir: ofis.telegram.bot, sohbetSir: ofis.telegram.sohbet, olaylar: [payment_due]}';

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'tgk-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

describe('telegram anahtarı', () => {
  it('varsayılan kapalı; dikiş açabilir', () => {
    expect(TELEGRAM_ACIK).toBe(false);
    expect(telegramAcikMi({})).toBe(false);
    expect(telegramAcikMi({ telegramAcik: true })).toBe(true);
  });

  it('kapalı görünüm telegram bloğunu düşürür, aynı ham nesne için aynı kopyayı verir', () => {
    const ham = { surum: 4, telegram: { etkin: true } } as unknown as OfisYaml;
    let guncel: OfisYaml | null = ham;
    const gor = telegramGorunumu(() => guncel, false);
    const ilk = gor();
    expect(ilk).not.toBe(ham);
    expect(ilk?.telegram).toBeUndefined();
    expect(ham.telegram).toBeDefined();
    expect(gor()).toBe(ilk);
    guncel = { ...ham };
    expect(gor()).not.toBe(ilk);
    guncel = null;
    expect(gor()).toBeNull();
    const acik = (): OfisYaml | null => ham;
    expect(telegramGorunumu(acik, true)).toBe(acik);
  });

  it('kapalıyken ağ çıkışında api.telegram.org hedefi yok', () => {
    expect(() => agKur(null, {}).hedefTemelUrl('telegram')).toThrow();
    expect(agKur(null, { telegramAcik: true }).hedefTemelUrl('telegram')).toBe('https://api.telegram.org');
  });
});

describe('telegram kapalı host', () => {
  it('ağ yok, bot/sohbet okunmaz, bot yazımı reddedilir, PIN yazılır, bekleyen satır iptal', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p, TELEGRAM));
    const s = sahteleriKur();
    const sirYazici = new BellekSirYazici();
    const okunan: string[] = [];
    const temel = hostSecenekleri(k, s);
    const sec = { ...temel, servis: { ...temel.servis, sirYazici, sirOku: (ad: string) => {
      okunan.push(ad);
      return ad === 'ofis.telegram.bot' ? BOT : ad === 'ofis.telegram.sohbet' ? '123456' : sirYazici.degerler.get(ad) ?? null;
    } } };
    const ilk = await hostAc(sec, temizlik);
    await ilkKurulumuOnayla(await baglan(ilk, temizlik));
    await ilk.kapat();

    // Telegram açıkken kabul edilmiş politika + bekleyen satır (askıya alınmadan önceki durum).
    const veri = OfisYamlSemasi.parse(parse(await readFile(k.yamlYolu, 'utf8')));
    const db = dbAc(ilk.yollar.ofisDb);
    const yazici = new OlayYazici(db);
    const kaynak = uretimPolitikaKaynagi(() => veri, () => true);
    const revizyon = new OutboxPolitikasi(db, kaynak).kabulEt(yazici, {
      channel: 'telegram', configHash: kaynak('telegram')?.configHash ?? '', aliciHash: aliciOzeti('telegram', '123456'),
      olaylar: ['payment_due'], simdi: Date.now(),
    });
    const outboxId = new OutboxDeposu(db).olaylaEkle(yazici, {
      dedupeKey: 'test:askida', topic: 'payment_due', channel: 'telegram', sensitivity: 'is',
      policyRevision: revizyon, refId: 'pay-1', payload: { kalanGun: 3 },
    }, Date.now());
    yazici.kapat();
    db.kapat();

    const host = await hostAc(sec, temizlik);
    const cagir = await baglan(host, temizlik);
    await host.servisler.bildirim.tikle();
    expect(host.servisler.bildirim.depo.al(outboxId ?? '')?.status).toBe('iptal');

    okunan.length = 0;
    expect(await cagir('baglanti.durum', {})).toMatchObject({
      ok: true, result: { telegram: { yapilandirma: 'yok', bot: 'yok', botAdi: null, sohbet: 'yok', pin: 'yok' } },
    });
    expect(okunan.filter((ad) => ad === 'ofis.telegram.bot' || ad === 'ofis.telegram.sohbet')).toEqual([]);
    expect(await cagir('baglanti.telegramBotYaz', { token: BOT }))
      .toMatchObject({ ok: false, hata: { kod: 'telegram_erisilemedi' } });
    expect(await cagir('baglanti.telegramEslemeBaslat', {}))
      .toMatchObject({ ok: false, hata: { kod: 'telegram_erisilemedi' } });
    expect(sirYazici.degerler.has('ofis.telegram.bot')).toBe(false);

    expect(await cagir('baglanti.telegramPinAyarla', { pin: '482913' })).toMatchObject({ ok: true });
    expect(sirYazici.degerler.get('ofis.telegram.pin')).toMatch(/^s1\./);
    expect(await cagir('baglanti.durum', {})).toMatchObject({ ok: true, result: { telegram: { pin: 'var' } } });

    expect(s.fetch.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('telegram.org'))).toEqual([]);
  });
});

describe('telegram kapalıyken ilaç hatırlatması', () => {
  it.each([
    [false, ['mac']],
    [true, ['telegram']],
  ] as const)('yalnız Telegram\'lı plan (açık: %s) %j kanalına kuyruğa alınır', async (acik, beklenen) => {
    const k = kur();
    try {
      await k.dogrula();
      await k.kaydet(['telegram']);
      const once = k.satirlar().length;
      // Aynı veritabanı ve kasa üstünde anahtarı verilmiş ikinci servis.
      const politika = new OutboxPolitikasi(k.ortam.db, () => ({ configHash: 'a'.repeat(64), olaylar: [HATIRLATMA_KONUSU] }));
      const servis = hatirlatmaServisiKur({
        db: k.ortam.db, depo: k.ortam.depo, yazici: k.ortam.yazici, politika, kayitModu: k.mod,
        macKanali: new MacKanali({ kayitModuAcik: () => false, adIzinli: () => false }),
        simdi: () => k.durum.simdi, kasaAl: () => k.ortam.kasa, ayar: () => k.ayar, telegramAcik: () => acik,
      });
      try {
        k.durum.simdi += DK;
        await servis.tik({ simdi: k.durum.simdi, acilis: false, uykudanDondu: false });
        expect(k.satirlar().slice(once).map((r) => r.channel)).toEqual(beklenen);
      } finally {
        servis.kapat();
      }
    } finally {
      k.kapat();
    }
  });
});
