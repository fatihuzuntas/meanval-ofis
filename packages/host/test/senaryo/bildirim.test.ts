// Senaryo SIR-05, SIR-06, SIR-07: gerçek `hostBaslat` + sahte saat + sahte Showcase finans + sahte Telegram.
// Ödeme planından Mac vade hatırlatması (ad/tutar sızmaz, tek gönderim, ödenince iptal), grup teslimi ve
// yeniden deneme olayları, ilgisiz Telegram alanı değişikliğinin politikayı düşürmemesi. Ağ ve süreç yok.
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import type { CalisanHost } from '../../src/main.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { OutboxCalisani } from '../../src/outbox/calisan.js';
import { OutboxDeposu } from '../../src/outbox/depo.js';
import { aliciOzeti, OutboxPolitikasi } from '../../src/outbox/politika.js';
import { OZET_KONUSU, gunlukOzetKuyrugaAl } from '../../src/ozet/kuyruk.js';
import { SimdiIsBildirimleri } from '../../src/simdi/bildirim.js';
import { bekleyenOnaySayisi } from '../../src/simdi/depo.js';
import { acikYaml, baglan, bosFinansYaniti, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur, SHOWCASE } from '../entegrasyon/yardimci.js';
import { AN, m5Db, m5Outbox } from '../simdi/kurulum.js';
import { macPolitikaKabul, sahteMacBagla } from '../yardimci/mac.js';

vi.setConfig({ testTimeout: 60_000 });

const BOT = '876543210:AAH_YEREL_SAHTE_BOT_9876543210';
const SOHBET = 2222;
const KANARYA = 'KANARYA';
const SAAT = 3_600_000;
// 2026-11-23 08:50 İstanbul.
const BASLANGIC = Date.parse('2026-11-23T05:50:00Z');
const istanbul = (iso: string) => Date.parse(`${iso}+03:00`);

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'sib-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

type Cagir = (method: string, params?: unknown) => Promise<Record<string, unknown>>;
const sonuc = <T>(r: Record<string, unknown>): T => {
  if (r['ok'] !== true) throw new Error(`RPC hatası: ${JSON.stringify(r['hata'])}`);
  return r['result'] as T;
};

function odeme(id: string, vade: string, kalanGun: number, hizmet: string | null = null) {
  const durum = kalanGun < 0 ? 'gecikti' : 'bekliyor';
  return {
    source: 'payment', source_id: id, customer_id: `musteri-${id}`, customer_name: `${KANARYA} Müşteri`,
    label: `${KANARYA} taksit kanarya@ornek.com`, due_date: vade, days_left: kalanGun,
    window: kalanGun < 0 ? 'gecikmis' : kalanGun === 0 ? 'bugun' : kalanGun <= 7 ? '1_7' : '8_30',
    amount: 25_000, currency: 'TRY', service_id: hizmet, linked_payment_ids: [], in_totals: true,
    domain_expiry_date: null, service_type: null, status: durum, stored_status: durum,
  };
}

/** Telegram satırı (`olaylar`) ve ek alanlarla açık ofis.yaml. */
function telegramYaml(olaylar: string[], ek = '') {
  return (projeYolu: string) => acikYaml(projeYolu,
    `telegram: {etkin: true, sir: ofis.telegram.bot, sohbetSir: ofis.telegram.sohbet, olaylar: [${olaylar.join(', ')}]${ek}}`);
}

async function kur(olaylar: string[], ek = '') {
  const k = await kurulumHazirla(kok, telegramYaml(olaylar, ek));
  const durum = { simdi: BASLANGIC, odemeler: [] as unknown[], telegramHata: false };
  const mesajlar: string[] = [];
  const s = sahteleriKur();
  s.fetch.mockImplementation(async (girdi, init) => {
    const url = String(girdi instanceof Request ? girdi.url : girdi);
    if (url.startsWith(`${SHOWCASE}/api/office/v1/finance-summary`)) {
      const gun = new Date(durum.simdi + 3 * SAAT).toISOString().slice(0, 10);
      return Response.json({ ...(bosFinansYaniti() as object), request_id: randomUUID(),
        as_of: new Date(durum.simdi).toISOString(), business_date: gun, payments: durum.odemeler });
    }
    if (url.startsWith('https://api.telegram.org/')) {
      const ad = url.split('/').at(-1) ?? '';
      if (ad === 'sendMessage') {
        if (durum.telegramHata) return Response.json({ ok: false, error_code: 500, description: 'sahte' }, { status: 500 });
        mesajlar.push(String((JSON.parse(String(init?.body ?? '{}')) as { text?: unknown }).text));
        return Response.json({ ok: true, result: { message_id: mesajlar.length, chat: { id: SOHBET, type: 'private' } } });
      }
      if (ad === 'getUpdates') {
        await new Promise((coz) => setTimeout(coz, 20));
        return Response.json({ ok: true, result: [] });
      }
      return Response.json({ ok: true, result: true });
    }
    return new Response('{}', { status: 404 });
  });
  const temel = hostSecenekleri(k, s);
  const sec = { ...temel, servis: {
    ...temel.servis, saat: () => durum.simdi, telegramAcik: true,
    sirOku: (ad: string) => (ad === 'ofis.telegram.bot' ? BOT : ad === 'ofis.telegram.sohbet' ? String(SOHBET) : null),
  } };
  const host = await hostAc(sec, temizlik);
  const cagir = await baglan(host, temizlik);
  await ilkKurulumuOnayla(cagir);
  return { k, s, host, cagir, durum, mesajlar };
}

async function politikaKabul(cagir: Cagir) {
  const kart = sonuc<{ configHash: string; olaylar: string[] }>(await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' }));
  return sonuc<{ kabul: { revizyon: string } | null }>(await cagir('bildirim.politikaKabul', {
    kanal: 'telegram', karar: 'kabul', configHash: kart.configHash, olaylar: kart.olaylar,
  }));
}

function oku<T extends object>(host: CalisanHost, sql: string, ...p: (string | number)[]): T[] {
  const db = dbAc(host.yollar.ofisDb);
  try {
    return db.all<T>(sql, ...p);
  } finally {
    db.kapat();
  }
}

async function olaylar(host: CalisanHost, tur: string): Promise<string[]> {
  host.yazici.flush();
  return oku<{ payload: string }>(host, 'SELECT payload FROM event WHERE type = ? ORDER BY id', tur)
    .map((s) => (JSON.parse(s.payload) as { outboxId: string }).outboxId);
}

describe('SIR-05 ödeme planından Mac tahsilat hatırlatması', () => {
  it('09.00 kapısı, nötr yük, tek gösterim ve ödenen bekleyen bildirimin iptali', async () => {
    const { host, cagir, durum, mesajlar } = await kur(['payment_due']);
    const mac = sahteMacBagla(host.servisler.macKanali);
    durum.odemeler = [odeme('p1', '2026-11-26', 3), odeme('p2', '2026-11-21', -2)];
    await macPolitikaKabul(cagir);
    sonuc(await cagir('finans.yenile', { elle: true }));
    expect(JSON.stringify(sonuc(await cagir('vade.liste', {})))).toContain('p1');

    durum.simdi = istanbul('2026-11-23T08:59:00');
    await host.servisler.bildirim.tikle();
    expect(mac.yukler).toEqual([]);
    expect(oku(host, "SELECT id FROM notification_outbox WHERE topic = 'payment_due'")).toEqual([]);

    durum.simdi = istanbul('2026-11-23T09:00:00');
    await host.servisler.bildirim.tikle();
    expect(mac.yukler).toHaveLength(2);
    for (const yuk of mac.yukler) expect(yuk).toEqual({ outboxId: yuk.outboxId, tur: 'vade', eylemler: [] });
    mac.gosterildi();
    expect(oku(host, "SELECT payload_json FROM notification_outbox WHERE ref_id = 'p1'")).toEqual([{ payload_json: '{}' }]);

    durum.simdi = istanbul('2026-11-24T08:58:00');
    sonuc(await cagir('finans.yenile', { elle: true }));
    durum.simdi = istanbul('2026-11-24T09:00:00');
    await host.servisler.bildirim.tikle();
    expect(mac.yukler).toHaveLength(2);

    host.sunucu.kayitModu.ayarla(true);
    expect(JSON.stringify(await cagir('vade.liste', {}))).not.toContain(KANARYA);

    durum.simdi = istanbul('2026-11-26T08:58:00');
    sonuc(await cagir('finans.yenile', { elle: true }));
    durum.simdi = istanbul('2026-11-26T09:00:00');
    await host.servisler.bildirim.tikle();
    expect(oku(host, "SELECT status FROM notification_outbox WHERE ref_id = 'p1' AND status = 'bekliyor'")).toHaveLength(1);
    durum.odemeler = [odeme('p2', '2026-11-21', -5)];
    durum.simdi = istanbul('2026-11-26T09:01:00');
    sonuc(await cagir('finans.yenile', { elle: true }));
    host.sunucu.kayitModu.ayarla(false);
    await host.servisler.bildirim.tikle();
    expect(oku(host, "SELECT status FROM notification_outbox WHERE ref_id = 'p1' AND status = 'bekliyor'")).toEqual([]);
    expect(oku(host, "SELECT status FROM notification_outbox WHERE ref_id = 'p1' AND status = 'iptal'")).toHaveLength(1);
    expect(mac.yukler).toHaveLength(2);
    expect(mesajlar).toEqual([]);
  });
});

describe('SIR-06 bildirim teslim tutarlılığı', () => {
  it('bağlı vadelerin her biri Mac gösterimi ve notification.sent olayı alır (host)', async () => {
    const { host, cagir, durum, mesajlar } = await kur(['payment_due', 'approval_pending']);
    const mac = sahteMacBagla(host.servisler.macKanali);
    durum.odemeler = ['g1', 'g2', 'g3'].map((id) => odeme(id, '2026-11-26', 3, 'hizmet-ortak'));
    await macPolitikaKabul(cagir);
    sonuc(await cagir('finans.yenile', { elle: true }));
    durum.simdi = istanbul('2026-11-23T09:00:00');
    await host.servisler.bildirim.tikle();
    expect(mac.yukler).toHaveLength(3);
    mac.gosterildi();
    await host.servisler.bildirim.tikle();
    const satirlar = oku<{ id: string; status: string }>(host, "SELECT id, status FROM notification_outbox WHERE topic = 'payment_due'");
    expect(satirlar.map((s) => s.status)).toEqual(['gonderildi', 'gonderildi', 'gonderildi']);
    expect((await olaylar(host, 'notification.sent')).sort()).toEqual(satirlar.map((s) => s.id).sort());
    expect(mesajlar).toEqual([]);
  });

  it('kusur 8: grup tek mesajla gidince 3 satırın her biri notification.sent olayı alır (çalışan)', async () => {
    const b = m5Outbox();
    try {
      const sent: string[] = [];
      const yazici = { yaz: (o: { type: string; outboxId?: string }) => { if (o.type === 'notification.sent' && o.outboxId) sent.push(o.outboxId); } };
      const kayitModu = new KayitModu({ takmaAdlar: () => ({}) });
      const mesaj: string[] = [];
      const hedef = {
        aliciHash: aliciOzeti('telegram', '123456'),
        gonder: async () => ({ durum: 'iptal' as const }),
        vade: {
          satir: (k: { id: string }) => ({ text: k.id }),
          gonder: async (text: string) => { mesaj.push(text); return { durum: 'teslim' as const, kanalRef: '1' }; },
        },
      };
      const izin = b.politika.izin('telegram', 'approval_pending');
      for (const n of [1, 2, 3]) {
        b.depo.ekle({ dedupeKey: `vade:payment:x${n}:2026-11-26:7:telegram`, topic: 'approval_pending', channel: 'telegram',
          sensitivity: 'is', policyRevision: izin?.revizyon ?? '' }, AN);
      }
      b.db.exec('ALTER TABLE notification_outbox ADD COLUMN vade_teslim_grubu TEXT');
      b.db.run("UPDATE notification_outbox SET vade_teslim_grubu = 'g'");
      const calisan = new OutboxCalisani({
        depo: b.depo, politika: b.politika, kayitModu, saat: () => AN, kanallar: { telegram: () => hedef },
        yazici: yazici as unknown as OlayYazici,
      });
      await calisan.tik();
      expect(mesaj).toHaveLength(1);
      const idler = b.db.all<{ id: string }>("SELECT id FROM notification_outbox WHERE status = 'gonderildi'").map((s) => s.id);
      expect(idler).toHaveLength(3);
      expect(sent.sort()).toEqual(idler.sort());
    } finally {
      b.kapat();
    }
  });

  it('5 hata sonrası başarısız; bildirim.yenidenDene durumu olayla görünür kılar ve yeniden gönderir', async () => {
    const { host, cagir, durum, mesajlar } = await kur(['payment_due']);
    const kabul = await politikaKabul(cagir);
    if (kabul.kabul === null) throw new Error('Politika kabulü eksik');
    durum.telegramHata = true;
    durum.simdi = istanbul('2026-11-23T09:00:00');
    host.servisler.bildirim.depo.olaylaEkle(host.yazici, {
      dedupeKey: 'test:r1', channel: 'telegram', topic: 'payment_due', sensitivity: 'is', refId: 'r1',
      policyRevision: kabul.kabul.revizyon, payload: { vadeTarihi: '2026-11-26' },
    }, durum.simdi);
    for (let i = 0; i < 5; i++) {
      await host.servisler.bildirim.tikle();
      durum.simdi += 3 * 60_000;
    }
    const [satir] = oku<{ id: string; status: string }>(host, "SELECT id, status FROM notification_outbox WHERE ref_id = 'r1'");
    expect(satir?.status).toBe('teslim_edilemedi');
    expect(await olaylar(host, 'notification.failed')).toEqual([satir?.id]);

    durum.telegramHata = false;
    expect(sonuc(await cagir('bildirim.yenidenDene', { outboxId: satir?.id }))).toEqual({ yenidenKuyrukta: true });
    // Teslim sekmesi son olaya bakar: yeniden kuyruğa alma olay yazmalı (yoksa "Başarısız" kalır).
    expect((await olaylar(host, 'notification.queued')).filter((id) => id === satir?.id)).toHaveLength(2);
    await host.servisler.bildirim.tikle();
    expect(mesajlar).toEqual(['Ödeme vadesi · 3 gün kaldı']);
    expect(await olaylar(host, 'notification.sent')).toEqual([satir?.id]);
  });

  it('intake onayı (task_id NULL) bilerek bildirilmez; Telegram sayacı Şu An sayacıyla aynı', () => {
    const b = m5Outbox();
    try {
      const bildirim = new SimdiIsBildirimleri(b.db, b);
      b.db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t', ?, 'kullanici', 'gizli', 'p', 'suruyor')", AN);
      b.db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s', 't', 0, 'c', 'gizli', 'onay_bekliyor')");
      b.db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, org_id)
        VALUES ('r', 's', 1, 'demo', 'demo', '/sahte', 'hash', 'onay_bekliyor', 'meanval')`);
      b.yazici.onayYaz({ type: 'onay.bekliyor', ts: AN, gorevId: 't', onayId: 'git-onayi', ozet: 'gizli' }, (db) => {
        db.run(`INSERT INTO approval(id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at)
          VALUES ('git-onayi', 'r', 't', 'dis_eylem', 'git.push', 'gizli', '{}', 'bekliyor', ?)`, AN);
      });
      // İş Kabul kartı: görevsiz, koşusuz `db.canli` onayı (intake/kaydet.ts).
      b.db.run(`INSERT INTO approval (id, kind, action_type, summary, input_json, status, requested_at)
        VALUES ('intake-onayi', 'dis_eylem', 'db.canli', 'Showcase yazımı', '{}', 'bekliyor', ?)`, AN);
      bildirim.tik(AN);
      bildirim.tik(AN + 61 * 60_000);
      const satirlar = b.db.all<{ ref_id: string; payload_json: string }>("SELECT ref_id, payload_json FROM notification_outbox WHERE topic = 'approval_pending'");
      expect(satirlar.map((s) => s.ref_id)).toEqual(['git-onayi']);
      const sayac = (JSON.parse(satirlar[0]?.payload_json ?? '{}') as { bekleyen: number }).bekleyen;
      expect(sayac).toBe(bekleyenOnaySayisi(b.db, {}));
      expect(sayac).toBe(1);
    } finally {
      b.kapat();
    }
  });
});

describe('SIR-07 Telegram politikası ve günlük özet', () => {
  it('ilgisiz telegram alanı (uzaktanCalistir) eklenince politika düşmez, bekleyen satırlar iptal edilmez', async () => {
    const { k, host, cagir, durum } = await kur(['payment_due', 'approval_pending', 'gunluk_ozet'], ", gunlukOzet: '08:00'");
    durum.odemeler = [odeme('b1', '2026-11-26', 3)];
    await politikaKabul(cagir);
    sonuc(await cagir('finans.yenile', { elle: true }));
    durum.telegramHata = true;
    durum.simdi = istanbul('2026-11-23T09:00:00');
    await host.servisler.bildirim.tikle();
    expect(oku(host, "SELECT id FROM notification_outbox WHERE status = 'bekliyor'").length).toBeGreaterThan(0);

    const eski = await readFile(k.yamlYolu, 'utf8');
    await writeFile(k.yamlYolu, eski.replace("gunlukOzet: '08:00'", "gunlukOzet: '08:00', uzaktanCalistir: {crm-vitrin: dev}"));
    const bant = sonuc<{ bekleyenOzet: string | null }>(await cagir('config.yenidenYukle', {}));
    if (bant.bekleyenOzet !== null) {
      expect(sonuc(await cagir('config.kalkanOnayla', { ozet: bant.bekleyenOzet, karar: 'kabul' }))).toEqual({ uygulandi: true });
    }
    durum.simdi += 60_000;
    await host.servisler.bildirim.tikle();
    expect(oku(host, "SELECT id FROM notification_outbox WHERE status = 'iptal'")).toEqual([]);
    const kart = sonuc<{ kabul: unknown }>(await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' }));
    expect(kart.kabul).not.toBeNull();
  });

  // Kusur 11: `telegram.gunlukOzet` kuyruğa alma ve pencere sınırlarına bağlı.
  it("gunlukOzet '08:00': özet 08:50'de kuyruğa girer, 09:05'te ikinci satır açılmaz (host)", async () => {
    const { host, cagir, durum } = await kur(['gunluk_ozet'], ", gunlukOzet: '08:00'");
    durum.telegramHata = true;
    await politikaKabul(cagir);
    await host.servisler.bildirim.tikle();
    expect(oku(host, "SELECT id FROM notification_outbox WHERE topic = 'gunluk_ozet'")).toHaveLength(1);
    durum.simdi = istanbul('2026-11-23T09:05:00');
    await host.servisler.bildirim.tikle();
    expect(oku(host, "SELECT id FROM notification_outbox WHERE topic = 'gunluk_ozet'")).toHaveLength(1);
  });

  it('politika gerçekten değişip yeniden kabul edilince o günün iptal olmuş özeti kaybolmaz', () => {
    const db = m5Db();
    const b = { db, depo: new OutboxDeposu(db) };
    let hash = 'a'.repeat(64);
    const politika = new OutboxPolitikasi(db, () => ({ configHash: hash, olaylar: [OZET_KONUSU] }));
    const yazici = new OlayYazici(db);
    try {
      const kabul = (an: number) => politika.kabulEt(yazici, { channel: 'telegram', configHash: hash, aliciHash: 'b'.repeat(64), olaylar: [OZET_KONUSU], simdi: an });
      kabul(istanbul('2026-11-22T07:00:00'));
      const id = gunlukOzetKuyrugaAl(b.depo, politika, yazici, istanbul('2026-11-23T09:05:00'));
      expect(id).not.toBeNull();
      // Alıcı değişti → satır iptal (çalışan yolu); kullanıcı yeni kartı kabul eder.
      db.run("UPDATE notification_outbox SET status = 'iptal', next_attempt_at = NULL WHERE id = ?", id ?? '');
      hash = 'c'.repeat(64);
      kabul(istanbul('2026-11-23T10:00:00'));
      gunlukOzetKuyrugaAl(b.depo, politika, yazici, istanbul('2026-11-23T10:01:00'));
      expect(db.all("SELECT status FROM notification_outbox WHERE topic = 'gunluk_ozet' AND status = 'bekliyor'")).toHaveLength(1);
      // Aynı revizyonda tekrar canlanmaz (döngü yok).
      db.run("UPDATE notification_outbox SET status = 'iptal', next_attempt_at = NULL WHERE topic = 'gunluk_ozet'");
      gunlukOzetKuyrugaAl(b.depo, politika, yazici, istanbul('2026-11-23T10:02:00'));
      expect(db.all("SELECT status FROM notification_outbox WHERE topic = 'gunluk_ozet' AND status = 'bekliyor'")).toEqual([]);
    } finally {
      yazici.kapat();
      db.kapat();
    }
  });
});
