import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dbAc, type Db } from '../../../src/db.js';
import { BellekAnahtarSaglayici } from '../../../src/kisisel/anahtar.js';
import { ilanDeposuKur } from '../../../src/kisisel/ilan/depo.js';
import { kasaAc } from '../../../src/kisisel/kasa.js';
import { yollariBelirle } from '../../../src/yollar.js';

// Üretim kasası, geçici dizin ve bellek anahtarı kullanır.
export function ilanKasaTestiKur(simdi: () => number) {
  const dizin = mkdtempSync(join(tmpdir(), 'ofis-ilan-'));
  const yollar = { veri: dizin };
  const yol = yollariBelirle(yollar).kisiselDb;
  const anahtar = new BellekAnahtarSaglayici();
  let kasa = kasaAc({ yollar, anahtarSaglayici: anahtar });
  const depo = ilanDeposuKur(() => kasa.ilan(), simdi);

  return {
    dizin, yol, depo,
    get kasa() { return kasa; },
    yenidenAc(anahtarSaglayici = anahtar) {
      kasa.kapat();
      kasa = kasaAc({ yollar, anahtarSaglayici });
    },
    dbIle<T>(islem: (db: Db) => T): T {
      const db = dbAc(yol);
      try { return islem(db); }
      finally { db.kapat(); }
    },
    temizle() {
      try { kasa.kapat(); }
      finally { rmSync(dizin, { recursive: true, force: true }); }
    },
  };
}
