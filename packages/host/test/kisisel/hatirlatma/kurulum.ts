import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { MacCercevesiSemasi, type MacCercevesi, type MacEylem, type OfisYaml } from '@ofis/contracts';
import { z } from 'zod';
import { expect } from 'vitest';
import { fetchSarmalOlustur } from '../../../src/ag/fetchSarmal.js';
import { MacKanali } from '../../../src/bildirim/macKanali.js';
import { KayitModu } from '../../../src/cikis/kayitModu.js';
import { BellekAnahtarSaglayici } from '../../../src/kisisel/anahtar.js';
import { hatirlatmaServisiKur } from '../../../src/kisisel/hatirlatma/bildirim.js';
import { HATIRLATMA_KONUSU, telegramDurumDeposuKur } from '../../../src/kisisel/hatirlatma/depolar.js';
import { kasaAc } from '../../../src/kisisel/kasa.js';
import { OlayYazici } from '../../../src/olayYazici.js';
import { OutboxCalisani } from '../../../src/outbox/calisan.js';
import { OutboxDeposu, type OutboxKaydi } from '../../../src/outbox/depo.js';
import { aliciOzeti, OutboxPolitikasi } from '../../../src/outbox/politika.js';
import { TelegramGelenDinleyici } from '../../../src/telegram/gelen.js';
import { TelegramIstemci, type TelegramGuncelleme } from '../../../src/telegram/istemci.js';
import type { Tik } from '../../../src/zamanlayici/tik.js';
import { outboxDbAc } from '../../outbox/kurulum.js';

export const BASLANGIC = Date.parse('2026-11-22T04:59:00Z');
export const DK = 60_000;
export const KANARYA = 'KANARYA-ILAC-7f3a';
const SOHBET = 1111;
const BOT_KIMLIGI = '876543210';
const HASH = 'a'.repeat(64);

const GidenMesaj = z.strictObject({
  chat_id: z.literal(SOHBET), text: z.string(),
  reply_markup: z.strictObject({
    inline_keyboard: z.array(z.array(z.strictObject({ text: z.string(), callback_data: z.string() }))),
  }).optional(),
});

export function kur() {
  const dizin = mkdtempSync(join(tmpdir(), 'ilac-'));
  const yollar = { ortam: { OFIS_VERI_DIZINI: dizin } };
  const logYolu = join(dizin, 'host.log');
  const anahtar = new BellekAnahtarSaglayici();
  const durum = { simdi: BASLANGIC, main: true, telegram: true, dugmeli: true, yanitKaybi: false, bosaltmaHatasi: false };
  const ayar: NonNullable<NonNullable<OfisYaml['kisisel']>['ilac']> = {
    etkin: true, gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 1,
  };
  const mod = new KayitModu({ takmaAdlar: () => ({}) });
  const cerceveler: MacCercevesi[] = [];
  const istekler: { ad: string; govde: string }[] = [];
  const guncellemeler: TelegramGuncelleme[] = [];
  const mesajlar: { id: number; govde: z.infer<typeof GidenMesaj> }[] = [];
  let sayac = 100;
  let updateId = 0;
  const simdi = () => durum.simdi;
  const istemci = new TelegramIstemci({
    botToken: `${BOT_KIMLIGI}:AAH_YEREL_SAHTE_BOT_9876543210`, enFazla429Deneme: 0,
    fetchSarmal: fetchSarmalOlustur({
      cozumleFn: async () => ['203.0.113.1'],
      fetchFn: async (url, init) => {
        const ad = String(url).split('/').at(-1) ?? '';
        const govde = String(init?.body ?? '');
        istekler.push({ ad, govde });
        if (ad === 'sendMessage') {
          const mesaj = { id: ++sayac, govde: GidenMesaj.parse(JSON.parse(govde)) };
          mesajlar.push(mesaj);
          if (durum.yanitKaybi) {
            durum.yanitKaybi = false;
            return Response.json({ ok: false, error_code: 503, description: 'Sahte yanıt kaybı' }, { status: 503 });
          }
          return Response.json({ ok: true, result: { message_id: mesaj.id, chat: { id: SOHBET, type: 'private' } } });
        }
        if (ad === 'getUpdates') {
          const { offset = 0 } = z.object({ offset: z.int().optional() }).parse(JSON.parse(govde));
          if (durum.bosaltmaHatasi) return Response.json({ ok: false, error_code: 503 }, { status: 503 });
          return Response.json({ ok: true, result: guncellemeler.filter(g => g.update_id >= offset) });
        }
        return Response.json({ ok: true, result: true });
      },
    }),
  });

  function ac(yeniden = false, kayipAnahtar = false) {
    const db = outboxDbAc(join(dizin, 'ofis.db'));
    const kasa = kasaAc({
      yollar, anahtarSaglayici: kayipAnahtar ? new BellekAnahtarSaglayici() : anahtar,
      logger: satir => appendFileSync(logYolu, `${satir}\n`),
    });
    const depo = new OutboxDeposu(db);
    const yazici = new OlayYazici(db);
    const politika = new OutboxPolitikasi(db, kanal => kanal === 'mac' || durum.telegram
      ? { configHash: HASH, olaylar: [HATIRLATMA_KONUSU] } : null);
    if (!yeniden) for (const kanal of ['mac', 'telegram'] as const) {
      politika.kabulEt(yazici, {
        channel: kanal, configHash: HASH, olaylar: [HATIRLATMA_KONUSU], simdi: simdi(),
        aliciHash: aliciOzeti(kanal, kanal === 'mac' ? 'yerel' : String(SOHBET)),
      });
    }
    const mac = new MacKanali({ kayitModuAcik: () => mod.acik, adIzinli: () => ayar.macBildirimdeAd === true, saat: simdi });
    const servis = hatirlatmaServisiKur({
      db, depo, yazici, politika, kayitModu: mod, macKanali: mac, simdi, kasaAl: () => kasa, ayar: () => ayar,
      telegramHedefi: () => durum.telegram ? { istemci, chatId: SOHBET, botKimligi: BOT_KIMLIGI } : null,
      telegramDugmeliMi: () => durum.telegram && durum.dugmeli,
      uyanisBosalt: () => dinleyici.uyanisBosalt(),
    });
    const imlec = telegramDurumDeposuKur(db, BOT_KIMLIGI);
    const dinleyici = new TelegramGelenDinleyici({
      istemci, durumDeposu: imlec, jetonCozucu: servis.jetonCozucu, onEylem: servis.onEylem,
      simdiFn: simdi, dugmeYaniti: true, izinliChatId: SOHBET, izinliFromId: SOHBET,
    });
    const calisan = new OutboxCalisani({
      depo, politika, kayitModu: mod, yazici, saat: simdi, rastgele: () => 0,
      kanallar: { mac: servis.macHedefi, telegram: servis.telegramKanaliKur() },
    });
    let baglantiNo = 0;
    let kopar: (() => void) | undefined;
    function bagla() {
      durum.main = true;
      mac.abone({
        baglantiNo: ++baglantiNo,
        cerceveGonder(c) { cerceveler.push(MacCercevesiSemasi.parse(c)); return true; },
        kapaninca(fn) { kopar = fn; },
      });
    }
    if (durum.main) bagla();
    return {
      db, kasa, depo, yazici, servis, dinleyici, imlec, calisan, bagla, mac,
      kopar() { durum.main = false; kopar?.(); },
      goster(id: string) { return mac.sonucAl(baglantiNo, { outboxId: id, gosterildi: true }); },
      macYanit(id: string, yanit: MacEylem) { return mac.sonucAl(baglantiNo, { outboxId: id, yanit }); },
      kapat() { servis.kapat(); yazici.kapat(); kasa.kapat(); db.kapat(); },
    };
  }

  let ortam = ac();
  function telegramYanit(eylem: 'Aldım' | 'Ertele', sec: { mesaj?: number; chat?: number; from?: number; id?: number } = {}) {
    const mesaj = sec.mesaj === undefined ? mesajlar.at(-1) : mesajlar.find(m => m.id === sec.mesaj);
    const dugme = mesaj?.govde.reply_markup?.inline_keyboard.flat().find(d => d.text === eylem);
    if (!mesaj || !dugme) throw new Error('Test Telegram düğmesi bulunamadı');
    const id = sec.id ?? ++updateId;
    guncellemeler.push({
      update_id: id, callback_query: {
        id: String(id), from: { id: sec.from ?? SOHBET },
        message: { message_id: mesaj.id, chat: { id: sec.chat ?? SOHBET, type: 'private' }, date: durum.simdi / 1000 },
        data: dugme.callback_data,
      },
    });
    return id;
  }

  const macBildirimleri = () => cerceveler.flatMap(c => c.tur === 'bildirim.mac' ? [c.yuk] : []);
  async function tik(sec: Partial<Omit<Tik, 'simdi'>> = {}) {
    await ortam.servis.tik({ simdi: durum.simdi, acilis: false, uykudanDondu: false, ...sec });
    await ortam.calisan.tik();
  }

  return {
    get ortam() { return ortam; },
    dizin, logYolu, ayar, durum, mod, istekler, cerceveler, mesajlar, guncellemeler,
    macBildirimleri, telegramYanit, tik,
    satirlar: () => ortam.db.all<OutboxKaydi>('SELECT * FROM notification_outbox ORDER BY rowid'),
    async dogrula() {
      const sonuc = await ortam.servis.dene();
      expect(sonuc.denemeler).toHaveLength(durum.telegram ? 2 : 1);
      await tik();
      const deneme = macBildirimleri().at(-1);
      if (!deneme) throw new Error('Mac denemesi çıkmadı');
      expect(ortam.goster(deneme.outboxId).kabul).toBe(true);
      expect(ortam.macYanit(deneme.outboxId, 'aldim').kabul).toBe(true);
      if (durum.telegram) {
        telegramYanit('Aldım');
        await ortam.dinleyici.uyanisBosalt();
      }
    },
    kaydet: (kanallar?: ('mac' | 'telegram')[], saat = '08:00') => ortam.servis.kaydet({
      dilim: 'sabah', etkin: true, zamanlama: { saat, ...(kanallar ? { kanallar } : {}) },
      saglik: { ad: KANARYA, doz: KANARYA, not: KANARYA },
    }),
    yenidenBaslat(kayipAnahtar = false) { ortam.kapat(); ortam = ac(true, kayipAnahtar); },
    kapat() { ortam.kapat(); rmSync(dizin, { recursive: true, force: true }); },
  };
}
