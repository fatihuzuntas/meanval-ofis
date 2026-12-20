import { Buffer } from 'node:buffer';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { dbAc, type Db } from '../../src/db.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { KasaCozmeHatasi, KasaKilitli, kasaAc, type Kasa } from '../../src/kisisel/kasa.js';
import { yollariBelirle } from '../../src/yollar.js';

const PLAN = {
  dilim: 'sabah',
  zamanlama: { saat: '08:17', isaret: 'GIZLI-ZAMANLAMA-05a1' },
  saglik: { ad: 'GIZLI-ILAC-1b2c', doz: 'GIZLI-DOZ-3d4e', not: 'GIZLI-NOT-5f6a' },
} as const;

let dizin: string;
let yol: string;
let saglayici: BellekAnahtarSaglayici;
let kasa: Kasa;

beforeEach(() => {
  dizin = mkdtempSync(join(tmpdir(), 'ofis-kasa-'));
  yol = yollariBelirle({ ortam: { OFIS_VERI_DIZINI: dizin } }).kisiselDb;
  saglayici = new BellekAnahtarSaglayici();
  kasa = kasayiAc();
});

afterEach(() => {
  kasa.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

function kasayiAc(anahtarSaglayici = saglayici): Kasa {
  return kasaAc({ yollar: { ortam: { OFIS_VERI_DIZINI: dizin } }, anahtarSaglayici });
}

// Yalnız testler DB'yi gözlemek ve bozmak için doğrudan açar.
function dbIle<T>(islem: (db: Db) => T): T {
  const db = dbAc(yol);
  try {
    return islem(db);
  } finally {
    db.kapat();
  }
}

describe('kişisel kasa', () => {
  it('yanlış anahtarla açılan kasaya yazılmasını engeller', () => {
    kasa.planEkle(PLAN);
    kasa.kapat();
    const baska = new BellekAnahtarSaglayici();
    baska.yaz(Buffer.alloc(32, 7));
    kasa = kasayiAc(baska);
    expect(kasa.durum).toBe('anahtar_yok');
    expect(() => kasa.planEkle(PLAN)).toThrow(KasaKilitli);
  });

  it('eski kasada her şifreli alanı doğrulayarak doğrulama kaydını oluşturur', () => {
    kasa.planEkle(PLAN);
    kasa.kapat();
    dbIle(db => db.exec('DROP TABLE kasa_dogrulama'));
    const baska = new BellekAnahtarSaglayici();
    baska.yaz(Buffer.alloc(32, 9));
    kasa = kasayiAc(baska);
    expect(kasa.durum).toBe('anahtar_yok');
    kasa.kapat();
    kasa = kasayiAc();
    expect(kasa.durum).toBe('acik');
    expect(kasa.panelGorunumu()).toHaveLength(1);
    expect(dbIle(db => db.get('SELECT id FROM kasa_dogrulama'))).toEqual({ id: 1 });
  });

  it('doğrulama kaydı olmayan boş eski kasa doğru anahtarla açılır ve kayıt oluşturulur', () => {
    kasa.kapat();
    dbIle(db => db.exec('DROP TABLE kasa_dogrulama'));
    kasa = kasayiAc();
    expect(kasa.durum).toBe('acik');
    expect(dbIle(db => db.get('SELECT id FROM kasa_dogrulama'))).toEqual({ id: 1 });
    expect(() => kasa.planEkle(PLAN)).not.toThrow();
  });

  it('doğrulama kaydı olmayan boş eski kasa yanlış anahtarla da açılabilir ama sonra o anahtara bağlanır', () => {
    kasa.kapat();
    dbIle(db => db.exec('DROP TABLE kasa_dogrulama'));
    const baska = new BellekAnahtarSaglayici();
    baska.yaz(Buffer.alloc(32, 9));
    kasa = kasayiAc(baska);
    kasa.planEkle(PLAN);
    kasa.kapat();
    // İlk anahtar artık yeni verinin anahtarı değil: eski anahtarla açılış kilitli kalır.
    kasa = kasayiAc(saglayici);
    expect(kasa.durum).toBe('anahtar_yok');
  });

  it('günlük yedeği aynı hedefe yeniden alır', async () => {
    const hedef = join(dizin, 'gunluk.db');
    await kasa.backup(hedef);
    kasa.planEkle(PLAN);
    await kasa.backup(hedef);
    const yedek = dbAc(hedef);
    try { expect(yedek.get('SELECT count(*) AS sayi FROM reminder_plan')).toEqual({ sayi: 1 }); }
    finally { yedek.kapat(); }
  });

  it('açık kasa gün içinde bir kez yedeklenir, gün bilgisi yeniden açılışta korunur', async () => {
    kasa.kapat();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const hedef = `${yol}.yedek`;
      kasa = kasayiAc();
      kasa.planEkle(PLAN);
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() => expect(statSync(hedef).mode & 0o777).toBe(0o600));
      const ilk = readFileSync(hedef);
      kasa.kapat();
      kasa = kasayiAc();
      kasa.planEkle(PLAN);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(readFileSync(hedef)).toEqual(ilk);
      const dun = new Date(Date.now() - 86_400_000);
      utimesSync(hedef, dun, dun);
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() => expect(readFileSync(hedef)).not.toEqual(ilk));
    } finally {
      kasa.kapat();
      vi.useRealTimers();
    }
  });
  it('kendi migration zincirini uygular, veriyi aynı anahtarla yeniden açar', () => {
    expect(saglayici.oku()).toHaveLength(32);
    expect(statSync(yol).mode & 0o777).toBe(0o600);
    dbIle(db => {
      expect(db.get('PRAGMA user_version')).toEqual({ user_version: 1 });
      expect(db.all("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")).toEqual([
        { name: 'action_token' }, { name: 'kasa_dogrulama' }, { name: 'reminder_fire' }, { name: 'reminder_plan' },
      ]);
    });
    const { id } = kasa.planEkle(PLAN);
    kasa.kapat();
    const yaz = vi.spyOn(saglayici, 'yaz');
    kasa = kasayiAc();
    expect(yaz).not.toHaveBeenCalled();
    expect(kasa.durum).toBe('acik');
    expect(kasa.panelGorunumu()).toEqual([{
      sinif: 'saglik', id, dilim: 'sabah', etkin: true, olusturuldu: expect.any(Number),
      saglik: { sinif: 'saglik', deger: PLAN.saglik },
      zamanlama: { sinif: 'saglik', deger: PLAN.zamanlama },
    }]);
    expect(kasa.bildirimMetni('olmayan-id', 'mac')).toBeUndefined();
  });

  it('anahtar yazımı başarısızsa disk üzerinde kasa oluşturmaz', () => {
    const kayipYol = join(dizin, 'yeni');
    const anahtarSaglayici = {
      oku: () => null,
      yaz: () => { throw new Error('Test Keychain hatası'); },
    };
    expect(() => kasaAc({ yollar: { ortam: { OFIS_VERI_DIZINI: kayipYol } }, anahtarSaglayici })).toThrow('Test Keychain hatası');
    expect(existsSync(join(kayipYol, 'kisisel.db'))).toBe(false);
  });

  it('004 kasasını sırayla yükseltir, eski planı ve tablo/satır AAD sınırlarını korur', () => {
    const { id } = kasa.planEkle(PLAN);
    kasa.hatirlatma();
    expect(dbIle(db => db.get('PRAGMA user_version'))).toEqual({ user_version: 4 });
    kasa.kapat();
    kasa = kasayiAc();
    const takvim = kasa.takvim();
    expect(dbIle(db => db.get('PRAGMA user_version'))).toEqual({ user_version: 5 });
    const notlar = kasa.notlar();
    expect(dbIle(db => db.get('PRAGMA user_version'))).toEqual({ user_version: 6 });
    const finans = kasa.kfinans();
    expect(dbIle(db => db.get('PRAGMA user_version'))).toEqual({ user_version: 7 });
    expect(kasa.panelGorunumu()).toMatchObject([{ id, saglik: { deger: PLAN.saglik } }]);
    const blob = finans.sifrele('ledger_entry', 's1', 'finans kanaryası');
    expect(finans.coz('ledger_entry', 's1', blob, z.string())).toBe('finans kanaryası');
    expect(() => finans.coz('ledger_entry', 's2', blob, z.string())).toThrow(KasaCozmeHatasi);
    expect(() => finans.coz('finance_answer', 's1', blob, z.string())).toThrow(KasaCozmeHatasi);
    expect(() => notlar.coz('personal_item', 's1', blob, z.string())).toThrow(KasaCozmeHatasi);
    expect(() => takvim.coz('calendar_event', 's1', blob, z.string())).toThrow(KasaCozmeHatasi);
    kasa.kapat();
    expect(() => finans.sifrele('ledger_entry', 's1', 'x')).toThrow(KasaKilitli);
    kasa = kasayiAc();
    expect(kasa.kfinans().coz('ledger_entry', 's1', blob, z.string())).toBe('finans kanaryası');
  });

  it('sürüm 5 olarak işaretlenmiş not/finans kasasını veri kaybetmeden onarır', () => {
    const notlar = kasa.notlar();
    const finans = kasa.kfinans();
    const not = notlar.sifrele('personal_item', 'n1', 'eski not');
    const hareket = finans.sifrele('ledger_entry', 'f1', 'eski finans');
    notlar.db.run("INSERT INTO personal_item VALUES ('n1', 'not', 'ozel', NULL, 'acik', 1, NULL, 0, ?)", not);
    finans.db.run("INSERT INTO ledger_entry VALUES ('f1', '2026-11-22', ?)", hareket);
    kasa.kapat();
    dbIle(db => db.exec('DROP TABLE calendar_task; DROP TABLE calendar_event; DROP TABLE calendar_source; DROP TABLE google_baglanti; PRAGMA user_version = 5'));
    kasa = kasayiAc();
    expect(kasa.takvim().db.get('SELECT COUNT(*) AS n FROM calendar_source')).toEqual({ n: 0 });
    const yeniNotlar = kasa.notlar();
    const yeniFinans = kasa.kfinans();
    const n = yeniNotlar.db.get<{ veri_enc: Uint8Array }>("SELECT veri_enc FROM personal_item WHERE id = 'n1'");
    const f = yeniFinans.db.get<{ veri_enc: Uint8Array }>("SELECT veri_enc FROM ledger_entry WHERE id = 'f1'");
    expect(yeniNotlar.coz('personal_item', 'n1', n!.veri_enc, z.string())).toBe('eski not');
    expect(yeniFinans.coz('ledger_entry', 'f1', f!.veri_enc, z.string())).toBe('eski finans');
  });

  it('DB, WAL, blob ve yedek baytları açık metin içermez', async () => {
    const { id } = kasa.planEkle(PLAN);
    const yedekYolu = join(dizin, 'yedek.db');
    await kasa.backup(yedekYolu);
    expect(statSync(yedekYolu).mode & 0o777).toBe(0o600);
    expect(statSync(`${yol}-wal`).mode & 0o777).toBe(0o600);

    const ham = dbIle(db => db.get<{ saglik_enc: Uint8Array; schedule_enc: Uint8Array }>(
      'SELECT saglik_enc, schedule_enc FROM reminder_plan WHERE id = ?', id,
    ));
    if (ham === undefined) throw new Error('Plan kaydı bulunamadı');
    expect(ham.saglik_enc[0]).toBe(1);
    expect(ham.schedule_enc[0]).toBe(1);
    expect(ham.saglik_enc.slice(1, 13)).not.toEqual(ham.schedule_enc.slice(1, 13));
    const yedek = dbAc(yedekYolu);
    try {
      expect(yedek.get('SELECT id, saglik_enc, schedule_enc FROM reminder_plan')).toEqual({ ...ham, id });
    } finally {
      yedek.kapat();
    }
    const dosyalar = [readFileSync(yol), readFileSync(`${yol}-wal`), readFileSync(yedekYolu)];
    kasa.kapat();
    dosyalar.push(readFileSync(yol));
    const sirlar = [...Object.values(PLAN.saglik), ...Object.values(PLAN.zamanlama)];
    for (const baytlar of [...dosyalar, Buffer.from(ham.saglik_enc), Buffer.from(ham.schedule_enc)]) {
      for (const sir of sirlar) expect(baytlar.includes(Buffer.from(sir))).toBe(false);
    }
  });

  it('aynı alanı farklı satıra taşımayı AAD ile reddeder', () => {
    const birinci = kasa.planEkle(PLAN);
    const ikinci = kasa.planEkle(PLAN);
    dbIle(db => db.run(`UPDATE reminder_plan SET saglik_enc =
      (SELECT saglik_enc FROM reminder_plan WHERE id = ?) WHERE id = ?`, birinci.id, ikinci.id));
    expect(() => kasa.panelGorunumu()).toThrow(KasaCozmeHatasi);
  });

  it('blobu aynı satırda farklı sütuna taşımayı AAD ile reddeder', () => {
    const { id } = kasa.planEkle(PLAN);
    dbIle(db => db.run('UPDATE reminder_plan SET schedule_enc = saglik_enc WHERE id = ?', id));
    expect(() => kasa.panelGorunumu()).toThrow(KasaCozmeHatasi);
  });

  it('değiştirilmiş şifreli baytı reddeder', () => {
    const { id } = kasa.planEkle(PLAN);
    dbIle(db => {
      const satir = db.get<{ saglik_enc: Uint8Array }>('SELECT saglik_enc FROM reminder_plan WHERE id = ?', id);
      if (satir === undefined) throw new Error('Plan kaydı bulunamadı');
      const blob = Buffer.from(satir.saglik_enc);
      blob[blob.length - 1] = (blob.at(-1) ?? 0) ^ 1;
      db.run('UPDATE reminder_plan SET saglik_enc = ? WHERE id = ?', blob, id);
    });
    expect(() => kasa.panelGorunumu()).toThrow(KasaCozmeHatasi);
    expect(kasa.bildirimMetni(id, 'mac')).toBe('Hatırlatma · Sabah');
  });

  it('anahtar kaybında dosyayı değiştirmeden bütün erişimi kilitler', async () => {
    const { id } = kasa.planEkle(PLAN);
    kasa.kapat();
    const ilkBaytlar = readFileSync(yol);
    const ilkBilgi = statSync(yol);
    const ilkDosyalar = readdirSync(dizin);
    const kayip = new BellekAnahtarSaglayici();
    const yaz = vi.spyOn(kayip, 'yaz');
    kasa = kasayiAc(kayip);

    expect(kasa.durum).toBe('anahtar_yok');
    expect(() => kasa.panelGorunumu()).toThrow(KasaKilitli);
    expect(() => kasa.bildirimMetni(id, 'telegram')).toThrow(KasaKilitli);
    expect(() => kasa.planEkle(PLAN)).toThrow(KasaKilitli);
    await expect(kasa.backup(join(dizin, 'yedek.db'))).rejects.toThrow(KasaKilitli);
    expect(yaz).not.toHaveBeenCalled();
    expect(kayip.oku()).toBeNull();
    expect(readFileSync(yol)).toEqual(ilkBaytlar);
    expect(statSync(yol).mtimeMs).toBe(ilkBilgi.mtimeMs);
    expect(statSync(yol).ctimeMs).toBe(ilkBilgi.ctimeMs);
    expect(readdirSync(dizin)).toEqual(ilkDosyalar);
    kasa.kapat();
    kasa = kasayiAc();
    expect(kasa.panelGorunumu()).toMatchObject([{ id }]);
  });
});
