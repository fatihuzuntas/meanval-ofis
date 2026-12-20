import { createHash } from 'node:crypto';
import { ILAN_LISTE_SINIRLARI, type IlanIsaretleSonucu, type IlanKaynagiSozlesme, type IlanKayitDurumu, type IlanSayilari, type IlanSuren } from '@ofis/contracts';
import type { Db } from '../../db.js';
import {
  IlanTaramaVeriSemasi, IlanVeriSemasi, type GorulenIlan, type IlanDepoKaydi, type IlanKasaErisimi,
  type IlanTaramaBitisDurumu, type IlanTaramaKaydi, type IlanVeri, type IlanZamani,
} from './tipler.js';

type IlanSatiri = Omit<IlanDepoKaydi, keyof IlanVeri> & { veri_enc: Uint8Array };
type TaramaSatiri = Omit<IlanTaramaKaydi, 'sessionId' | 'hesapId' | 'konu' | 'sayilar'> & IlanSayilari & { veri_enc: Uint8Array };

export function ilanAnahtarHash(anahtar: string): string {
  return createHash('sha256').update(anahtar, 'utf8').digest('base64url');
}

const ILAN_SEC = `SELECT anahtar_hash AS anahtar, kaynak, puan, durum, tarama_id AS taramaId,
  ilk_gorulme AS ilkGorulme, son_gorulme AS sonGorulme, basvuru_at AS basvuruAt, veri_enc FROM ilan_kaydi`;
const LISTE_SIRASI = 'ORDER BY son_gorulme DESC, anahtar_hash LIMIT ?';
const SAYILAR_SEC = `SELECT COUNT(*) FILTER (WHERE durum = 'yeni') AS yeni,
  COUNT(*) FILTER (WHERE durum = 'uygun') AS uygun,
  COUNT(*) FILTER (WHERE durum = 'basvuruldu') AS basvuruldu FROM ilan_kaydi`;

function sayilariOku(db: Db, taramaId?: string): IlanSayilari {
  const sayilar = taramaId === undefined
    ? db.get<IlanSayilari>(SAYILAR_SEC)
    : db.get<IlanSayilari>(`${SAYILAR_SEC} WHERE tarama_id = ?`, taramaId);
  if (sayilar === undefined) throw new Error('İlan sayaçları okunamadı');
  return sayilar;
}

export type IlanDeposu = ReturnType<typeof ilanDeposuKur>;

export function ilanDeposuKur(al: () => IlanKasaErisimi, simdi: () => number = Date.now) {
  return {
    ekleVeyaGor(girdi: GorulenIlan, gorulme = simdi()): string {
      const { db, sifrele } = al();
      const anahtar = ilanAnahtarHash(girdi.anahtar);
      const veri = sifrele('ilan_kaydi', anahtar, IlanVeriSemasi.parse(girdi.veri));
      // Yeniden okunan liste satırı başvuru sonucunu veya elle düzeltmeyi geri almaz.
      db.run(`INSERT INTO ilan_kaydi(anahtar_hash, kaynak, puan, durum, ilk_gorulme, son_gorulme, basvuru_at, tarama_id, veri_enc)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(anahtar_hash) DO UPDATE SET
          kaynak = excluded.kaynak, puan = excluded.puan, son_gorulme = excluded.son_gorulme,
          tarama_id = excluded.tarama_id, veri_enc = excluded.veri_enc,
          durum = CASE
            WHEN ilan_kaydi.elle_isaretli = 1 OR ilan_kaydi.durum = 'basvuruldu' THEN ilan_kaydi.durum
            WHEN excluded.durum IN ('yeni', 'uygun') AND ilan_kaydi.durum NOT IN ('yeni', 'uygun') THEN ilan_kaydi.durum
            ELSE excluded.durum END,
          basvuru_at = CASE WHEN ilan_kaydi.elle_isaretli = 1 THEN ilan_kaydi.basvuru_at
            ELSE COALESCE(ilan_kaydi.basvuru_at, excluded.basvuru_at) END
        WHERE excluded.son_gorulme >= ilan_kaydi.son_gorulme`,
      anahtar, girdi.kaynak, girdi.puan, girdi.durum, gorulme, gorulme,
      girdi.durum === 'basvuruldu' ? gorulme : null, girdi.taramaId, veri);
      return anahtar;
    },

    liste(durum?: IlanKayitDurumu, sinir = ILAN_LISTE_SINIRLARI.satir + 1): IlanDepoKaydi[] {
      const { db, coz } = al();
      const satirlar = durum === undefined
        ? db.all<IlanSatiri>(`${ILAN_SEC} ${LISTE_SIRASI}`, sinir)
        : db.all<IlanSatiri>(`${ILAN_SEC} WHERE durum = ? ${LISTE_SIRASI}`, durum, sinir);
      return satirlar.map(({ veri_enc, ...satir }) => ({
        ...satir, ...coz('ilan_kaydi', satir.anahtar, veri_enc, IlanVeriSemasi),
      }));
    },

    varMi(anahtar: string): boolean {
      return al().db.get('SELECT 1 FROM ilan_kaydi WHERE anahtar_hash = ?', anahtar) !== undefined;
    },

    /** Eski kayıtlarda adres şifrelidir; yalnız aranan kaynak ve adresler eşlenir. */
    urlAnahtarlari(kaynak: IlanKaynagiSozlesme, arananlar: ReadonlySet<string>): Map<string, string | null> {
      const { db, coz } = al();
      const eslesmeler = new Map<string, string | null>();
      const satirlar = db.all<Pick<IlanSatiri, 'anahtar' | 'veri_enc'>>(
        'SELECT anahtar_hash AS anahtar, veri_enc FROM ilan_kaydi WHERE kaynak = ?', kaynak,
      );
      for (const { anahtar, veri_enc } of satirlar) {
        const { url } = coz('ilan_kaydi', anahtar, veri_enc, IlanVeriSemasi);
        if (arananlar.has(url)) eslesmeler.set(url, eslesmeler.has(url) ? null : anahtar);
      }
      return eslesmeler;
    },

    /** Tarama kimliği verildiğinde işaret içe alınan başvuru sonucudur. */
    isaretle(anahtar: string, durum: IlanKayitDurumu, taramaId?: string): IlanIsaretleSonucu | undefined {
      const { db } = al();
      const elle = Number(taramaId === undefined);
      return db.get<IlanIsaretleSonucu>(`UPDATE ilan_kaydi SET durum = ?, elle_isaretli = ?,
        basvuru_at = CASE WHEN ? = 'basvuruldu' THEN COALESCE(basvuru_at, ?) ELSE NULL END,
        tarama_id = COALESCE(?, tarama_id)
        WHERE anahtar_hash = ? AND (? = 1 OR (elle_isaretli = 0 AND durum <> 'basvuruldu'))
        RETURNING anahtar_hash AS anahtar, durum`, durum, elle, durum, simdi(), taramaId ?? null, anahtar, elle);
    },

    sayilar(): IlanSayilari {
      return sayilariOku(al().db);
    },

    taramaAc({ taramaId, termId, sessionId, hesapId, konu }: IlanSuren, baslangic = simdi()): boolean {
      const { db, sifrele } = al();
      const veri = sifrele('ilan_tarama', taramaId, IlanTaramaVeriSemasi.parse({ sessionId, hesapId, konu }));
      return db.run(`INSERT INTO ilan_tarama(id, term_id, durum, baslangic, veri_enc)
        VALUES (?, ?, 'suruyor', ?, ?) ON CONFLICT DO NOTHING`, taramaId, termId, baslangic, veri).changes === 1;
    },

    taramaKapat(taramaId: string, durum: IlanTaramaBitisDurumu, bitis = simdi()): boolean {
      return al().db.run(`UPDATE ilan_tarama SET durum = ?, bitis = ?,
        (yeni_sayisi, uygun_sayisi, basvuru_sayisi) = (${SAYILAR_SEC} WHERE tarama_id = ?)
        WHERE id = ? AND durum = 'suruyor'`, durum, bitis, taramaId, taramaId).changes === 1;
    },

    taramaYenidenAc(taramaId: string): boolean {
      return al().db.run(`UPDATE ilan_tarama SET durum = 'suruyor', bitis = NULL
        WHERE id = ? AND durum <> 'suruyor' AND NOT EXISTS (SELECT 1 FROM ilan_tarama WHERE durum = 'suruyor')`,
      taramaId).changes === 1;
    },

    sonTarama(): IlanTaramaKaydi | null {
      const { db, coz } = al();
      const satir = db.get<TaramaSatiri>(`SELECT id AS taramaId, term_id AS termId, durum, baslangic, bitis, veri_enc,
        yeni_sayisi AS yeni, uygun_sayisi AS uygun, basvuru_sayisi AS basvuruldu
        FROM ilan_tarama ORDER BY (durum = 'suruyor') DESC, baslangic DESC, rowid DESC LIMIT 1`);
      if (satir === undefined) return null;
      const { veri_enc, yeni, uygun, basvuruldu, ...tarama } = satir;
      const sayilar = tarama.durum === 'suruyor' ? sayilariOku(db, tarama.taramaId) : { yeni, uygun, basvuruldu };
      return { ...tarama, ...coz('ilan_tarama', tarama.taramaId, veri_enc, IlanTaramaVeriSemasi), sayilar };
    },

    zamanOku(): IlanZamani {
      const zaman = al().db.get<IlanZamani>('SELECT ertelendi_at AS ertelendi, atlanan_at AS atlanan FROM ilan_zaman WHERE id = 1');
      if (zaman === undefined) throw new Error('İlan vade kaydı bulunamadı');
      return zaman;
    },

    zamanYaz({ ertelendi, atlanan }: IlanZamani): void {
      al().db.run('UPDATE ilan_zaman SET ertelendi_at = ?, atlanan_at = ? WHERE id = 1', ertelendi, atlanan);
    },
  };
}
