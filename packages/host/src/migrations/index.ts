// Şema göçleri: `PRAGMA user_version` ile sıralı, her biri kendi transaction'ında (plan §3.5).
import type { Db } from '../db.js';
import { cekirdek001 } from './001_cekirdek.js';
import { kayitModu002 } from './002_kayit_modu.js';
import { intake003 } from './003_m1a_intake.js';
import { m1aOutbox004 } from './004_m1a_outbox.js';
import { envanter005 } from './005_m2_envanter.js';
import { yetenek006 } from './006_m3_yetenek.js';
import { orkestra007 } from '../orkestrasyon/goc.js';
import { gorevHassasiyeti008 } from './008_gorev_hassasiyeti.js';
import { procComposeHedefi009 } from './009_proc_compose_hedefi.js';
import { bildirimPolitikaGecis010 } from './010_bildirim_politika_gecis.js';
import { kosuOtomatikDevam011 } from './011_kosu_otomatik_devam.js';
import { mobil012 } from './012_mobil.js';
import { mobilKurtarma013 } from './013_mobil_kurtarma.js';
import { projeDefteri014 } from './014_proje_defteri.js';
import { gorevEkleri015 } from './015_gorev_ekleri.js';
import { kesif016 } from './016_kesif.js';
import { musteriYansima017 } from './017_musteri_yansima.js';
import { musteriBagiOneri018 } from './018_musteri_bagi_oneri.js';
import { netlestirme019 } from './019_netlestirme.js';
import { kesitSurumu020 } from './020_kesit_surumu.js';
import { bakim021 } from './021_bakim.js';
import { fatura022 } from './022_fatura.js';
import { fiyat023 } from './023_fiyat.js';
import { fiyatModeli024 } from './024_fiyat_modeli.js';
import { kurAnaTeklif025 } from './025_kur_ana_teklif.js';
import { terminalOturumu026 } from './026_terminal_oturumu.js';

export interface Migration {
  /** 1'den başlayan, boşluksuz sıra numarası; uygulanınca user_version bu olur. */
  surum: number;
  ad: string;
  /**
   * Saf ve senkron olmalı; aynı girdi aynı şemayı üretir. Dönüş tipi `undefined`:
   * `async` (Promise döndüren) gövde derlemede reddedilir; çalışma anında da denetlenir.
   */
  uygula(db: Db): undefined;
}

export const MIGRATIONLAR: readonly Migration[] = [
  cekirdek001,
  kayitModu002,
  intake003,
  m1aOutbox004,
  envanter005,
  yetenek006,
  orkestra007,
  gorevHassasiyeti008,
  procComposeHedefi009,
  bildirimPolitikaGecis010,
  kosuOtomatikDevam011,
  mobil012,
  mobilKurtarma013,
  projeDefteri014,
  gorevEkleri015,
  kesif016,
  musteriYansima017,
  musteriBagiOneri018,
  netlestirme019,
  kesitSurumu020,
  bakim021,
  fatura022,
  fiyat023,
  fiyatModeli024,
  kurAnaTeklif025,
  terminalOturumu026,
];

export interface MigrationSonucu {
  onceki: number;
  simdiki: number;
  uygulanan: string[];
}

export function semaSurumu(db: Db): number {
  const satir = db.get<{ user_version: number }>('PRAGMA user_version');
  return satir?.user_version ?? 0;
}

/**
 * Eksik göçleri sırayla uygular. Idempotent: güncel DB'de hiçbir şey yapmaz.
 * Bir göç hata verirse onun transaction'ı (tablolar + user_version) geri alınır.
 */
export function migrationUygula(db: Db, liste: readonly Migration[] = MIGRATIONLAR): MigrationSonucu {
  liste.forEach((m, i) => {
    if (m.surum !== i + 1) throw new Error(`Migration sırası bozuk: ${m.ad} (${m.surum} ≠ ${i + 1})`);
  });
  const onceki = semaSurumu(db);
  if (onceki > liste.length) {
    throw new Error(`Veritabanı şeması (${onceki}) bu host'tan yeni (${liste.length}); eski host açılmaz`);
  }
  const uygulanan: string[] = [];
  for (const m of liste.slice(onceki)) {
    db.tx(() => {
      const donus: unknown = m.uygula(db);
      if (thenableMi(donus)) {
        // Askıdaki gövdenin reddi işlenmemiş kalmasın; tx geri alınır.
        Promise.resolve(donus).catch(() => undefined);
        throw new Error(`Migration senkron olmalı (Promise döndü): ${m.ad}`);
      }
      db.exec(`PRAGMA user_version = ${m.surum}`);
    });
    uygulanan.push(m.ad);
  }
  return { onceki, simdiki: semaSurumu(db), uygulanan };
}

function thenableMi(deger: unknown): boolean {
  return (
    (typeof deger === 'object' || typeof deger === 'function') &&
    deger !== null &&
    typeof (deger as { then?: unknown }).then === 'function'
  );
}
