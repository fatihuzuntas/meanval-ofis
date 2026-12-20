// Notlar kasa deposu: `personal_item` CRUD ve atama talebi (atomik). Ham satır dışarı çıkmaz; servis görünüm üretir.
import { randomUUID } from 'node:crypto';
import type { NotSinifi, NotTuru } from '@ofis/contracts';
import { NotHatasi, NotVeriSemasi, type NotKaydi, type NotKasaErisimi, type NotVeri } from './tipler.js';

type Satir = {
  id: string; kind: NotTuru; sinif: NotSinifi; due_date: string | null; status: 'acik' | 'tamam';
  revision: number; task_id: string | null; created_at: number; veri_enc: Uint8Array;
};

export const ATA_ONEKI = 'ata:';

export interface YeniOge {
  tur: NotTuru;
  sinif: NotSinifi;
  vade: string | null;
  veri: NotVeri;
}

export function notDeposuKur(al: () => NotKasaErisimi, simdi: () => number) {
  const coz = (k: NotKasaErisimi, s: Satir): NotKaydi => ({
    id: s.id, tur: s.kind, sinif: s.sinif, durum: s.status, revizyon: s.revision, vade: s.due_date,
    gorevId: s.task_id, olusturma: s.created_at, ...k.coz('personal_item', s.id, s.veri_enc, NotVeriSemasi),
  });
  const satir = (k: NotKasaErisimi, id: string) => k.db.get<Satir>('SELECT * FROM personal_item WHERE id = ?', id);

  return {
    liste(durum: 'acik' | 'tamam' | 'hepsi'): NotKaydi[] {
      const k = al();
      const sql = durum === 'hepsi'
        ? 'SELECT * FROM personal_item ORDER BY created_at, id'
        : 'SELECT * FROM personal_item WHERE status = ? ORDER BY created_at, id';
      return (durum === 'hepsi' ? k.db.all<Satir>(sql) : k.db.all<Satir>(sql, durum)).map(s => coz(k, s));
    },
    al(id: string): NotKaydi | undefined {
      const k = al();
      const s = satir(k, id);
      return s === undefined ? undefined : coz(k, s);
    },
    ekle(o: YeniOge): { id: string; revizyon: number } {
      const k = al();
      const id = randomUUID();
      k.db.run(`INSERT INTO personal_item(id, kind, sinif, due_date, status, revision, task_id, created_at, veri_enc)
        VALUES(?, ?, ?, ?, 'acik', 1, NULL, ?, ?)`, id, o.tur, o.sinif, o.vade, simdi(), k.sifrele('personal_item', id, o.veri));
      return { id, revizyon: 1 };
    },
    /** Revizyon denetimli güncelleme. Sınıf düşürme kararı çağıranda (servis) verilir. */
    guncelle(id: string, revizyon: number, o: YeniOge): number {
      const k = al();
      const yeni = revizyon + 1;
      const sonuc = k.db.run(`UPDATE personal_item SET kind = ?, sinif = ?, due_date = ?, revision = ?, veri_enc = ?
        WHERE id = ? AND revision = ?`, o.tur, o.sinif, o.vade, yeni, k.sifrele('personal_item', id, o.veri), id, revizyon);
      if (sonuc.changes !== 1) throw new NotHatasi(satir(k, id) === undefined ? 'bulunamadi' : 'revizyon_degisti');
      return yeni;
    },
    tamamla(id: string, revizyon: number, tamam: boolean): number {
      const k = al();
      const yeni = revizyon + 1;
      const sonuc = k.db.run("UPDATE personal_item SET status = ?, revision = ? WHERE id = ? AND revision = ?",
        tamam ? 'tamam' : 'acik', yeni, id, revizyon);
      if (sonuc.changes !== 1) throw new NotHatasi(satir(k, id) === undefined ? 'bulunamadi' : 'revizyon_degisti');
      return yeni;
    },
    /** Yalnız vade + revizyon (atomik); şifreli veri (saat dahil) dokunulmaz. */
    ertele(id: string, revizyon: number, vade: string): number {
      const k = al();
      const yeni = revizyon + 1;
      const sonuc = k.db.run('UPDATE personal_item SET due_date = ?, revision = ? WHERE id = ? AND revision = ?', vade, yeni, id, revizyon);
      if (sonuc.changes !== 1) throw new NotHatasi(satir(k, id) === undefined ? 'bulunamadi' : 'revizyon_degisti');
      return yeni;
    },
    /** Revizyon verilirse yalnız o sürüm silinir; kayıt başka sürümdeyse `revizyon_degisti`. */
    sil(id: string, revizyon?: number): boolean {
      const k = al();
      if (revizyon === undefined) return k.db.run('DELETE FROM personal_item WHERE id = ?', id).changes === 1;
      if (k.db.run('DELETE FROM personal_item WHERE id = ? AND revision = ?', id, revizyon).changes === 1) return true;
      if (satir(k, id) !== undefined) throw new NotHatasi('revizyon_degisti');
      return false;
    },
    /** Atama talebi: yalnız görevi olmayan `ozel` öğede ve revizyon değişmemişse tek yazar kazanır. */
    ataTalep(id: string, revizyon: number, talep: string): boolean {
      return al().db.run(`UPDATE personal_item SET task_id = ? WHERE id = ? AND revision = ? AND task_id IS NULL
        AND sinif = 'ozel'`, talep, id, revizyon).changes === 1;
    },
    ataBitir(id: string, talep: string, gorevId: string | null): void {
      const sonuc = al().db.run('UPDATE personal_item SET task_id = ? WHERE id = ? AND task_id = ?', gorevId, id, talep);
      if (sonuc.changes !== 1) throw new NotHatasi('ata_basarisiz');
    },
    ataBekleyenler(): { id: string; talep: string }[] {
      return al().db.all('SELECT id, task_id AS talep FROM personal_item WHERE task_id LIKE ?', `${ATA_ONEKI}%`);
    },
  };
}
