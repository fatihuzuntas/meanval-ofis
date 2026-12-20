// Notlar testleri için kurulum: dosya tabanlı kasa erişimi (AES-GCM, AAD = tablo + sütun + id). Ağ ve sağlayıcı yok.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { dbAc, type Db } from '../../../src/db.js';
import { migrationUygula } from '../../../src/migrations/index.js';
import { notlarKasaGocu } from '../../../src/kisisel/notlar/goc.js';
import type { GorevOlusturGirdisi } from '../../../src/kisisel/notlar/ata.js';
import type { NotKasaErisimi } from '../../../src/kisisel/notlar/tipler.js';

export function kasaKur(yol: string): NotKasaErisimi & { db: Db } {
  const db = dbAc(yol);
  migrationUygula(db, [notlarKasaGocu(1)]);
  const anahtar = randomBytes(32);
  const aad = (tablo: string, id: string) => Buffer.from(JSON.stringify([tablo, 'veri_enc', id]));
  return {
    db,
    sifrele(tablo, id, veri) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', anahtar, iv);
      c.setAAD(aad(tablo, id));
      const govde = Buffer.concat([c.update(JSON.stringify(veri), 'utf8'), c.final()]);
      return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), govde]);
    },
    coz<T>(tablo: 'personal_item', id: string, blob: Uint8Array, sema: z.ZodType<T>): T {
      const b = Buffer.from(blob);
      const d = createDecipheriv('aes-256-gcm', anahtar, b.subarray(1, 13));
      d.setAAD(aad(tablo, id));
      d.setAuthTag(b.subarray(13, 29));
      return sema.parse(JSON.parse(Buffer.concat([d.update(b.subarray(29)), d.final()]).toString('utf8')));
    },
  };
}

/** Sahte görev oluşturucu: gelen her girdiyi kaydeder (gerçek çıkış noktası kanaryası). */
export function sahteGorevOlusturucu(secenek: { hata?: boolean; gecikmeMs?: number } = {}) {
  const girdiler: GorevOlusturGirdisi[] = [];
  const olustur = async (g: GorevOlusturGirdisi) => {
    girdiler.push(g);
    if (secenek.gecikmeMs !== undefined) await new Promise(c => setTimeout(c, secenek.gecikmeMs));
    if (secenek.hata === true) throw new Error('sahte hata');
    return { gorevId: `gorev-${girdiler.length}` };
  };
  return { girdiler, olustur };
}
