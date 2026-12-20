import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { KASA_MIGRATIONLARI } from '../../src/kisisel/kasa.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { eylemJetonuUret, jetonCozucuOlustur, type JetonDeposu } from '../../src/telegram/jeton.js';
import { kasaJetonDeposuOlustur } from '../../src/telegram/jetonDeposuKasa.js';

const SIMDI = 1_700_000_000_000;
let dizin: string;
let yol: string;
let db: Db;
let depo: JetonDeposu;

beforeEach(() => {
  dizin = mkdtempSync(join(tmpdir(), 'ofis-jeton-kasa-'));
  yol = join(dizin, 'kisisel.db');
  db = dbAc(yol);
  migrationUygula(db, KASA_MIGRATIONLARI);
  db.run("INSERT INTO reminder_plan(id, slot, schedule_enc, saglik_enc, active, created_at) VALUES('p1','sabah',x'00',x'00',1,1)");
  hatirlatmaEkle('f1', 'bildirildi', 1);
  depo = kasaJetonDeposuOlustur(db);
});

afterEach(() => {
  db.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

function hatirlatmaEkle(id: string, durum: string, revizyon: number): void {
  db.run(
    'INSERT INTO reminder_fire(id, plan_id, scheduled_for, status, revision) VALUES(?, ?, ?, ?, ?)',
    id, 'p1', Math.floor(Math.random() * 1e9), durum, revizyon,
  );
}

const kullanim = (token: string) => db.get<{ used_at: number | null }>('SELECT used_at FROM action_token WHERE token = ?', token)?.used_at;
const durumu = (id: string) => db.get<{ status: string }>('SELECT status FROM reminder_fire WHERE id = ?', id)?.status;

describe('kasa JetonDeposu (SQLite)', () => {
  it('kaçırılan hatırlatmada yalnız süresi geçmemiş Aldım kabul edilir', async () => {
    db.run("UPDATE reminder_fire SET status = 'kacirildi' WHERE id = 'f1'");
    const aldim = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'aldim', expiresAt: SIMDI + 1 });
    const ertele = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'ertele', expiresAt: SIMDI + 1 });
    const cozucu = jetonCozucuOlustur(depo);
    expect(await cozucu.coz(ertele.token, SIMDI)).toMatchObject({ ok: false, neden: 'hatirlatma_kapali' });
    expect((await cozucu.cozVeUygula(aldim.token, SIMDI, () => {
      db.run("UPDATE reminder_fire SET status = 'alindi' WHERE id = 'f1'");
    })).ok).toBe(true);
    expect(durumu('f1')).toBe('alindi');
  });
  it('jetonu tek koşullu UPDATE ile tüketir; ikinci tüketim ve süre aşımı reddedilir', async () => {
    const cozucu = jetonCozucuOlustur(depo);
    const kayit = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'aldim', expiresAt: SIMDI + 1000 });
    expect(await cozucu.coz(kayit.token, SIMDI)).toEqual({ ok: true, fireId: 'f1', revision: 1, action: 'aldim' });
    expect(await cozucu.coz(kayit.token, SIMDI)).toEqual({ ok: false, neden: 'kullanilmis' });
    const dolmus = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'ertele', expiresAt: SIMDI - 1 });
    expect(await cozucu.coz(dolmus.token, SIMDI)).toEqual({ ok: false, neden: 'suresi_dolmus' });
  });

  it('hatırlatma yok / revizyon farklı / durum kapalı: tüketim koşulu SQL içinde yakalar', async () => {
    const kayit = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'aldim', expiresAt: SIMDI + 1000 });
    db.run("UPDATE reminder_fire SET revision = 2 WHERE id = 'f1'");
    expect(depo.tuket(kayit.token, SIMDI, 1)).toBe(false);
    expect(await jetonCozucuOlustur(depo).coz(kayit.token, SIMDI)).toEqual({ ok: false, neden: 'yanlis_revizyon' });
    db.run("UPDATE reminder_fire SET revision = 1, status = 'alindi' WHERE id = 'f1'");
    expect(depo.tuket(kayit.token, SIMDI, 1)).toBe(false);
    expect(await jetonCozucuOlustur(depo).coz(kayit.token, SIMDI)).toEqual({ ok: false, neden: 'hatirlatma_kapali' });
    const yetim = await eylemJetonuUret(depo, { fireId: 'yok', revision: 1, action: 'aldim', expiresAt: SIMDI + 1000 });
    expect(depo.tuket(yetim.token, SIMDI, 1)).toBe(false);
    expect(await jetonCozucuOlustur(depo).coz(yetim.token, SIMDI)).toEqual({ ok: false, neden: 'bulunamadi' });
    expect(kullanim(kayit.token)).toBeNull();
  });

  it('cozVeUygula: durum geçişi ile tüketim birlikte kesinleşir', async () => {
    const kayit = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'aldim', expiresAt: SIMDI + 1000 });
    const sonuc = await jetonCozucuOlustur(depo).cozVeUygula(kayit.token, SIMDI, () => {
      db.run("UPDATE reminder_fire SET status = 'alindi', acted_at = ?, acted_via = 'telegram' WHERE id = 'f1'", SIMDI);
    });
    expect(sonuc.ok).toBe(true);
    expect(kullanim(kayit.token)).toBe(SIMDI);
    expect(durumu('f1')).toBe('alindi');
  });

  it('eylem yarıda hata verirse (geçiş yazıldı, sonra fırladı) hem geçiş hem tüketim geri alınır', async () => {
    const kayit = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'aldim', expiresAt: SIMDI + 1000 });
    await expect(jetonCozucuOlustur(depo).cozVeUygula(kayit.token, SIMDI, () => {
      db.run("UPDATE reminder_fire SET status = 'alindi' WHERE id = 'f1'");
      throw new Error('çökme');
    })).rejects.toThrow('çökme');
    expect(kullanim(kayit.token)).toBeNull();
    expect(durumu('f1')).toBe('bildirildi');
    expect(db.islemde).toBe(false);
    // Aynı jeton yeniden denenebilir.
    expect((await jetonCozucuOlustur(depo).cozVeUygula(kayit.token, SIMDI, () => 1)).ok).toBe(true);
  });

  it('süreç ortada ölürse (kesinleşmemiş işlem) yeniden açılışta tüketim de geçiş de görünmez', async () => {
    const kayit = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'aldim', expiresAt: SIMDI + 1000 });
    db.exec('BEGIN IMMEDIATE');
    expect(depo.tuket(kayit.token, SIMDI, 1)).toBe(true);
    db.run("UPDATE reminder_fire SET status = 'alindi' WHERE id = 'f1'");
    db.kapat(); // COMMIT yok: çökme benzetimi
    db = dbAc(yol);
    depo = kasaJetonDeposuOlustur(db);
    expect(kullanim(kayit.token)).toBeNull();
    expect(durumu('f1')).toBe('bildirildi');
  });

  it('eşzamanlı atomik çağrılar sıraya girer: aynı jeton yalnız birinde uygulanır', async () => {
    const kayit = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'aldim', expiresAt: SIMDI + 1000 });
    const cozucu = jetonCozucuOlustur(depo);
    let uygulanan = 0;
    const sonuclar = await Promise.all([1, 2, 3, 4].map(() => cozucu.cozVeUygula(kayit.token, SIMDI, () => {
      uygulanan++;
    })));
    expect(sonuclar.filter(s => s.ok)).toHaveLength(1);
    expect(uygulanan).toBe(1);
  });
});

it('eşzamanlı bağımsız plan yazımı, hatırlatma yanıtı geri alınınca kalır', async () => {
  const k = await eylemJetonuUret(depo, { fireId: 'f1', revision: 1, action: 'aldim', expiresAt: SIMDI + 1000 });
  let plan!: Promise<void>;
  await expect(jetonCozucuOlustur(depo).cozVeUygula(k.token, SIMDI, () => {
    db.run("UPDATE reminder_fire SET status = 'alindi' WHERE id = 'f1'");
    plan = Promise.resolve().then(() => {
      db.run("INSERT INTO reminder_plan(id, slot, schedule_enc, saglik_enc, active, created_at) VALUES('p2','sabah',x'00',x'00',1,1)");
    });
    throw new Error('yanıt başarısız');
  })).rejects.toThrow('yanıt başarısız');
  await plan;
  expect(db.get("SELECT id FROM reminder_plan WHERE id = 'p2'")).toEqual({ id: 'p2' });
  expect(durumu('f1')).toBe('bildirildi');
  expect(kullanim(k.token)).toBeNull();
});
