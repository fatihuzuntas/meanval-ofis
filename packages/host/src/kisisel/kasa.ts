// Kasa yalnız host'un tek örnek kilidi altından açılır. Dışarıya görünüm çıkar.
// Biçim: sürüm (1) | IV (12) | GCM etiketi (16) | şifreli JSON.
import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { z } from 'zod';
import { dbAc, type Db, type SqlGirdi } from '../db.js';
import { migrationUygula, semaSurumu, type Migration } from '../migrations/index.js';
import type { JetonDeposu } from '../telegram/jeton.js';
import { kasaJetonDeposuOlustur } from '../telegram/jetonDeposuKasa.js';
import type { KasaFaturaKaydi } from '../vade/birlestir.js';
import { yollariBelirle, type YolSecenekleri } from '../yollar.js';
import {
  AbonelikHatasi, BAGI_YAZ, BILL_SEMASI, FATURA_ODE, FATURA_OKU, FATURA_YAZ, FaturaSifreliVeriSemasi,
  bagDonemleriniYaz, baglariOku, sifreliVeri, sonraki, yazimSonucu, type AbonelikDeposu,
} from './abonelik/depo.js';
import { KeychainAnahtarSaglayici, type AnahtarSaglayici } from './anahtar.js';
import { kasaDosyasiVarMi, ozelDizinHazirlaSync } from './kasaDiski.js';
import { hatirlatmaPlanDeposuKur, SaglikSemasi, ZamanlamaSemasi } from './hatirlatma/plan.js';
import { hatirlatmaDurumDeposuKur } from './hatirlatma/durum.js';
import { ilanKasaGocu, ilanLinkedinGocu } from './ilan/goc.js';
import type { IlanKasaErisimi } from './ilan/tipler.js';
import { kfinans007 } from './kfinans/goc.js';
import type { KfinansKasaBaglantisi } from './kfinans/servis.js';
import { notlarKasaGocu } from './notlar/goc.js';
import type { NotKasaErisimi } from './notlar/tipler.js';
import { TAKVIM_KASA_GOCU } from './takvim/goc.js';
import type { TakvimKasaErisimi, TakvimTablosu } from './takvim/tipler.js';
import { kasaYedegiKur } from './yedek.js';

const NOTLAR_KASA_GOCU = notlarKasaGocu(6);

export const KASA_MIGRATIONLARI: readonly Migration[] = [{
  surum: 1,
  ad: '001_hatirlatma',
  uygula(db) {
    db.exec(`
      CREATE TABLE reminder_plan(id TEXT PRIMARY KEY,
        slot TEXT NOT NULL CHECK(slot IN('sabah','ogle','aksam','gece','ek1','ek2','ek3','ek4')),
        schedule_enc BLOB NOT NULL, saglik_enc BLOB NOT NULL,
        active INTEGER NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE reminder_fire(id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES reminder_plan(id),
        scheduled_for INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN('planlandi','bildirildi','ertelendi','alindi','atlandi','kacirildi')),
        snooze_count INTEGER NOT NULL DEFAULT 0, next_notify_at INTEGER, revision INTEGER NOT NULL DEFAULT 1,
        acted_at INTEGER, acted_via TEXT CHECK(acted_via IN('mac','telegram','panel')),
        UNIQUE(plan_id, scheduled_for));
      CREATE TABLE action_token(token TEXT PRIMARY KEY, fire_id TEXT NOT NULL, revision INTEGER NOT NULL,
        action TEXT NOT NULL CHECK(action IN('aldim','ertele')), expires_at INTEGER NOT NULL, used_at INTEGER);
    `);
  },
}, { surum: 2, ad: '002_abonelik', uygula(db) { db.exec(BILL_SEMASI); } }, {
  surum: 3,
  ad: '003_hatirlatma_uyanis',
  uygula(db) { db.exec('ALTER TABLE reminder_fire ADD COLUMN acted_on_wake INTEGER NOT NULL DEFAULT 0'); },
}, {
  surum: 4,
  ad: '004_hatirlatma_plan_surumu',
  uygula(db) {
    db.exec(`
      ALTER TABLE reminder_fire ADD COLUMN plan_slot TEXT;
      ALTER TABLE reminder_fire ADD COLUMN plan_saglik_enc BLOB;
      UPDATE reminder_fire SET (plan_slot, plan_saglik_enc) =
        (SELECT slot, saglik_enc FROM reminder_plan WHERE id = reminder_fire.plan_id);
    `);
  },
}, TAKVIM_KASA_GOCU, NOTLAR_KASA_GOCU, kfinans007, {
  surum: 8,
  ad: '008_abonelik_bag_donemi',
  uygula(db) {
    db.exec(`ALTER TABLE bill_link ADD COLUMN yerel_donem TEXT;
      ALTER TABLE bill_link ADD COLUMN yetkili_donem TEXT;`);
  },
}, ilanKasaGocu(9), ilanLinkedinGocu(10)];

type PlanDeposu = ReturnType<typeof hatirlatmaPlanDeposuKur>;

export class KasaKilitli extends Error {
  constructor() {
    super('Kişisel kasa kilitli');
    this.name = 'KasaKilitli';
  }
}

export class KasaCozmeHatasi extends Error {
  constructor() {
    super('Kişisel kasa alanı çözülemedi');
    this.name = 'KasaCozmeHatasi';
  }
}

type KasaSecenekleri = {
  yollar?: YolSecenekleri;
  anahtarSaglayici?: AnahtarSaglayici;
  logger?: (satir: string) => void;
};

export interface Kasa {
  readonly durum: 'acik' | 'anahtar_yok' | 'kapali';
  planEkle: PlanDeposu['planEkle'];
  panelGorunumu: PlanDeposu['panelGorunumu'];
  bildirimMetni: PlanDeposu['bildirimMetni'];
  hatirlatma(): { plan: PlanDeposu; durum: ReturnType<typeof hatirlatmaDurumDeposuKur> };
  /** Telegram eylem jetonları için kasa tabanlı depo (tüketim + durum geçişi tek işlem). */
  jetonDeposu(): JetonDeposu;
  abonelik(): AbonelikDeposu;
  takvim(): TakvimKasaErisimi;
  notlar(): NotKasaErisimi;
  kfinans(): KfinansKasaBaglantisi;
  ilan(): IlanKasaErisimi;
  // Yeni hedef dosyası 0600 oluşturulur.
  backup(hedef: string): Promise<void>;
  kapat(): void;
}

const SURUM = 1;
const IV_BOYU = 12;
const ETIKET_BOYU = 16;
const BASLIK_BOYU = 1 + IV_BOYU + ETIKET_BOYU;
type ModulTablosu = TakvimTablosu | 'personal_item' | 'ledger_entry' | 'finance_answer' | 'ilan_kaydi' | 'ilan_tarama';
type Alan = { tablo: 'reminder_plan' | 'kasa_dogrulama' | 'bill' | ModulTablosu;
  sutun: 'schedule_enc' | 'saglik_enc' | 'deger' | 'veri_enc'; id: string };

function ekVeri({ tablo, sutun, id }: Alan): Buffer {
  return Buffer.from(JSON.stringify([tablo, sutun, id]), 'utf8');
}

function sifrele(anahtar: Buffer, alan: Alan, deger: unknown): Buffer {
  const iv = randomBytes(IV_BOYU);
  const sifre = createCipheriv('aes-256-gcm', anahtar, iv, { authTagLength: ETIKET_BOYU });
  sifre.setAAD(ekVeri(alan));
  const metin = Buffer.from(JSON.stringify(deger), 'utf8');
  try {
    const govde = Buffer.concat([sifre.update(metin), sifre.final()]);
    return Buffer.concat([Buffer.from([SURUM]), iv, sifre.getAuthTag(), govde]);
  } finally {
    metin.fill(0);
  }
}

function coz<T>(anahtar: Buffer, alan: Alan, blob: Uint8Array, sema: z.ZodType<T>): T {
  if (!(blob instanceof Uint8Array) || blob[0] !== SURUM || blob.length <= BASLIK_BOYU) {
    throw new KasaCozmeHatasi();
  }
  const ivSonu = 1 + IV_BOYU;
  const sifre = createDecipheriv('aes-256-gcm', anahtar, blob.subarray(1, ivSonu), { authTagLength: ETIKET_BOYU });
  sifre.setAAD(ekVeri(alan));
  sifre.setAuthTag(blob.subarray(ivSonu, BASLIK_BOYU));
  const govde = sifre.update(blob.subarray(BASLIK_BOYU));
  try {
    const son = sifre.final();
    const metin = Buffer.concat([govde, son]);
    try {
      const deger: unknown = JSON.parse(metin.toString('utf8'));
      return sema.parse(deger);
    } finally {
      son.fill(0);
      metin.fill(0);
    }
  } catch {
    throw new KasaCozmeHatasi();
  } finally {
    govde.fill(0);
  }
}

function kasaDbAc(yol: string): Db {
  const db = dbAc(yol);
  try {
    // Modül göçleri ilgili depo ilk kullanıldığında uygulanır.
    migrationUygula(db, KASA_MIGRATIONLARI.slice(0, Math.max(1, semaSurumu(db))));
    return db;
  } catch (hata) {
    db.kapat();
    throw hata;
  }
}

type AcikKasa = { db: Db; anahtar: Buffer };
const DOGRULAMA_ALANI: Alan = { tablo: 'kasa_dogrulama', sutun: 'deger', id: '1' };

function anahtariDogrula(db: Db, anahtar: Buffer, yeni: boolean): void {
  const tablo = db.get("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'kasa_dogrulama'");
  if (tablo) {
    const satir = db.get<{ deger: Uint8Array }>('SELECT deger FROM kasa_dogrulama WHERE id = 1');
    if (!satir || coz(anahtar, DOGRULAMA_ALANI, satir.deger, z.literal('kasa')) !== 'kasa') throw new KasaCozmeHatasi();
    return;
  }
  if (!yeni) {
    // Şifreli satır yoksa doğrulanacak/karışacak veri de yoktur (dalga 2 kasası, migration ile
    // doğrulama kaydı arasında çökme): mevcut anahtarla kayıt oluşturulur. Satır varsa hepsi çözülmeli.
    const satirlar = db.all<{ id: string; schedule_enc: Uint8Array; saglik_enc: Uint8Array }>('SELECT id, schedule_enc, saglik_enc FROM reminder_plan');
    for (const satir of satirlar) {
      coz(anahtar, { tablo: 'reminder_plan', sutun: 'schedule_enc', id: satir.id }, satir.schedule_enc, ZamanlamaSemasi);
      coz(anahtar, { tablo: 'reminder_plan', sutun: 'saglik_enc', id: satir.id }, satir.saglik_enc, SaglikSemasi);
    }
    if (semaSurumu(db) >= 2) for (const satir of db.all<FaturaSatiri>(FATURA_OKU)) faturaCoz(anahtar, satir);
  }
  db.tx(() => {
    db.exec('CREATE TABLE kasa_dogrulama (id INTEGER PRIMARY KEY CHECK(id = 1), deger BLOB NOT NULL)');
    db.run('INSERT INTO kasa_dogrulama (id, deger) VALUES (1, ?)', sifrele(anahtar, DOGRULAMA_ALANI, 'kasa'));
  });
}

function acikKasayiHazirla(yol: string, saglayici: AnahtarSaglayici): AcikKasa | null {
  const varOlan = kasaDosyasiVarMi(yol);
  const kayitli = saglayici.oku();
  if (varOlan && kayitli === null) return null;
  if (kayitli !== null && kayitli.length !== 32) throw new Error('Kasa anahtarı 32 bayt olmalı');

  ozelDizinHazirlaSync(dirname(yol));
  const anahtar = kayitli === null ? randomBytes(32) : Buffer.from(kayitli);
  try {
    if (kayitli === null) saglayici.yaz(anahtar);
    const db = kasaDbAc(yol);
    try {
      anahtariDogrula(db, anahtar, !varOlan);
      // Eski modül göçleriyle aynı sürümde kalmış kasanın eksik tablolarını tamamla.
      const surum = semaSurumu(db);
      if (surum >= 5) db.tx(() => {
        TAKVIM_KASA_GOCU.uygula(db);
        if (surum >= 6) NOTLAR_KASA_GOCU.uygula(db);
        if (surum >= 7) kfinans007.uygula(db);
      });
      return { db, anahtar };
    } catch (hata) {
      db.kapat();
      if (hata instanceof KasaCozmeHatasi) {
        anahtar.fill(0);
        return null;
      }
      throw hata;
    }
  } catch (hata) {
    anahtar.fill(0);
    throw hata;
  }
}

export function kasaAc({ yollar, anahtarSaglayici, logger }: KasaSecenekleri = {}): Kasa {
  const yol = yollariBelirle(yollar).kisiselDb;
  const acikKasa = acikKasayiHazirla(yol, anahtarSaglayici ?? new KeychainAnahtarSaglayici(yollar));
  let durum: Kasa['durum'] = acikKasa === null ? 'anahtar_yok' : 'acik';

  function log(olay: 'kasa.acildi' | 'kasa.anahtar_yok' | 'kasa.plan_eklendi' | 'kasa.yedeklendi' | 'kasa.yedek_basarisiz'): void {
    try {
      logger?.(olay);
    } catch {
      // Log hatası tamamlanmış yazımı geçersiz kılmaz.
    }
  }

  function acikKasayiAl(): AcikKasa {
    if (durum !== 'acik' || acikKasa === null) throw new KasaKilitli();
    return acikKasa;
  }

  function depoyuHazirla(surum: number): void {
    const { db } = acikKasayiAl();
    if (semaSurumu(db) < surum) migrationUygula(db, KASA_MIGRATIONLARI.slice(0, surum));
  }

  const modulErisimi = {
    get db() { return acikKasayiAl().db; },
    sifrele: (tablo: ModulTablosu, id: string, veri: unknown) =>
      sifrele(acikKasayiAl().anahtar, { tablo, sutun: 'veri_enc', id }, veri),
    coz: <T>(tablo: ModulTablosu, id: string, blob: Uint8Array, sema: z.ZodType<T>) =>
      coz(acikKasayiAl().anahtar, { tablo, sutun: 'veri_enc', id }, blob, sema),
  };
  function modulDeposu(surum: number) {
    depoyuHazirla(surum);
    return modulErisimi;
  }

  const plan = hatirlatmaPlanDeposuKur(() => {
    const { db, anahtar } = acikKasayiAl();
    return {
      db,
      sifrele: (sutun, id, veri) => sifrele(anahtar, { tablo: 'reminder_plan', sutun, id }, veri),
      coz: (sutun, id, veri, sema) => coz(anahtar, { tablo: 'reminder_plan', sutun, id }, veri, sema),
    };
  }, () => log('kasa.plan_eklendi'));
  const hatirlatmaDurumu = hatirlatmaDurumDeposuKur(() => acikKasayiAl().db);
  async function backup(hedef: string): Promise<void> {
    await acikKasayiAl().db.backup(hedef);
    log('kasa.yedeklendi');
  }
  const durdur = acikKasa === null ? undefined : kasaYedegiKur({
    hedef: `${yol}.yedek`, backup, hata: () => log('kasa.yedek_basarisiz'), kapat: () => acikKasa.db.kapat(),
  });
  log(acikKasa === null ? 'kasa.anahtar_yok' : 'kasa.acildi');
  return {
    get durum() { return durum; },
    planEkle: plan.planEkle,
    panelGorunumu: plan.panelGorunumu,
    bildirimMetni: plan.bildirimMetni,
    hatirlatma() {
      depoyuHazirla(4);
      return { plan, durum: hatirlatmaDurumu };
    },

    jetonDeposu() {
      return kasaJetonDeposuOlustur(acikKasayiAl().db);
    },

    abonelik: () => abonelikDeposu(acikKasayiAl),
    takvim: () => modulDeposu(TAKVIM_KASA_GOCU.surum),
    notlar: () => modulDeposu(NOTLAR_KASA_GOCU.surum),
    kfinans: () => modulDeposu(kfinans007.surum),
    ilan: () => modulDeposu(10),
    backup,
    kapat() {
      if (durum === 'kapali') return;
      durum = 'kapali';
      try {
        durdur?.();
      } finally {
        acikKasa?.anahtar.fill(0);
      }
    },
  };
}

type FaturaSatiri = Omit<KasaFaturaKaydi, keyof z.infer<typeof FaturaSifreliVeriSemasi> | 'active' | 'autoPay'> & {
  active: number; autoPay: number; veri_enc: Uint8Array;
};
const faturaAlani = (id: string): Alan => ({ tablo: 'bill', sutun: 'veri_enc', id });
function faturaCoz(anahtar: Buffer, { veri_enc, active, autoPay, ...satir }: FaturaSatiri) {
  const { sabitGun, ...veri } = coz(anahtar, faturaAlani(satir.id), veri_enc, FaturaSifreliVeriSemasi);
  return { sabitGun, gorunum: { ...satir, active: active === 1, autoPay: autoPay === 1, ...veri } };
}

function abonelikDeposu(kasaAl: () => AcikKasa): AbonelikDeposu {
  const db = kasaAl().db;
  if (semaSurumu(db) < 2) migrationUygula(db, KASA_MIGRATIONLARI.slice(0, 2));
  function faturaAl(db: Db, id: string): FaturaSatiri {
    const satir = db.get<FaturaSatiri>(`${FATURA_OKU} WHERE b.id = ?`, id);
    if (!satir) throw new AbonelikHatasi('fatura_yok');
    return satir;
  }
  const odendi = (db: Db, id: string, vade: string) =>
    db.get("SELECT 1 FROM bill_occurrence WHERE bill_id = ? AND due_date = ? AND status = 'odendi'", id, vade) !== undefined;
  const islem = <T>(yaz: (kasa: AcikKasa) => T): T => {
    const kasa = kasaAl();
    return kasa.db.tx(() => yaz(kasa));
  };
  const faturaIsle = (id: string, sql: string, ...params: SqlGirdi[]) => islem(({ db }) => {
    const { orgId } = faturaAl(db, id);
    db.run(sql, id, ...params);
    return yazimSonucu(id, orgId);
  });
  return {
    faturalar() {
      const { db, anahtar } = kasaAl();
      return db.all<FaturaSatiri>(`${FATURA_OKU} WHERE b.active = 1 ORDER BY b.id`).map(satir => faturaCoz(anahtar, satir).gorunum);
    },
    baglar: () => baglariOku(kasaAl().db, semaSurumu(db) >= 8),
    donemleriYaz(donemler) {
      const { db } = kasaAl();
      if (semaSurumu(db) < 8) migrationUygula(db, KASA_MIGRATIONLARI.slice(0, 8));
      bagDonemleriniYaz(db, donemler);
    },
    kaydet: g => islem(({ db, anahtar }) => {
      const id = g.id ?? randomUUID();
      const eski = g.id === undefined ? undefined : faturaCoz(anahtar, faturaAl(db, id));
      if (eski !== undefined && odendi(db, id, g.vade)) throw new AbonelikHatasi('donem_degisti');
      db.run(FATURA_YAZ, id, g.kurum, g.tur, g.dongu, g.vade, Number(g.otomatikOdeme), Number(g.etkin),
        sifrele(anahtar, faturaAlani(id), sifreliVeri(g, eski)));
      return yazimSonucu(id, g.kurum);
    }),
    sil: id => faturaIsle(id, 'UPDATE bill SET active = 0 WHERE id = ?'),
    odendi: ({ id, vade }, simdi) => islem(({ db, anahtar }) => {
      const satir = faturaAl(db, id);
      const sonuc = yazimSonucu(id, satir.orgId);
      if (odendi(db, id, vade)) return sonuc;
      if (satir.active !== 1 || satir.nextDue !== vade || satir.olayDurumu !== 'bekliyor') throw new AbonelikHatasi('donem_degisti');
      const { sabitGun } = faturaCoz(anahtar, satir);
      db.run(FATURA_ODE, id, vade, simdi);
      db.run('UPDATE bill SET next_due = ? WHERE id = ?', sonraki(vade, satir.cycle, sabitGun), id);
      return sonuc;
    }),
    bagla: g => islem(({ db }) => {
      const { orgId } = faturaAl(db, g.id);
      db.run(BAGI_YAZ, g.id, g.kaynak, g.kaynakId, g.iliski, g.onay);
      if (semaSurumu(db) >= 8 && (g.iliski !== 'ayni' || g.onay !== 'onayli')) {
        db.run(`UPDATE bill_link SET yerel_donem = NULL, yetkili_donem = NULL
          WHERE bill_id = ? AND kaynak = ? AND kaynak_id = ?`, g.id, g.kaynak, g.kaynakId);
      }
      return yazimSonucu(g.id, orgId);
    }),
  };
}
