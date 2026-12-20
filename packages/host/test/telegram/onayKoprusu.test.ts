// K3 onay köprüsü: bekleyen masaüstü kartları oturum açıkken telefona jetonlu düğmeyle düşer, karar
// masaüstüyle aynı servis yolundan uygulanır. Bellek DB, sahte yayıncı/gönderici/servisler; ağ yok.
import type { CoolifyYazmaKarti, KayitliOlay } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { CalistirServisi } from '../../src/calistir/servis.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import type { TelegramCallbackQuery, TelegramInlineKeyboardMarkup } from '../../src/telegram/istemci.js';
import { OnayJetonDeposu } from '../../src/telegram/onayJetonu.js';
import { OnayKoprusu, type KopruServisleri } from '../../src/telegram/onayKoprusu.js';
import { UzaktanIstekDeposu } from '../../src/telegram/uzaktanIstekler.js';
import type { OturumKapisi } from '../../src/telegram/yetkili.js';
import { testDb } from '../orkestrasyon/yardimci.js';

const CHAT = 1001;
const GOREV = 'aa11bb22-0000-4000-8000-000000000001';

function coolifyKart(kartId: string, uygulamaAd: string, uuid: string): CoolifyYazmaKarti {
  return {
    kartId, panelId: 'meanval', kurumId: 'meanval', uuid, uygulamaAd, fiil: 'deploy', durum: 'acik',
    olusturma: 1, karar: null, deploymentUuid: null, mesaj: null,
  };
}

type Giden = { id: number; metin: string; dugmeler?: TelegramInlineKeyboardMarkup };

function kur(ek: { coolify?: boolean } = {}) {
  const db = testDb();
  const aboneler = new Set<(o: KayitliOlay) => void>();
  let olayId = 0;
  const yazici = {
    abone: (_son: number, fn: (o: KayitliOlay) => void) => { aboneler.add(fn); return () => { aboneler.delete(fn); }; },
    sonOlayId: () => olayId,
  };
  const durum = { acik: true, kayit: false };
  const oturum: OturumKapisi = {
    giris: async () => ({ tur: 'pin_yok' }), cikis: () => { durum.acik = false; },
    acikMi: () => durum.acik, durum: () => ({ durum: durum.acik ? 'acik' : 'kapali', bitis: null }),
  };
  const acikOnaylar = new Set(['o1', 'o2']);
  const onayCoz = vi.fn((onayId: string, izin: boolean) => {
    if (!acikOnaylar.delete(onayId)) throw new IpcHatasi('onay_kapali', 'Bekleyen onay bulunamadı');
    return { onayId, durum: izin ? 'izin' as const : 'ret' as const };
  });
  const onayla = vi.fn(async () => ({}) as never);
  const uzaktanIstekler = new UzaktanIstekDeposu({ saat: () => 1000 });
  const calistir = {
    uzaktanIstekler, uzaktanHazirlik: vi.fn(async () => ({ durum: 'profil_yok' }) as never),
    baslat: vi.fn<CalistirServisi['baslat']>(async () => ({}) as never),
  };
  const coolifyKartlari = new Map<string, CoolifyYazmaKarti>();
  const coolifyKarar = vi.fn(async (kartId: string, onay: boolean): Promise<CoolifyYazmaKarti> => {
    const k = coolifyKartlari.get(kartId);
    if (k === undefined) throw new IpcHatasi('kart_yok', 'yok');
    const son: CoolifyYazmaKarti = onay ? { ...k, durum: 'yurutuldu', mesaj: 'Deploy kuyruğa alındı' } : { ...k, durum: 'reddedildi' };
    coolifyKartlari.set(kartId, son);
    return son;
  });
  const coolify = {
    kart: (id: string) => coolifyKartlari.get(id) ?? null,
    acikKartlar: () => [...coolifyKartlari.values()].filter(k => k.durum === 'acik'),
    karar: coolifyKarar,
  };
  const servisler: KopruServisleri = {
    oturum, gm: { onayla }, calistir, kalkan: { onayCoz }, ...(ek.coolify === true ? { coolify } : {}),
  };
  const loglar: string[] = [];
  const saat = { simdi: 1000 };
  const jetonlar = new OnayJetonDeposu({ saat: () => saat.simdi });
  const kopru = new OnayKoprusu({ db, yazici, jetonlar, bag: () => servisler, kayitModuAcik: () => durum.kayit, log: (s) => loglar.push(s) });
  const giden: Giden[] = [];
  const kaldirilan: number[] = [];
  const ag = { kopuk: false };
  const gonderici = {
    gonder: async (metin: string, dugmeler?: TelegramInlineKeyboardMarkup) => {
      if (ag.kopuk) throw new Error('ağ');
      const id = 500 + giden.length;
      giden.push({ id, metin, ...(dugmeler === undefined ? {} : { dugmeler }) });
      return id;
    },
    dugmeKaldir: async (id: number) => { kaldirilan.push(id); },
  };
  kopru.gondericiBagla(gonderici);
  kopru.baslat();
  const yay = async (o: Record<string, unknown>): Promise<void> => {
    olayId++;
    for (const fn of aboneler) fn({ id: olayId, ts: 1, ...o } as unknown as KayitliOlay);
    await kopru.bosalt();
  };
  const cb = (data: string): TelegramCallbackQuery => ({ id: 'cb', from: { id: CHAT }, data, message: { message_id: 1, chat: { id: CHAT, type: 'private' } } });
  const dugme = (g: Giden | undefined, metin: string): string => {
    const d = g?.dugmeler?.inline_keyboard.flat().find(x => x.text === metin);
    if (d === undefined) throw new Error(`düğme yok: ${metin}`);
    return d.callback_data;
  };
  return {
    db, kopru, yay, giden, kaldirilan, durum, onayCoz, onayla, calistir, coolifyKarar, coolifyKartlari, uzaktanIstekler, cb, dugme,
    aboneler, loglar, saat, ag, gonderici,
  };
}

function planliGorev(db: ReturnType<typeof testDb>, id = GOREV, status = 'plan_bekliyor'): void {
  db.run("INSERT INTO task(id, created_at, source, prompt, target, plan_json, status) VALUES (?, 1, 'kullanici', 'p', 'yazar', ?, ?)",
    id, JSON.stringify({ ozet: 'Siteyi güncelle' }), status);
  db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES (?, ?, 0, 'yazar', 'x', 'bekliyor')", `${id}-0`, id);
  db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES (?, ?, 1, 'arastirmaci', 'y', 'bekliyor')", `${id}-1`, id);
}

const PLAN = { kok: '/sahte/web', cwd: '.', komut: 'pnpm dev', betikOzeti: 'o' };

describe('K3 onay köprüsü', () => {
  it('dört kart türü düğmeli mesajla gider ve karar aynı servis yolundan uygulanır', async () => {
    const t = kur({ coolify: true });
    await t.yay({ type: 'onay.bekliyor', onayId: 'o1', tur: 'git.push', ozet: 'git push origin main' });
    planliGorev(t.db);
    await t.yay({ type: 'plan.hazir', gorevId: GOREV, adimlar: [{ calisanId: 'yazar' }] });
    const istek = t.uzaktanIstekler.ekle({ projeId: 'web', profilId: 'dev', neden: 'onay_gerekli', plan: PLAN, yetkiVar: () => true });
    await t.yay({ type: 'telegram.komut', komut: 'calistir', istekId: istek.istekId, durum: 'masaustu_karti' });
    t.coolifyKartlari.set('k1', coolifyKart('k1', 'web-api', 'uuid-api'));
    await t.yay({ type: 'coolify.yazma', kartId: 'k1', panelId: 'meanval', fiil: 'deploy', durum: 'acik' });
    expect(t.giden.map(g => g.metin)).toEqual([
      'Kalkan onayı bekliyor (git.push)\ngit push origin main',
      'Plan onayı bekliyor: görev aa11bb22\nSiteyi güncelle\nAdımlar: yazar → arastirmaci',
      'Uzaktan çalıştırma onayı: web (dev)\nKlasör: .\nKomut: pnpm dev',
      'Coolify deploy onayı: web-api (uuid-api)\nPanel: meanval',
    ]);
    expect(t.giden.every(g => g.dugmeler?.inline_keyboard[0]?.length === 2)).toBe(true);

    expect(await t.kopru.karar(t.cb(t.dugme(t.giden[0], 'Onayla')))).toEqual({ yanit: 'İzin verildi' });
    expect(t.onayCoz).toHaveBeenCalledExactlyOnceWith('o1', true);
    expect(await t.kopru.karar(t.cb(t.dugme(t.giden[1], 'Reddet')))).toEqual({ yanit: 'Plan reddedildi' });
    expect(t.onayla).toHaveBeenCalledExactlyOnceWith(GOREV, false);
    expect(await t.kopru.karar(t.cb(t.dugme(t.giden[2], 'Reddet')))).toEqual({ yanit: 'Reddedildi' });
    expect(t.uzaktanIstekler.liste()).toEqual([]);
    // Yanıt kararın gerçek sonucunu taşır.
    expect(await t.kopru.karar(t.cb(t.dugme(t.giden[3], 'Onayla')))).toEqual({ yanit: 'Yürütüldü: Deploy kuyruğa alındı' });
    expect(t.coolifyKarar).toHaveBeenCalledExactlyOnceWith('k1', true);
  });

  it('planı olmayan uzaktan istek yalnız Reddet düğmesi taşır; Coolify kancası yoksa kart gitmez', async () => {
    const t = kur();
    const istek = t.uzaktanIstekler.ekle({ projeId: 'web', profilId: 'dev', neden: 'dis_eylem', plan: null, yetkiVar: () => true });
    await t.yay({ type: 'telegram.komut', komut: 'calistir', istekId: istek.istekId, durum: 'masaustu_karti' });
    await t.yay({ type: 'coolify.yazma', kartId: 'k1', panelId: 'meanval', fiil: 'deploy', durum: 'acik' });
    expect(t.giden).toHaveLength(1);
    expect(t.giden[0]?.dugmeler?.inline_keyboard).toEqual([[{ text: 'Reddet', callback_data: expect.any(String) }]]);
    expect(t.giden[0]?.metin).toContain('yalnız reddedilebilir');
  });

  it('oturum kapalıyken ve kayıt modunda mesaj gitmez; plan durumu plan_bekliyor değilse kart yok', async () => {
    const t = kur();
    t.durum.acik = false;
    await t.yay({ type: 'onay.bekliyor', onayId: 'o1', tur: 'git.push', ozet: 'x' });
    t.durum.acik = true;
    t.durum.kayit = true;
    await t.yay({ type: 'onay.bekliyor', onayId: 'o2', tur: 'git.push', ozet: 'x' });
    expect(t.kopru.planDugmeleri(GOREV)).toBeNull();
    t.durum.kayit = false;
    planliGorev(t.db, GOREV, 'suruyor');
    await t.yay({ type: 'plan.hazir', gorevId: GOREV });
    expect(t.giden).toEqual([]);
  });

  it('düğme anında oturum kapalıysa ya da kayıt modundaysa eylem yok; jeton ikinci kez eylem yapmaz', async () => {
    const t = kur();
    await t.yay({ type: 'onay.bekliyor', onayId: 'o1', tur: 'git.push', ozet: 'x' });
    const onay = t.dugme(t.giden[0], 'Onayla');
    t.durum.acik = false;
    expect(await t.kopru.karar(t.cb(onay))).toEqual({ yanit: 'Oturum kapalı; /giris' });
    expect(await t.kopru.karar(t.cb(onay))).toBeNull();
    t.durum.acik = true;
    await t.yay({ type: 'onay.bekliyor', onayId: 'o2', tur: 'git.push', ozet: 'y' });
    const ikinci = t.dugme(t.giden[1], 'Onayla');
    t.durum.kayit = true;
    expect(await t.kopru.karar(t.cb(ikinci))).toEqual({ yanit: 'Kayıt modunda kapalı' });
    t.durum.kayit = false;
    // Sıfırlanan kart yeniden gönderilebilir; tek jeton yalnız bir kez eylem yapar.
    await t.kopru.bekleyenleriGonder();
    await t.yay({ type: 'onay.bekliyor', onayId: 'o2', tur: 'git.push', ozet: 'y' });
    const ucuncu = t.dugme(t.giden.at(-1), 'Onayla');
    expect(await t.kopru.karar(t.cb(ucuncu))).toEqual({ yanit: 'İzin verildi' });
    expect(await t.kopru.karar(t.cb(ucuncu))).toBeNull();
    expect(t.onayCoz).toHaveBeenCalledTimes(1);
    expect(await t.kopru.karar(t.cb('bizim-olmayan-jeton'))).toBeNull();
  });

  it('karar başka yerden verilmişse "Kart artık açık değil"; masaüstü kapanışı telefondaki düğmeleri kaldırır', async () => {
    const t = kur();
    await t.yay({ type: 'onay.bekliyor', onayId: 'o9', tur: 'git.push', ozet: 'x' });
    expect(await t.kopru.karar(t.cb(t.dugme(t.giden[0], 'Reddet')))).toEqual({ yanit: 'Kart artık açık değil' });
    const istek = t.uzaktanIstekler.ekle({ projeId: 'web', profilId: 'dev', neden: 'onay_gerekli', plan: PLAN, yetkiVar: () => true });
    await t.yay({ type: 'telegram.komut', komut: 'calistir', istekId: istek.istekId, durum: 'masaustu_karti' });
    const ret = t.dugme(t.giden[1], 'Reddet');
    t.uzaktanIstekler.devral(istek.istekId);
    expect(await t.kopru.karar(t.cb(ret))).toEqual({ yanit: 'Kart artık açık değil' });

    await t.yay({ type: 'onay.bekliyor', onayId: 'o1', tur: 'git.push', ozet: 'x' });
    await t.yay({ type: 'onay.cozuldu', onayId: 'o1', durum: 'izin' });
    expect(t.kaldirilan).toEqual([t.giden[2]?.id]);
    expect(await t.kopru.karar(t.cb(t.dugme(t.giden[2], 'Onayla')))).toBeNull();
  });

  it('girişten sonra bekleyen kartlar (Coolify dahil) tür başına en çok 20 gider, fazlası için not; yinelenmez', async () => {
    const t = kur({ coolify: true });
    t.coolifyKartlari.set('k1', coolifyKart('k1', 'web-api', 'uuid-api'));
    for (let n = 0; n < 23; n++) {
      t.db.run(`INSERT INTO approval(id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at)
        VALUES (?, 'r1', NULL, 'dis_eylem', 'git.push', 'git push', '{}', 'bekliyor', ?)`, `a${n}`, n);
    }
    planliGorev(t.db);
    t.uzaktanIstekler.ekle({ projeId: 'web', profilId: 'dev', neden: 'onay_gerekli', plan: PLAN, yetkiVar: () => true });
    await t.kopru.bekleyenleriGonder();
    await t.kopru.bekleyenleriGonder();
    await t.yay({ type: 'onay.bekliyor', onayId: 'a0', tur: 'git.push', ozet: 'git push' });
    await t.yay({ type: 'plan.hazir', gorevId: GOREV });
    const metinler = t.giden.map(g => g.metin);
    expect(metinler.filter(m => m.startsWith('Kalkan'))).toHaveLength(20);
    expect(metinler).toContain('Coolify deploy onayı: web-api (uuid-api)\nPanel: meanval');
    expect(metinler.filter(m => m === 'Masaüstünde 3 onay kartı daha bekliyor.')).toHaveLength(2);
    expect(t.giden).toHaveLength(25);
    expect(t.kopru.planDugmeleri(GOREV)).toBeNull();
    expect(t.kopru.bekleyenSayilari()).toEqual({ kalkan: 23, plan: 1, uzaktan: 1 });
    t.kopru.sifirla();
    await t.kopru.bekleyenleriGonder();
    expect(t.giden).toHaveLength(49);
  });

  it('jetonu süresi dolmuş kart yeniden gönderilir, eski mesajın düğmeleri kaldırılır', async () => {
    const t = kur();
    t.db.run(`INSERT INTO approval(id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at)
      VALUES ('o1', 'r1', NULL, 'dis_eylem', 'git.push', 'git push', '{}', 'bekliyor', 1)`);
    await t.yay({ type: 'onay.bekliyor', onayId: 'o1', tur: 'git.push', ozet: 'x' });
    await t.kopru.bekleyenleriGonder();
    expect(t.giden).toHaveLength(1);
    t.saat.simdi += 11 * 60_000;
    await t.kopru.bekleyenleriGonder();
    expect(t.giden).toHaveLength(2);
    expect(t.kaldirilan).toEqual([t.giden[0]?.id]);
    expect(await t.kopru.karar(t.cb(t.dugme(t.giden[1], 'Onayla')))).toEqual({ yanit: 'İzin verildi' });
  });

  it('uyanış boşaltmasında Onayla yürümez (jeton kalır), Reddet uygulanır', async () => {
    const t = kur();
    await t.yay({ type: 'onay.bekliyor', onayId: 'o1', tur: 'git.push', ozet: 'x' });
    const onay = t.dugme(t.giden[0], 'Onayla');
    expect(await t.kopru.karar(t.cb(onay), true)).toEqual({ yanit: 'Ofis kapalıyken basıldı; yeniden bas' });
    expect(t.onayCoz).not.toHaveBeenCalled();
    expect(await t.kopru.karar(t.cb(t.dugme(t.giden[0], 'Reddet')), true)).toEqual({ yanit: 'Reddedildi' });
    expect(t.onayCoz).toHaveBeenCalledExactlyOnceWith('o1', false);
  });

  it('betik gövdeleri kartta; telefona sığmayan plan yalnız Reddet taşır', async () => {
    const t = kur();
    const kisa = t.uzaktanIstekler.ekle({
      projeId: 'web', profilId: 'dev', neden: 'onay_gerekli', plan: PLAN, yetkiVar: () => true, betikler: { dev: 'vite --port 3000' },
    });
    await t.yay({ type: 'telegram.komut', komut: 'calistir', istekId: kisa.istekId, durum: 'masaustu_karti' });
    expect(t.giden[0]?.metin).toContain('Betik dev:\nvite --port 3000');
    expect(t.giden[0]?.dugmeler?.inline_keyboard[0]).toHaveLength(2);
    const uzun = t.uzaktanIstekler.ekle({
      projeId: 'api', profilId: 'dev', neden: 'onay_gerekli', plan: PLAN, yetkiVar: () => true,
      betikler: { dev: 'pnpm predev && pnpm x', predev: 'a'.repeat(1900), x: 'b'.repeat(1900) },
    });
    await t.yay({ type: 'telegram.komut', komut: 'calistir', istekId: uzun.istekId, durum: 'masaustu_karti' });
    expect(t.giden[1]?.metin).toContain('telefona sığmıyor');
    expect(t.giden[1]?.dugmeler?.inline_keyboard).toEqual([[{ text: 'Reddet', callback_data: expect.any(String) }]]);
  });

  it('gönderilemeyen bitiş bildirimi kaybolmaz; hedef değişince eski görev bildirimi düşer', async () => {
    const t = kur();
    planliGorev(t.db, GOREV, 'bitti');
    t.kopru.gorevIzle(GOREV);
    t.ag.kopuk = true;
    await t.yay({ type: 'gorev.bitti', gorevId: GOREV });
    expect(t.giden).toEqual([]);
    t.ag.kopuk = false;
    t.kopru.gondericiBagla(t.gonderici);
    await t.kopru.bosalt();
    expect(t.giden.map(g => g.metin)).toEqual(['Görev aa11bb22 bitti.']);

    const diger = 'bb22cc33-0000-4000-8000-000000000002';
    planliGorev(t.db, diger, 'bitti');
    t.kopru.gorevIzle(diger);
    t.kopru.hedefDegisti();
    await t.yay({ type: 'gorev.bitti', gorevId: diger });
    expect(t.giden).toHaveLength(1);
  });

  it('görev bitiş bildirimi yalnız Telegramdan açılan görev için, oturumdan bağımsız; kayıt modunda alıntısız', async () => {
    const t = kur();
    t.durum.acik = false;
    planliGorev(t.db, GOREV, 'bitti');
    t.db.run("INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status) VALUES ('r1', ?, 1, 'claude', 'a', '/x', 'h', 'bitti')", `${GOREV}-0`);
    t.db.run("INSERT INTO event(run_id, seq, ts, type, payload) VALUES ('r1', 1, 1, 'done', ?)", JSON.stringify({ rapor: 'Site güncellendi; 3 dosya.' }));
    const diger = 'bb22cc33-0000-4000-8000-000000000002';
    planliGorev(t.db, diger, 'bitti');
    t.kopru.gorevIzle(GOREV);
    await t.yay({ type: 'gorev.bitti', gorevId: diger });
    await t.yay({ type: 'gorev.bitti', gorevId: GOREV });
    await t.yay({ type: 'gorev.bitti', gorevId: GOREV });
    expect(t.giden.map(g => g.metin)).toEqual(['Görev aa11bb22 bitti.\nSite güncellendi; 3 dosya.']);
    expect(t.giden[0]?.dugmeler).toBeUndefined();

    const k = kur();
    k.durum.kayit = true;
    planliGorev(k.db, GOREV, 'suruyor');
    k.kopru.gorevIzle(GOREV);
    await k.yay({ type: 'gorev.bitti', gorevId: GOREV }); // zincir sürüyor: bildirim yok
    k.db.run("UPDATE task SET status = 'hata' WHERE id = ?", GOREV);
    await k.yay({ type: 'gorev.hata', gorevId: GOREV });
    // Kayıt modunda gerçek görev kimliğinin öneki de gitmez.
    expect(k.giden.map(g => g.metin)).toEqual(['Görev hata verdi.']);
    expect(k.giden.some(g => g.metin.includes('aa11bb22'))).toBe(false);
  });

  it('kapat aboneliği bırakır ve jetonları temizler', async () => {
    const t = kur();
    await t.yay({ type: 'onay.bekliyor', onayId: 'o1', tur: 'git.push', ozet: 'x' });
    const j = t.dugme(t.giden[0], 'Onayla');
    t.kopru.kapat();
    expect(t.aboneler.size).toBe(0);
    expect(await t.kopru.karar(t.cb(j))).toBeNull();
  });
});
