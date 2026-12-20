// 002'de kalmış ofis.db host açılışında 023'e çıkar,
// eski satırlar korunur. Ayrıca çökme sonrası açılış (D5 index.ts:180): yarım koşu `interrupted`, bekleyen onay `expired`.
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dbAc } from '../../src/db.js';
import { migrationUygula, MIGRATIONLAR, semaSurumu } from '../../src/migrations/index.js';
import { GorevDeposu } from '../../src/orkestrasyon/depo.js';
import { OTOMATIK_DEVAM_DOSYASI, otomatikDevamMi } from '../../src/orkestrasyon/devam.js';
import { baglan, hostAc, hostSecenekleri, kurulumHazirla, sahteleriKur } from './yardimci.js';

const FIXTURE = fileURLToPath(new URL('../fixtures/config/gecerli-v4.yaml', import.meta.url));
let kok: string;
const temizlik: (() => unknown)[] = [];

beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'og-'));
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

async function eskiDb(veri: string, surum: number, ek: (db: ReturnType<typeof dbAc>) => void): Promise<void> {
  await mkdir(veri, { recursive: true, mode: 0o700 });
  const db = dbAc(join(veri, 'ofis.db'));
  try {
    migrationUygula(db, MIGRATIONLAR.slice(0, surum));
    ek(db);
  } finally {
    db.kapat();
  }
}

function gorevSatirlari(db: ReturnType<typeof dbAc>, durum: string): void {
  db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('g1', 1, 'kullanici', '', '', 'suruyor')");
  db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('a1', 'g1', 0, 'c1', '', 'calisiyor')");
  db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
    VALUES ('k1', 'a1', 1, 'codex', 'h1', '/yok', 'x', ?)`, durum);
}

describe('göç kaydı 006–026', () => {
  it('liste sırası 001→026, sıra boşluğu yok', () => {
    expect(MIGRATIONLAR.map((m) => m.surum)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
    ]);
    expect(MIGRATIONLAR.slice(5).map((m) => m.ad)).toEqual([
      '006_m3_yetenek', '007_m3_orkestra', '008_gorev_hassasiyeti', '009_proc_compose_hedefi',
      '010_bildirim_politika_gecis', '011_kosu_otomatik_devam', '012_mobil', '013_mobil_kurtarma',
      '014_proje_defteri', '015_gorev_ekleri', '016_kesif', '017_musteri_yansima', '018_musteri_bagi_oneri',
      '019_netlestirme', '020_kesit_surumu', '021_bakim', '022_fatura', '023_fiyat', '024_fiyat_modeli', '025_kur_ana_teklif',
      '026_terminal_oturumu',
    ]);
  });

  it('002 şemalı ofis.db host açılışında 026’ya yükselir ve eski koşu korunur', async () => {
    const k = await kurulumHazirla(kok, () => '');
    await cp(FIXTURE, k.yamlYolu);
    await eskiDb(k.veri, 2, (db) => gorevSatirlari(db, 'bitti'));
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    await host.kapat();
    const db = dbAc(host.yollar.ofisDb);
    try {
      expect(semaSurumu(db)).toBe(26);
      const tablolar = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name);
      expect(tablolar).toEqual(expect.arrayContaining([
        'capability_probe', 'artifact', 'intake_session', 'repo_inventory', 'notification_policy_gecis',
        'kesif_alan', 'kesif_gozlemi', 'musteri_yansima', 'yansima_durumu', 'musteri_bagi', 'musteri_oneri',
        'netlestirme_adayi', 'netlestirme_karti', 'bakim_donem_karari', 'bekci_durumu', 'terminal_oturumu',
      ]));
      const sutunlar = db.all<{ name: string }>('PRAGMA table_info(run)').map((s) => s.name);
      expect(sutunlar).toEqual(expect.arrayContaining(['capability_profile_json', 'auto_resume']));
      const procSutunlari = db.all<{ name: string }>('PRAGMA table_info(proc)').map((s) => s.name);
      expect(procSutunlari).toContain('compose_target');
      expect(db.get('SELECT id, status FROM run')).toEqual({ id: 'k1', status: 'bitti' });
    } finally {
      db.kapat();
    }
  });

  it('009 şemalı ofis.db (geçici tablo + işaret dosyası) 023’e yükselir; geçiş kaydı ve eski otomatik devam korunur', async () => {
    const k = await kurulumHazirla(kok, () => '');
    await cp(FIXTURE, k.yamlYolu);
    await eskiDb(k.veri, 9, (db) => {
      gorevSatirlari(db, 'bitti');
      // Eski host tabloyu sınıf kurulurken açıyordu; bağlanmış bir geçiş kaydı taşır.
      db.exec(`CREATE TABLE IF NOT EXISTS notification_policy_gecis(channel TEXT NOT NULL,
        policy_revision TEXT NOT NULL, config_hash TEXT NOT NULL, PRIMARY KEY(channel, policy_revision))`);
      db.run("INSERT INTO notification_policy_gecis VALUES ('telegram', 'rev-1', 'ozet-1')");
    });
    await mkdir(join(k.veri, 'kosular', 'k1'), { recursive: true });
    await writeFile(join(k.veri, 'kosular', 'k1', OTOMATIK_DEVAM_DOSYASI), '', { mode: 0o600 });
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    await host.kapat();
    const db = dbAc(host.yollar.ofisDb);
    try {
      expect(semaSurumu(db)).toBe(26);
      expect(db.all('SELECT * FROM notification_policy_gecis')).toEqual([
        { channel: 'telegram', policy_revision: 'rev-1', config_hash: 'ozet-1' },
      ]);
      // Göç dosyaya bakmaz (bilinmiyor); ilk okuma eski işareti sütuna taşır.
      expect(db.get("SELECT auto_resume FROM run WHERE id = 'k1'")).toEqual({ auto_resume: null });
      expect(otomatikDevamMi(new GorevDeposu(db), join(k.veri, 'kosular'), 'k1')).toBe(true);
      expect(db.get("SELECT auto_resume FROM run WHERE id = 'k1'")).toEqual({ auto_resume: 1 });
    } finally {
      db.kapat();
    }
  });

  it('çökme sonrası açılış: yarım koşu interrupted, bekleyen onay expired; RPC canlı', async () => {
    const k = await kurulumHazirla(kok, () => '');
    await cp(FIXTURE, k.yamlYolu);
    await eskiDb(k.veri, 7, (db) => {
      gorevSatirlari(db, 'onay_bekliyor');
      db.run(`INSERT INTO approval (id, run_id, task_id, kind, action_type, summary, input_json, status, requested_at)
        VALUES ('o1', 'k1', 'g1', 'dis_eylem', 'git.push', 'Git push', '{}', 'bekliyor', 1)`);
    });
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    const cagir = await baglan(host, temizlik);
    // Eski onay kartı çözülemez (host'ta bekleyen yok); kanca rolü olmadan kanca.onayIste reddedilir.
    expect(await cagir('onay.coz', { onayId: 'o1', izin: true })).toMatchObject({ ok: false, hata: { kod: 'onay_kapali' } });
    const db = dbAc(host.yollar.ofisDb);
    try {
      expect(db.get('SELECT status FROM run WHERE id = ?', 'k1')).toEqual({ status: 'interrupted' });
      expect(db.get('SELECT status FROM approval WHERE id = ?', 'o1')).toEqual({ status: 'expired' });
    } finally {
      db.kapat();
    }
  });

  it('025 şemalı ofis.db host açılışında 026’ya geçer; ikinci açılış veriyi çoğaltmaz', async () => {
    const k = await kurulumHazirla(kok, () => '');
    await cp(FIXTURE, k.yamlYolu);
    await eskiDb(k.veri, 25, (db) => {
      db.run("INSERT INTO doviz_kuru(para, gun, kaynak, kur_e4, cekildi_at) VALUES ('EUR', '2026-11-27', 'tcmb', 540000, 1)");
    });
    const ilk = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    await ilk.kapat();
    const ara = dbAc(ilk.yollar.ofisDb);
    try {
      expect(semaSurumu(ara)).toBe(26);
      ara.run(
        `INSERT INTO terminal_oturumu(term_id, session_id, hedef_tur, hedef_id, hesap_id, hassasiyet, durum, baslangic, son_etkinlik)
         VALUES ('t-1', 's-1', 'proje', 'ai-ofis', 'h1', 'is', 'bitti', 100, 100)`,
      );
    } finally {
      ara.kapat();
    }
    const ikinci = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    await ikinci.kapat();
    const son = dbAc(ikinci.yollar.ofisDb);
    try {
      expect(semaSurumu(son)).toBe(26);
      expect(son.get('SELECT kur_e4 FROM doviz_kuru')).toEqual({ kur_e4: 540000 });
      expect(son.get('SELECT COUNT(*) AS n FROM terminal_oturumu')).toEqual({ n: 1 });
    } finally {
      son.kapat();
    }
  });
});
