import { OfisYamlSemasi, type TelegramOlayTuru } from '@ofis/contracts';
import { fetchSarmalOlustur } from '../../src/ag/fetchSarmal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { sozlukOlustur } from '../../src/cikis/sozluk.js';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { kayitModu002 } from '../../src/migrations/002_kayit_modu.js';
import { m1aOutbox004 } from '../../src/migrations/004_m1a_outbox.js';
import { bildirimPolitikaGecis010 } from '../../src/migrations/010_bildirim_politika_gecis.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { OutboxCalisani, type KanalHedefi } from '../../src/outbox/calisan.js';
import { OutboxDeposu } from '../../src/outbox/depo.js';
import { aliciOzeti, OutboxPolitikasi, telegramPolitikaKaynagi } from '../../src/outbox/politika.js';
import { telegramKanaliOlustur } from '../../src/outbox/telegram.js';
import { ozetKaynagiOlustur } from '../../src/ozet/anlik.js';

export const BASLANGIC = Date.parse('2026-11-22T06:00:00Z');
export const GERCEK_AD = 'Kuzey Teknoloji';
export const SOHBET = '-1234567890123';
export const BOT = '123456789:AAH_SAHTE_BOT_0123456789abcdef';
export const KONULAR = ['gunluk_ozet', 'payment_due', 'service_expiring', 'bill_due'] as const;

export function outboxDbAc(yol = ':memory:') {
  const db = dbAc(yol);
  // 003 ve 005-009 başka iş akışlarına ait. Bu fixture gerçek çekirdek, 004 ve 010 şemalarını kullanır.
  const bos = (surum: number) => ({ surum, ad: `test_fixture_${surum}`, uygula: () => undefined });
  migrationUygula(db, [cekirdek001, kayitModu002, bos(3), m1aOutbox004, ...[5, 6, 7, 8, 9].map(bos), bildirimPolitikaGecis010]);
  return db;
}

interface KurulumSecenekleri {
  yol?: string;
  fetchFn: typeof globalThis.fetch;
  telegramHedefi?: (telegram: KanalHedefi) => KanalHedefi;
  zamanAsimiMs?: number;
  mac?: KanalHedefi;
  ozelVadeIzinli?: (kimlik: string) => boolean;
}

export function kur(sec: KurulumSecenekleri) {
  const db = outboxDbAc(sec.yol);
  const yazici = new OlayYazici(db);
  const depo = new OutboxDeposu(db);
  const ayar = OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Ofis' },
    kurumlar: { meanval: { ad: GERCEK_AD, takmaAd: 'Kurum A' }, kisisel: { ad: 'Kişisel' } },
    projeler: { 'proje-kuzey': { kurum: 'meanval', ad: 'Gizli Müşteri Projesi', takmaAd: 'Proje A', hassas: true, durum: 'aktif' } },
    telegram: { etkin: true, sir: 'ofis.telegram.bot', sohbetSir: 'ofis.telegram.sohbet', olaylar: KONULAR },
  });
  const mod = new KayitModu({ takmaAdlar: () => sozlukOlustur(ayar) });
  const durum = { simdi: BASLANGIC, configHash: 'a'.repeat(64), sohbet: SOHBET };
  const politika = new OutboxPolitikasi(db, (kanal) => kanal === 'mac'
    ? { configHash: durum.configHash, olaylar: KONULAR }
    : telegramPolitikaKaynagi(() => ayar, () => durum.configHash)(kanal));
  const telegram = telegramKanaliOlustur({
    etkin: () => ayar, kayitModu: mod, ozet: ozetKaynagiOlustur({ db, etkin: () => ayar }),
    saat: () => durum.simdi,
    sirOku: (ad) => ad === ayar.telegram?.sir ? BOT : durum.sohbet,
    fetchSarmal: fetchSarmalOlustur({ fetchFn: sec.fetchFn, cozumleFn: async () => ['203.0.113.1'] }),
    ...(sec.ozelVadeIzinli === undefined ? {} : { ozelVadeIzinli: sec.ozelVadeIzinli }),
    ...(sec.zamanAsimiMs === undefined ? {} : { zamanAsimiMs: sec.zamanAsimiMs }),
  });
  const calisan = new OutboxCalisani({
    depo, politika, kayitModu: mod, yazici, saat: () => durum.simdi, rastgele: () => 0.5,
    kanallar: { telegram: sec.telegramHedefi?.(telegram) ?? telegram, ...(sec.mac === undefined ? {} : { mac: sec.mac }) },
  });
  const onayla = (olaylar: readonly TelegramOlayTuru[] = KONULAR, channel: 'telegram' | 'mac' = 'telegram') => politika.kabulEt(yazici, {
    channel, olaylar, simdi: durum.simdi, configHash: durum.configHash,
    aliciHash: aliciOzeti(channel, channel === 'telegram' ? durum.sohbet : 'yerel'),
  });
  return {
    db, yazici, depo, mod, ayar, durum, politika, calisan, onayla,
    kapat() { yazici.kapat(); db.kapat(); },
  };
}

export function telegramBasari(sira = 10): Response {
  return Response.json({ ok: true, result: { message_id: sira, chat: { id: Number(SOHBET) } } });
}
