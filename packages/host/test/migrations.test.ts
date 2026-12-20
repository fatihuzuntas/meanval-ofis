import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dbAc, type Db } from '../src/db.js';
import { CEKIRDEK_TABLOLAR } from '../src/migrations/001_cekirdek.js';
import { MIGRATIONLAR, migrationUygula, semaSurumu, type Migration } from '../src/migrations/index.js';

let dizin: string;
let db: Db;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'oh-'));
  db = dbAc(join(dizin, 'ofis.db'));
});

afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

const sema = (): unknown[] =>
  db.all("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name");
const tablolar = (): string[] =>
  db
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .map((s) => s.name)
    .sort();

describe('migration', () => {
  it('boş DB’de §10.3’ün 12 tablosunu ve kayit_modu tablosunu kurar (001-002)', () => {
    const sonuc = migrationUygula(db, MIGRATIONLAR.slice(0, 2));
    expect(sonuc).toEqual({ onceki: 0, simdiki: 2, uygulanan: ['001_cekirdek', '002_kayit_modu'] });
    expect(tablolar()).toEqual([...CEKIRDEK_TABLOLAR, 'kayit_modu'].sort());
  });

  it('varsayılan liste M1a/M2 göçlerini (003-005) sırayla içerir', () => {
    expect(MIGRATIONLAR.slice(0, 5).map((m) => m.ad)).toEqual([
      '001_cekirdek', '002_kayit_modu', '003_m1a_intake', '004_m1a_outbox', '005_m2_envanter',
    ]);
    const sonuc = migrationUygula(db);
    expect(sonuc.onceki).toBe(0);
    expect(sonuc.simdiki).toBe(26);
    expect(semaSurumu(db)).toBe(26);
    expect(MIGRATIONLAR.at(-1)?.ad).toBe('026_terminal_oturumu');
    expect(tablolar()).toEqual(expect.arrayContaining([
      'intake_session', 'notification_outbox', 'repo_inventory', 'contribution', 'inventory_sync', 'task_attachment',
      'kesif_alan', 'kesif_gozlemi',
      'yansima_durumu', 'musteri_yansima', 'hizmet_yansima', 'odeme_yansima', 'teklif_yansima',
      'musteri_bagi', 'musteri_oneri', 'netlestirme_adayi', 'netlestirme_karti', 'bakim_donem_karari', 'bekci_durumu',
      'fatura_yansima', 'fatura_durumu', 'fatura_elle_kart',
      'fiyat_kalibrasyon', 'fiyat_katalogu', 'fiyat_karari', 'fiyat_kalibrasyon_durumu', 'doviz_kuru', 'kur_durumu',
      'terminal_oturumu',
    ]));
    const indeksler = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'kesif_%'").map((i) => i.name);
    expect(indeksler.sort()).toEqual(['kesif_gozlemi_fqdn', 'kesif_gozlemi_son']);
    const yansimaIndeksleri = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE '%_yansima_musteri'").map((i) => i.name);
    expect(yansimaIndeksleri.sort()).toEqual(['fatura_yansima_musteri', 'hizmet_yansima_musteri', 'odeme_yansima_musteri', 'teklif_yansima_musteri']);
    expect(() => db.run("INSERT INTO yansima_durumu(id) VALUES (2)")).toThrow();
  });

  it('021 dolu v20 yansımasını korur ve doğrulanmamış bakım alanlarını boş bırakır', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 20));
    db.run("INSERT INTO musteri_yansima(id, ad, durum, nesil, cekildi_at) VALUES ('m', 'Örnek', 'aktif', 1, 1)");
    db.run(`INSERT INTO hizmet_yansima(id, musteri_id, tur, donem_bitis, donem_yil, para_birimi, hesap_sahibi,
      odeyen, yansitma, aktif, nesil, cekildi_at) VALUES ('h', 'm', 'bakim', '2027-01-01', 1, 'TRY', 'biz', 'biz', 'ayri', 1, 1, 1)`);
    db.run(`INSERT INTO odeme_yansima(id, musteri_id, hizmet_id, aciklama, durum, vade, para_birimi, nesil, cekildi_at)
      VALUES ('o', 'm', 'h', 'Örnek', 'bekliyor', '2027-01-01', 'TRY', 1, 1)`);
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 21))).toEqual({ onceki: 20, simdiki: 21, uygulanan: ['021_bakim'] });
    expect(db.get('SELECT durum, ucret_erteleme_bitis FROM musteri_yansima')).toEqual({ durum: 'aktif', ucret_erteleme_bitis: null });
    expect(db.get('SELECT kok_tarih, dahil_bitis, donem_bitis FROM hizmet_yansima'))
      .toEqual({ kok_tarih: null, dahil_bitis: null, donem_bitis: '2027-01-01' });
    expect(db.get('SELECT durum, tur, revizyon FROM odeme_yansima')).toEqual({ durum: 'bekliyor', tur: null, revizyon: null });
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 21)).uygulanan).toEqual([]);
  });

  it('022 dolu v21 yansımasını korur; fatura alanları boş, başlangıç günü göçte yazılmaz', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 21));
    db.run("INSERT INTO musteri_yansima(id, ad, durum, nesil, cekildi_at) VALUES ('m', 'Örnek', 'aktif', 1, 1)");
    db.run(`INSERT INTO odeme_yansima(id, musteri_id, aciklama, durum, vade, para_birimi, nesil, cekildi_at, revizyon)
      VALUES ('o', 'm', 'Örnek', 'odendi', '2026-01-01', 'TRY', 1, 1, 3)`);
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 22))).toEqual({ onceki: 21, simdiki: 22, uygulanan: ['022_fatura'] });
    expect(db.get('SELECT durum, revizyon, fatura_id, fatura_muaf_gerekce, fatura_muaf_at FROM odeme_yansima'))
      .toEqual({ durum: 'odendi', revizyon: 3, fatura_id: null, fatura_muaf_gerekce: null, fatura_muaf_at: null });
    expect(db.get('SELECT COUNT(*) AS n FROM fatura_durumu')).toEqual({ n: 0 });
    expect(() => db.run("INSERT INTO fatura_durumu(id, kart_baslangic_gunu) VALUES (2, '2026-11-25')")).toThrow();
    const indeks = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'odeme_yansima_fatura'");
    expect(indeks).toHaveLength(1);
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 22)).uygulanan).toEqual([]);
  });

  it('023 dolu v22 yansımasını korur; yeni alanlar boş, katalog ve kararlar boş başlar', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 22));
    db.run("INSERT INTO musteri_yansima(id, ad, durum, nesil, cekildi_at) VALUES ('m', 'Örnek', 'aktif', 1, 1)");
    db.run(`INSERT INTO teklif_yansima(id, musteri_id, baslik, durum, toplam_kurus, para_birimi, nesil, cekildi_at)
      VALUES ('t', 'm', 'Örnek', 'kabul', 100, 'TRY', 1, 1)`);
    db.run(`INSERT INTO odeme_yansima(id, musteri_id, aciklama, durum, vade, para_birimi, nesil, cekildi_at, fatura_id)
      VALUES ('o', 'm', 'Örnek', 'bekliyor', '2026-01-01', 'TRY', 1, 1, 'f')`);
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 23))).toEqual({ onceki: 22, simdiki: 23, uygulanan: ['023_fiyat'] });
    expect(db.get('SELECT durum, toplam_kurus, tur, ust_teklif_id, fiyat_ref, revizyon FROM teklif_yansima'))
      .toEqual({ durum: 'kabul', toplam_kurus: 100, tur: null, ust_teklif_id: null, fiyat_ref: null, revizyon: null });
    expect(db.get('SELECT fatura_id, teklif_id FROM odeme_yansima')).toEqual({ fatura_id: 'f', teklif_id: null });
    for (const tablo of ['fiyat_kalibrasyon', 'fiyat_katalogu', 'fiyat_karari', 'fiyat_kalibrasyon_durumu']) {
      expect(db.get(`SELECT COUNT(*) AS n FROM ${tablo}`)).toEqual({ n: 0 });
    }
    const katalog = (surum: number, durum: string): unknown => db.run(`INSERT INTO fiyat_katalogu(surum, durum, kaynak, para_birimi,
      icerik_json, icerik_ozeti, dayanak_json, olusturma_at) VALUES (?, ?, 'kalibrasyon', 'TRY', '{}', 'x', '{}', 1)`, surum, durum);
    katalog(1, 'etkin');
    expect(() => katalog(2, 'etkin')).toThrow();
    katalog(2, 'oneri');
    expect(() => katalog(3, 'oneri')).toThrow();
    expect(() => katalog(0, 'emekli')).toThrow();
    expect(() => db.run("INSERT INTO fiyat_kalibrasyon(id, girdi_json, guncelleme_at) VALUES (1, 'bozuk', 1)")).toThrow();
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 23)).uygulanan).toEqual([]);
  });

  it('024 bakım kararlarını korur, `tarife` kaynağını açar; yerel tablolar boş başlar', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 23));
    db.run(`INSERT INTO bakim_donem_karari(hizmet_id, donem_baslangic, donem_bitis, fiyat_kurus, para_birimi, fiyat_kaynagi, onay_at)
      VALUES ('h', '2026-01-01', '2027-01-01', 500, 'TRY', 'satir', 7)`);
    expect(() => db.run(`INSERT INTO bakim_donem_karari(hizmet_id, donem_baslangic, donem_bitis, fiyat_kurus, para_birimi,
      fiyat_kaynagi, onay_at) VALUES ('h', '2027-01-01', '2028-01-01', 500, 'USD', 'tarife', 7)`)).toThrow();
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 24))).toEqual({ onceki: 23, simdiki: 24, uygulanan: ['024_fiyat_modeli'] });
    expect(db.all('SELECT id, hizmet_id, fiyat_kurus, fiyat_kaynagi, onay_at FROM bakim_donem_karari'))
      .toEqual([{ id: 1, hizmet_id: 'h', fiyat_kurus: 500, fiyat_kaynagi: 'satir', onay_at: 7 }]);
    db.run(`INSERT INTO bakim_donem_karari(hizmet_id, donem_baslangic, donem_bitis, fiyat_kurus, para_birimi, fiyat_kaynagi, onay_at)
      VALUES ('h', '2027-01-01', '2028-01-01', 10000, 'USD', 'tarife', 8)`);
    expect(() => db.run(`INSERT INTO bakim_donem_karari(hizmet_id, donem_baslangic, donem_bitis, fiyat_kurus, para_birimi,
      fiyat_kaynagi, onay_at) VALUES ('h', '2027-01-01', '2028-01-01', 1, 'USD', 'tarife', 8)`)).toThrow();
    for (const tablo of ['musteri_yerel', 'hizmet_yerel', 'odeme_yerel', 'fatura_ayari', 'site_fiyat_karari']) {
      expect(db.get(`SELECT COUNT(*) AS n FROM ${tablo}`)).toEqual({ n: 0 });
    }
    expect(() => db.run("INSERT INTO musteri_yerel(musteri_id, backend, guncelleme_at) VALUES ('m', 'belki', 1)")).toThrow();
    expect(() => db.run("INSERT INTO hizmet_yerel(hizmet_id, odeyecek, guncelleme_at) VALUES ('h', '', 1)")).toThrow();
    expect(() => db.run("INSERT INTO fatura_ayari(id, varsayilan, guncelleme_at) VALUES (2, 'gerekli', 1)")).toThrow();
    expect(db.all("SELECT name FROM pragma_table_info('fiyat_karari') WHERE name = 'faturali'")).toHaveLength(1);
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'bakim_donem_karari_021'")).toBeUndefined();
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 24)).uygulanan).toEqual([]);
  });

  it('025 dolu site kararlarını korur, teklif bağını açar; kur tablosu kaynak başına tek satır', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 24));
    db.run(`INSERT INTO fiyat_katalogu(surum, durum, kaynak, para_birimi, icerik_json, icerik_ozeti, dayanak_json, olusturma_at)
      VALUES (1, 'etkin', 'kalibrasyon', 'USD', '{}', 'x', '{}', 1)`);
    const karar = (ref: string, durum: string): unknown => db.run(`INSERT INTO site_fiyat_karari(ref, musteri_id, etiket, backend,
      katalog_surumu, girdi_json, sonuc_json, para_birimi, onerilen_kurus, onaylanan_kurus, faturali, durum, olusturma_at, karar_at)
      VALUES (?, 'm', 'Yeni site', 'var', 1, '{}', '{}', 'USD', 150000, 140000, 1, ?, 5, 6)`, ref, durum);
    karar('sk-a', 'onaylandi');
    karar('sk-b', 'reddedildi');
    expect(() => karar('sk-c', 'teklif_yazildi')).toThrow();
    db.run("INSERT INTO odeme_yansima(id, musteri_id, aciklama, durum, vade, para_birimi, nesil, cekildi_at) VALUES ('o', 'm', 'a', 'odendi', '2026-01-01', 'USD', 1, 1)");
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 25))).toEqual({ onceki: 24, simdiki: 25, uygulanan: ['025_kur_ana_teklif'] });
    expect(db.all('SELECT id, ref, durum, onaylanan_kurus, faturali, karar_at, teklif_id, musteri_sonucu, sonuc_at FROM site_fiyat_karari ORDER BY id'))
      .toEqual([
        { id: 1, ref: 'sk-a', durum: 'onaylandi', onaylanan_kurus: 140000, faturali: 1, karar_at: 6, teklif_id: null, musteri_sonucu: null, sonuc_at: null },
        { id: 2, ref: 'sk-b', durum: 'reddedildi', onaylanan_kurus: 140000, faturali: 1, karar_at: 6, teklif_id: null, musteri_sonucu: null, sonuc_at: null },
      ]);
    karar('sk-c', 'teklif_yazildi');
    expect(db.get("SELECT id FROM site_fiyat_karari WHERE ref = 'sk-c'")).toEqual({ id: 3 });
    expect(() => db.run("UPDATE site_fiyat_karari SET musteri_sonucu = 'belki' WHERE ref = 'sk-c'")).toThrow();
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'site_fiyat_karari_024'")).toBeUndefined();
    expect(db.get("SELECT tahsil_kurus, tahsil_para, kur_e4, kur_gunu, kur_kaynagi FROM odeme_yansima WHERE id = 'o'"))
      .toEqual({ tahsil_kurus: null, tahsil_para: null, kur_e4: null, kur_gunu: null, kur_kaynagi: null });
    const kur = (gun: string, kaynak: string, kurE4: number): unknown => db.run(
      "INSERT INTO doviz_kuru(para, gun, kaynak, kur_e4, cekildi_at) VALUES ('USD', ?, ?, ?, 1)", gun, kaynak, kurE4);
    kur('2026-11-24', 'tcmb', 506286);
    kur('2026-11-24', 'elle', 505000);
    expect(() => kur('2026-11-24', 'tcmb', 506000)).toThrow();
    for (const [gun, kaynak, kurE4] of [['2026-11-25', 'ecb', 506286], ['24.11.2026', 'tcmb', 506286], ['2026-11-25', 'tcmb', 9999]] as const) {
      expect(() => kur(gun, kaynak, kurE4), `${gun} ${kaynak} ${kurE4}`).toThrow();
    }
    expect(() => db.run("INSERT INTO doviz_kuru(para, gun, kaynak, kur_e4, cekildi_at) VALUES ('GBP', '2026-11-24', 'tcmb', 600000, 1)")).toThrow();
    expect(() => db.run('INSERT INTO kur_durumu(id) VALUES (2)')).toThrow();
    db.run('INSERT INTO kur_durumu(id) VALUES (1)');
    expect(db.get('SELECT son_basarili_gun, deneme_gunu, deneme_adedi FROM kur_durumu')).toEqual({ son_basarili_gun: null, deneme_gunu: null, deneme_adedi: 0 });
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 25)).uygulanan).toEqual([]);
  });

  it('026 dolu 025 DB’yi yükseltir; terminal_oturumu sütun, indeks ve kısıtları doğru, ikinci açılış çoğaltmaz', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 25));
    db.run("INSERT INTO doviz_kuru(para, gun, kaynak, kur_e4, cekildi_at) VALUES ('USD', '2026-11-27', 'tcmb', 510000, 1)");
    expect(tablolar()).not.toContain('terminal_oturumu');
    expect(migrationUygula(db)).toEqual({ onceki: 25, simdiki: 26, uygulanan: ['026_terminal_oturumu'] });
    expect(db.get('SELECT kur_e4 FROM doviz_kuru')).toEqual({ kur_e4: 510000 });
    const sutunlar = db.all<{ name: string }>('PRAGMA table_info(terminal_oturumu)').map((s) => s.name);
    expect(sutunlar).toEqual([
      'term_id', 'session_id', 'hedef_tur', 'hedef_id', 'hesap_id', 'hassasiyet', 'durum',
      'baslangic', 'son_etkinlik', 'bitis', 'cikis_kodu',
    ]);
    expect(db.get("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'terminal_oturumu_hedef'"))
      .toEqual({ name: 'terminal_oturumu_hedef' });
    const ekle = (t: string, s: string, ht: string, hi: string, hs: string, d: string): unknown => db.run(
      `INSERT INTO terminal_oturumu(term_id, session_id, hedef_tur, hedef_id, hesap_id, hassasiyet, durum, baslangic, son_etkinlik)
       VALUES (?, ?, ?, ?, 'hesap-1', ?, ?, 100, 100)`, t, s, ht, hi, hs, d);
    ekle('t1', 's1', 'proje', 'ai-ofis', 'is', 'canli');
    expect(() => ekle('t2', 's1', 'proje', 'ai-ofis', 'is', 'canli')).toThrow();
    for (const [ht, hi, hs, d] of [['baska', 'p', 'is', 'canli'], ['kisisel', '..', 'ozel', 'canli'],
      ['kisisel', 'çalışma', 'ozel', 'canli'], ['proje', 'p', 'finans', 'canli'], ['proje', 'p', 'is', 'iptal']] as const) {
      expect(() => ekle(`x-${ht}-${hi}-${hs}-${d}`, `u-${ht}-${hi}-${hs}-${d}`, ht, hi, hs, d)).toThrow();
    }
    expect(migrationUygula(db).uygulanan).toEqual([]);
    expect(db.get('SELECT COUNT(*) AS n FROM terminal_oturumu')).toEqual({ n: 1 });
  });

  it('002 sürümlü mevcut DB 005\'e yükseltilir; veri korunur, ikinci koşu boş', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 2));
    db.run('INSERT INTO kayit_modu(id, acik, rev) VALUES (1, 1, 4)');
    db.kapat();
    db = dbAc(join(dizin, 'ofis.db'));
    const sonuc = migrationUygula(db);
    expect(sonuc.onceki).toBe(2);
    expect(sonuc.uygulanan.slice(0, 3)).toEqual(['003_m1a_intake', '004_m1a_outbox', '005_m2_envanter']);
    expect(semaSurumu(db)).toBe(MIGRATIONLAR.length);
    expect(db.get('SELECT acik, rev FROM kayit_modu WHERE id = 1')).toEqual({ acik: 1, rev: 4 });
    expect(tablolar()).toContain('notification_outbox');
    expect(migrationUygula(db).uygulanan).toEqual([]);
  });

  it('kayit_modu tek satırlıdır; acik 0/1, rev negatif olamaz', () => {
    migrationUygula(db);
    db.run('INSERT INTO kayit_modu(id, acik, rev) VALUES (1, 1, 3)');
    for (const sql of [
      'INSERT INTO kayit_modu(id, acik, rev) VALUES (2, 0, 0)',
      'UPDATE kayit_modu SET acik = 2',
      'UPDATE kayit_modu SET rev = -1',
    ]) {
      expect(() => db.run(sql), sql).toThrow();
    }
  });

  it('iki kez koşunca şema değişmez', () => {
    migrationUygula(db);
    const once = sema();
    expect(migrationUygula(db)).toEqual({ onceki: MIGRATIONLAR.length, simdiki: MIGRATIONLAR.length, uygulanan: [] });
    expect(sema()).toEqual(once);
    // Yeniden açılan bağlantıda da aynı
    db.kapat();
    db = dbAc(join(dizin, 'ofis.db'));
    expect(migrationUygula(db).uygulanan).toEqual([]);
    expect(sema()).toEqual(once);
  });

  it('008, sütunu olmayan eski 007 görevine iş varsayılanını ve sınıf kısıtını ekler', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 7));
    db.exec('ALTER TABLE task DROP COLUMN sensitivity');
    db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('eski', 1, 'kullanici', '', 'c', 'bitti')");
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 8)).uygulanan).toEqual(['008_gorev_hassasiyeti']);
    expect(db.get("SELECT sensitivity FROM task WHERE id = 'eski'")).toEqual({ sensitivity: 'is' });
    expect(() => db.run("UPDATE task SET sensitivity = 'saglik'")).toThrow();
    expect(() => db.run("UPDATE task SET sensitivity = 'ozel'")).not.toThrow();
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 8)).uygulanan).toEqual([]);
  });

  it('009, eski proc satırına boş (bilinmeyen) compose hedefi sütunu ekler', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 8));
    db.run(`INSERT INTO proc(id, project_id, profile_id, log_path, status, started_at) VALUES ('p', 'c', 'x', '/l', 'durdu', 1)`);
    expect(migrationUygula(db).uygulanan).toContain('009_proc_compose_hedefi');
    expect(db.get("SELECT compose_target FROM proc WHERE id = 'p'")).toEqual({ compose_target: null });
  });

  it('010, bildirim politikası geçiş tablosunu göçle kurar; sınıfın önceden açtığı tablo ve satırı korunur', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 9));
    expect(tablolar()).not.toContain('notification_policy_gecis');
    // Eski host tabloyu OutboxPolitikasi kurulurken açıyordu: göç bu DB'yi bozmadan geçer.
    db.exec(`CREATE TABLE IF NOT EXISTS notification_policy_gecis(channel TEXT NOT NULL,
      policy_revision TEXT NOT NULL, config_hash TEXT NOT NULL, PRIMARY KEY(channel, policy_revision))`);
    db.run("INSERT INTO notification_policy_gecis VALUES ('telegram', 'r1', 'h1')");
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 10)).uygulanan).toEqual(['010_bildirim_politika_gecis']);
    expect(db.all('SELECT * FROM notification_policy_gecis')).toEqual([{ channel: 'telegram', policy_revision: 'r1', config_hash: 'h1' }]);
    expect(() => db.run("INSERT INTO notification_policy_gecis VALUES ('telegram', 'r1', 'h2')")).toThrow();
  });

  it('010, sıfırdan kurulan DB’de tabloyu kendisi açar', () => {
    migrationUygula(db);
    expect(tablolar()).toContain('notification_policy_gecis');
  });

  it('011, eski run satırına otomatik devam sütununu bilinmiyor (NULL) olarak ekler; yalnız 0/1 kabul eder', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 10));
    db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t', 1, 'kullanici', '', 'c', 'suruyor')");
    db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s', 't', 0, 'c', '', 'kuyrukta')");
    db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
      VALUES ('r', 's', 1, 'claude', 'h', '/yok', 'x', 'bitti')`);
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 11)).uygulanan).toEqual(['011_kosu_otomatik_devam']);
    expect(db.get("SELECT auto_resume FROM run WHERE id = 'r'")).toEqual({ auto_resume: null });
    expect(() => db.run("UPDATE run SET auto_resume = 2 WHERE id = 'r'")).toThrow();
    expect(() => db.run("UPDATE run SET auto_resume = 1 WHERE id = 'r'")).not.toThrow();
  });

  it('014, proje defteri tablosunu kurar; tür ve JSON kısıtı, (proje, zaman) indeksi', () => {
    migrationUygula(db, MIGRATIONLAR.slice(0, 13));
    expect(tablolar()).not.toContain('project_milestone');
    expect(migrationUygula(db, MIGRATIONLAR.slice(0, 14)).uygulanan).toEqual(['014_proje_defteri']);
    const ekle = (kind: string, veri: string) => db.run(`INSERT INTO project_milestone(id, project_id, kind, at, title,
      data_json, created_at, updated_at) VALUES (?, 'p', ?, 1, 't', ?, 1, 1)`, `${kind}-${veri.length}`, kind, veri);
    expect(() => ekle('not', '{}')).not.toThrow();
    expect(db.get('SELECT revision FROM project_milestone')).toEqual({ revision: 1 });
    expect(() => ekle('baska', '{}')).toThrow();
    expect(() => ekle('domain', '{bozuk')).toThrow();
    expect(db.get("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'project_milestone_proje'"))
      .toEqual({ name: 'project_milestone_proje' });
  });

  it('v4 §26.2 çekirdek sütunları: run.org_id, task.sensitivity (varsayılan is), run_org indeksi', () => {
    migrationUygula(db);
    const runSutun = db.all<{ name: string }>('PRAGMA table_info(run)').map((s) => s.name);
    expect(runSutun).toContain('org_id');
    db.run(
      "INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t1', 1, 'kullanici', 'p', 'x', 'suruyor')",
    );
    expect(db.get("SELECT sensitivity FROM task WHERE id = 't1'")).toEqual({ sensitivity: 'is' });
    expect(() =>
      db.run(
        "INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES ('t2', 1, 'kullanici', 'p', 'x', 'suruyor', 'saglik')",
      ),
    ).toThrow();
    expect(db.get("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'run_org'")).toEqual({
      name: 'run_org',
    });
  });

  it('CHECK ve yabancı anahtarlar etkin', () => {
    migrationUygula(db);
    expect(() =>
      db.run(
        "INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t', 1, 'baska', 'p', 'x', 'bitti')",
      ),
    ).toThrow();
    expect(() =>
      db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s', 'yok', 0, 'e', 'i', 'x')"),
    ).toThrow();
  });

  it('yarıda kalan migration transaction’la geri alınır', () => {
    const bozuk: Migration = {
      surum: MIGRATIONLAR.length + 1,
      ad: '00x_bozuk',
      uygula(d) {
        d.exec('CREATE TABLE yarim(x INTEGER)');
        d.exec('ALTER TABLE run ADD COLUMN gecici TEXT');
        throw new Error('yarıda kaldı');
      },
    };
    migrationUygula(db);
    const once = sema();
    expect(() => migrationUygula(db, [...MIGRATIONLAR, bozuk])).toThrow('yarıda kaldı');
    expect(semaSurumu(db)).toBe(MIGRATIONLAR.length);
    expect(sema()).toEqual(once);
  });

  it('ilk migration yarıda kalırsa DB boş ve user_version 0 kalır', () => {
    const bozuk: Migration = {
      surum: 1,
      ad: '001_bozuk',
      uygula(d) {
        d.exec('CREATE TABLE a(x INTEGER)');
        d.exec('BU SQL DEĞİL');
      },
    };
    expect(() => migrationUygula(db, [bozuk])).toThrow();
    expect(semaSurumu(db)).toBe(0);
    expect(tablolar()).toEqual([]);
  });

  it('Promise döndüren (async) migration reddedilir ve senkron kısmı geri alınır', async () => {
    migrationUygula(db);
    const once = sema();
    let sonra: () => void = () => undefined;
    const devam = new Promise<void>((coz) => {
      sonra = coz;
    });
    const asenkron = {
      surum: MIGRATIONLAR.length + 1,
      ad: '00x_async',
      async uygula(d: Db) {
        d.exec('CREATE TABLE ilk(x INTEGER)');
        await devam;
      },
    };
    // @ts-expect-error — async gövde Migration sözleşmesine derlemede de uymaz.
    const liste: Migration[] = [...MIGRATIONLAR, asenkron];
    expect(() => migrationUygula(db, liste)).toThrow(/senkron/);
    expect(semaSurumu(db)).toBe(MIGRATIONLAR.length);
    expect(sema()).toEqual(once);
    sonra();
    await devam;
  });

  it('host’tan yeni şemalı DB reddedilir; sıra boşluğu reddedilir', () => {
    db.exec(`PRAGMA user_version = ${MIGRATIONLAR.length + 1}`);
    expect(() => migrationUygula(db)).toThrow(/yeni/);
    const atlayan: Migration = { surum: MIGRATIONLAR.length + 2, ad: 'x', uygula: () => undefined };
    expect(() => migrationUygula(db, [...MIGRATIONLAR, atlayan])).toThrow(/sırası/);
  });
});
