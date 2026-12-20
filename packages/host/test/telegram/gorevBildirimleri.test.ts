// TY-5 kalıcı görev bitiş bildirimi: Telegram'dan açılan görevin bitişi host yeniden başlasa da
// teslim edilir, çift teslim olmaz. Dosya DB'si kapatılıp yeniden açılır (gerçek yeniden başlatma);
// sahte yayıncı ve gönderici, ağ yok.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { OnayJetonDeposu } from '../../src/telegram/onayJetonu.js';
import { OnayKoprusu, type KopruServisleri, type TelegramGonderici } from '../../src/telegram/onayKoprusu.js';
import { UzaktanIstekDeposu } from '../../src/telegram/uzaktanIstekler.js';
import { geciciDizin, testDb } from '../orkestrasyon/yardimci.js';

const GOREV = 'aa11bb22-0000-4000-8000-000000000001';
const DIGER = 'bb22cc33-0000-4000-8000-000000000002';

const dizinler: string[] = [];
afterEach(async () => {
  for (const d of dizinler.splice(0)) await rm(d, { recursive: true, force: true });
});

function gorevEkle(db: Db, id: string, status: string): void {
  db.run("INSERT INTO task(id, created_at, source, prompt, target, plan_json, status) VALUES (?, 1, 'kullanici', 'p', 'yazar', '{}', ?)",
    id, status);
}

/** Bir host ömrü: aynı DB dosyası üstünde yeni köprü (bellek durumu sıfır). */
function hostAc(yol: string, ek: { kayit?: boolean; oturum?: boolean } = {}) {
  const db = testDb(yol);
  const aboneler = new Set<(o: KayitliOlay) => void>();
  let olayId = 0;
  const yazici = {
    abone: (_son: number, fn: (o: KayitliOlay) => void) => { aboneler.add(fn); return () => { aboneler.delete(fn); }; },
    sonOlayId: () => olayId,
  };
  const servisler: KopruServisleri = {
    oturum: { giris: async () => ({ tur: 'pin_yok' }), cikis: () => undefined, acikMi: () => ek.oturum === true, durum: () => ({ durum: 'kapali', bitis: null }) },
    gm: { onayla: async () => ({}) as never },
    calistir: { uzaktanIstekler: new UzaktanIstekDeposu({ saat: () => 1 }), uzaktanHazirlik: async () => ({}) as never, baslat: async () => ({}) as never },
    kalkan: { onayCoz: () => ({}) as never },
  };
  const kopru = new OnayKoprusu({
    db, yazici, jetonlar: new OnayJetonDeposu({ saat: () => 1 }), bag: () => servisler,
    kayitModuAcik: () => ek.kayit === true, log: () => undefined,
  });
  const yay = async (o: Record<string, unknown>): Promise<void> => {
    olayId++;
    for (const fn of aboneler) fn({ id: olayId, ts: 1, ...o } as unknown as KayitliOlay);
    await kopru.bosalt();
  };
  return { db, kopru, yay };
}

function gondericiKur(hedef = '42:1001') {
  const giden: string[] = [];
  const ag = { kopuk: false, kapi: Promise.resolve() };
  const g: TelegramGonderici = {
    hedef,
    gonder: async (metin) => {
      await ag.kapi;
      if (ag.kopuk) throw new Error('ağ');
      giden.push(metin);
      return giden.length;
    },
    dugmeKaldir: async () => undefined,
  };
  return { g, giden, ag };
}

async function dbYolu(): Promise<string> {
  const d = await geciciDizin();
  dizinler.push(d);
  return join(d, 'ofis.db');
}

describe('TY-5 kalıcı görev bitiş bildirimi', () => {
  it('host kapalıyken biten görevin bildirimi yeniden başlatmada bir kez teslim edilir', async () => {
    const yol = await dbYolu();
    const tg = gondericiKur();
    const h1 = hostAc(yol);
    h1.kopru.gondericiBagla(tg.g);
    gorevEkle(h1.db, GOREV, 'suruyor');
    h1.kopru.gorevIzle(GOREV);
    await h1.yay({ type: 'gorev.bitti', gorevId: GOREV }); // zincir sürüyor
    expect(tg.giden).toEqual([]);
    h1.kopru.kapat();
    // Host kapalıyken görev son duruma geçti (olay kaçırıldı).
    h1.db.run("UPDATE task SET status = 'hata' WHERE id = ?", GOREV);
    h1.db.kapat();

    const h2 = hostAc(yol);
    h2.kopru.gondericiBagla(tg.g);
    await h2.kopru.bosalt();
    expect(tg.giden).toEqual(['Görev aa11bb22 hata verdi.']);
    // Aynı görevin geç gelen olayı ikinci mesaj üretmez.
    await h2.yay({ type: 'gorev.hata', gorevId: GOREV });
    h2.kopru.kapat();
    h2.db.kapat();

    const h3 = hostAc(yol);
    h3.kopru.gondericiBagla(tg.g);
    await h3.kopru.bosalt();
    expect(tg.giden).toHaveLength(1);
    h3.db.kapat();
  });

  it('gönderilemeyen bitiş yeniden başlatmadan sağ çıkar; teslimden sonra yinelenmez', async () => {
    const yol = await dbYolu();
    const tg = gondericiKur();
    const h1 = hostAc(yol);
    h1.kopru.gondericiBagla(tg.g);
    gorevEkle(h1.db, GOREV, 'bitti');
    gorevEkle(h1.db, DIGER, 'iptal');
    h1.kopru.gorevIzle(GOREV);
    h1.kopru.gorevIzle(DIGER);
    tg.ag.kopuk = true;
    await h1.yay({ type: 'gorev.bitti', gorevId: GOREV });
    await h1.yay({ type: 'gorev.iptal', gorevId: DIGER });
    expect(tg.giden).toEqual([]);
    h1.kopru.kapat();
    h1.db.kapat();

    tg.ag.kopuk = false;
    const h2 = hostAc(yol);
    h2.kopru.gondericiBagla(tg.g);
    await h2.kopru.bosalt();
    expect(tg.giden).toEqual(['Görev aa11bb22 bitti.', 'Görev bb22cc33 iptal edildi.']);
    h2.kopru.kapat();
    h2.db.kapat();

    const h3 = hostAc(yol);
    h3.kopru.gondericiBagla(tg.g);
    await h3.kopru.bosalt();
    expect(tg.giden).toHaveLength(2);
    h3.db.kapat();
  });

  it('alıcı değiştiyse eski bildirim yeni sohbete gitmez; kayıt modunda kimliksiz', async () => {
    const yol = await dbYolu();
    const eski = gondericiKur('42:1001');
    const h1 = hostAc(yol);
    h1.kopru.gondericiBagla(eski.g);
    gorevEkle(h1.db, GOREV, 'bitti');
    h1.kopru.gorevIzle(GOREV);
    h1.kopru.kapat();
    h1.db.kapat();

    // Yeniden başlatmada farklı bot–sohbet: kayıt düşer, mesaj yok.
    const yeni = gondericiKur('42:2002');
    const h2 = hostAc(yol);
    h2.kopru.gondericiBagla(yeni.g);
    await h2.kopru.bosalt();
    expect(yeni.giden).toEqual([]);
    h2.kopru.gondericiBagla(eski.g);
    await h2.kopru.bosalt();
    expect(eski.giden).toEqual([]);
    h2.kopru.kapat();
    h2.db.kapat();

    // Metin gönderim anındaki kayıt moduna göre kurulur.
    const h3 = hostAc(yol, { kayit: true });
    gorevEkle(h3.db, DIGER, 'bitti');
    h3.kopru.gondericiBagla(yeni.g);
    h3.kopru.gorevIzle(DIGER);
    await h3.yay({ type: 'gorev.bitti', gorevId: DIGER });
    expect(yeni.giden).toEqual(['Görev bitti.']);
    h3.db.kapat();
  });

  it('eşzamanlı iki teslim tetiği (bağlanma kuyruğu + /giris) aynı bitişi bir kez gönderir', async () => {
    const yol = await dbYolu();
    const tg = gondericiKur();
    const h1 = hostAc(yol);
    gorevEkle(h1.db, GOREV, 'bitti');
    gorevEkle(h1.db, DIGER, 'hata');
    h1.kopru.gorevIzle(GOREV);
    h1.kopru.gorevIzle(DIGER);
    h1.db.kapat();

    // Oturum açık: /giris sonrası bekleyenleriGonder gerçekten teslime ulaşır. Gönderim kapıda
    // bekletilir; iki tetik aynı bekleyen satırı okuyacak kadar üst üste biner.
    let ac = (): void => undefined;
    tg.ag.kapi = new Promise<void>((r) => { ac = r; });
    const h2 = hostAc(yol, { oturum: true });
    h2.kopru.gondericiBagla(tg.g);
    const giris = h2.kopru.bekleyenleriGonder();
    const kuyruk = h2.kopru.bosalt();
    await new Promise<void>((r) => setImmediate(r));
    ac();
    await Promise.all([giris, kuyruk]);
    await h2.kopru.bosalt();
    expect(tg.giden).toEqual(['Görev aa11bb22 bitti.', 'Görev bb22cc33 hata verdi.']);
    h2.kopru.kapat();
    h2.db.kapat();
  });

  it('tek seferlik gönderim hatası oturum kapalıyken de bildirim tikinde yeniden denenir', async () => {
    const yol = await dbYolu();
    const tg = gondericiKur();
    const h = hostAc(yol);
    h.kopru.gondericiBagla(tg.g);
    gorevEkle(h.db, GOREV, 'bitti');
    h.kopru.gorevIzle(GOREV);
    tg.ag.kopuk = true;
    await h.yay({ type: 'gorev.bitti', gorevId: GOREV });
    expect(tg.giden).toEqual([]);
    // Ağ döndü; yeniden bağlanma, /giris ya da yeni görev yok. Oturum kapalı.
    tg.ag.kopuk = false;
    await h.kopru.bitisleriTeslimEt();
    expect(tg.giden).toEqual(['Görev aa11bb22 bitti.']);
    await h.kopru.bitisleriTeslimEt();
    expect(tg.giden).toHaveLength(1);

    // Oturumsuz /durum da bekleyeni teslim eder.
    gorevEkle(h.db, DIGER, 'iptal');
    h.kopru.gorevIzle(DIGER);
    tg.ag.kopuk = true;
    await h.yay({ type: 'gorev.iptal', gorevId: DIGER });
    tg.ag.kopuk = false;
    await h.kopru.bekleyenleriGonder();
    expect(tg.giden).toEqual(['Görev aa11bb22 bitti.', 'Görev bb22cc33 iptal edildi.']);

    // Dinleyici kapalıyken tik ağa çıkmaz.
    h.kopru.gondericiBagla(null);
    gorevEkle(h.db, 'cc33dd44-0000-4000-8000-000000000003', 'bitti');
    h.kopru.gorevIzle('cc33dd44-0000-4000-8000-000000000003');
    await h.kopru.bitisleriTeslimEt();
    expect(tg.giden).toHaveLength(2);
    h.kopru.kapat();
    h.db.kapat();
  });
});
