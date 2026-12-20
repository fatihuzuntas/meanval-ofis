// Onay kutusu deposu (göç 018 `musteri_oneri`). Yazım `dedupe_key` ile tekildir: reddedilen kart geri
// gelmez; yalnız `gecersiz` kart koşulu yeniden oluşunca açılır. Kart görünümü `veri_json` şemasıyla çözülür.
import {
  ONERI_LISTE_AZAMI, OneriVerisiSemasi, type OneriDurumu, type OneriKarti, type OneriListeParams, type OneriTuru,
  type OneriVerisi,
} from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';

export interface KartTaslagi {
  dedupeKey: string;
  musteriId: string | null;
  hizmetId: string | null;
  varlik: string | null;
  veri: OneriVerisi;
  kanitOzeti: string;
}

export interface OneriSatiri {
  id: number;
  dedupe_key: string;
  tur: OneriTuru;
  alt_tur: string | null;
  musteri_id: string | null;
  hizmet_id: string | null;
  varlik: string | null;
  veri_json: string;
  kanit_ozeti: string;
  durum: OneriDurumu;
  approval_id: string | null;
  mutation_key: string | null;
  onizleme_hash: string | null;
  bekleyen_makbuz: number;
  sonuc_json: string | null;
  olusturma_at: number;
  guncelleme_at: number;
  karar_at: number | null;
}

export const ACIK_DURUMLAR: readonly OneriDurumu[] = ['acik', 'onay_bekliyor', 'uygulaniyor'];
const KAPALI_DURUMLAR: readonly OneriDurumu[] = ['uygulandi', 'reddedildi', 'gecersiz', 'hata'];
const yerTutucu = (n: number): string => Array.from({ length: n }, () => '?').join(', ');
const BAKIM_TURLERI = "'yillik_ucret_ihlali', 'yenileme_taslagi', 'tahsilat', 'fiyat'";
/** `BakimDepo.enAcilOneriId` ile aynı tür sırası; bakım dışı kartlar sonda. */
export const BAKIM_ACILIYET = `CASE tur WHEN 'yillik_ucret_ihlali' THEN 0 WHEN 'yenileme_taslagi' THEN 1
  WHEN 'tahsilat' THEN 2 WHEN 'fiyat' THEN 3 ELSE 4 END`;

/** `sonuc_json.hata.kod`; yoksa ya da bozuksa null. */
function hataKodu(ham: string | null): string | null {
  try {
    const sonuc: unknown = ham === null ? null : JSON.parse(ham);
    const kod = typeof sonuc === 'object' && sonuc !== null ? (sonuc as { hata?: { kod?: unknown } }).hata?.kod : undefined;
    return typeof kod === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(kod) ? kod : null;
  } catch {
    return null;
  }
}

/** Toplu muafiyet kartının sonuç özeti (`topluGonder` bitişte yazar); yoksa undefined. */
const TopluSonucu = z.object({ ozet: z.object({ tamam: z.int().nonnegative(), ret: z.int().nonnegative() }) });
function topluOzet(ham: string | null): { tamam: number; ret: number } | undefined {
  try {
    return TopluSonucu.safeParse(ham === null ? null : JSON.parse(ham)).data?.ozet;
  } catch {
    return undefined;
  }
}

function altTur(v: OneriVerisi): string | null {
  if (v.tur === 'kesif_farki') return v.altTur;
  if ('sinyal' in v) return v.sinyal;
  return v.tur === 'yillik_ucret_ihlali' ? v.kod : null;
}

export const BOS_ONERI_SAYILARI: Record<OneriTuru, number> = {
  kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, yillik_ucret_ihlali: 0, yenileme_taslagi: 0, fiyat: 0, tahsilat: 0,
  fatura_taslagi: 0, fatura_kesim: 0, fatura_toplu_muaf: 0, ek_is_fiyati: 0, katalog_guncelleme: 0, teklif_taksidi: 0,
  site_fiyati: 0, kayit_duzeltme: 0, odeme_silme: 0, teklif_duzeltme: 0, proje_taksidi: 0, odeme_odendi: 0,
};

export class OneriDepo {
  constructor(readonly db: Db) {}

  /** Yeni kart ya da `gecersiz` kartın yeniden açılışı; değiştiyse true. */
  ekle(t: KartTaslagi, simdi: number): boolean {
    return this.db.run(
      `INSERT INTO musteri_oneri(dedupe_key, tur, alt_tur, musteri_id, hizmet_id, varlik, veri_json, kanit_ozeti, durum,
        olusturma_at, guncelleme_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'acik', ?, ?)
        ON CONFLICT(dedupe_key) DO UPDATE SET durum = 'acik', veri_json = excluded.veri_json,
          musteri_id = excluded.musteri_id, hizmet_id = excluded.hizmet_id, varlik = excluded.varlik,
          kanit_ozeti = excluded.kanit_ozeti, guncelleme_at = excluded.guncelleme_at, karar_at = NULL, sonuc_json = NULL
        WHERE musteri_oneri.durum = 'gecersiz'`,
      t.dedupeKey, t.veri.tur, altTur(t.veri), t.musteriId, t.hizmetId, t.varlik, JSON.stringify(t.veri), t.kanitOzeti,
      simdi, simdi,
    ).changes > 0;
  }

  al(id: number): OneriSatiri | null {
    return this.db.get<OneriSatiri>('SELECT * FROM musteri_oneri WHERE id = ?', id) ?? null;
  }

  liste(p: OneriListeParams): OneriSatiri[] {
    const durumlar = p.kapsam === 'kapali' ? KAPALI_DURUMLAR : ACIK_DURUMLAR;
    const turKosulu = p.tur === undefined ? '' : ' AND tur = ?';
    // Açık listede bakım kartları `bakim.durum` aciliyet sırasıyla önce gelir; en acil kart sınırda kesilmez.
    const aciliyet = p.kapsam === 'kapali' ? '' : `${BAKIM_ACILIYET}, CASE WHEN tur IN (${BAKIM_TURLERI}) THEN
      COALESCE(json_extract(veri_json, '$.donemBaslangic'), '') END, CASE WHEN tur IN (${BAKIM_TURLERI}) THEN id END, `;
    return this.db.all<OneriSatiri>(
      `SELECT * FROM musteri_oneri WHERE durum IN (${yerTutucu(durumlar.length)})${turKosulu}
        ORDER BY ${aciliyet}olusturma_at DESC, id DESC LIMIT ${ONERI_LISTE_AZAMI + 1}`,
      ...durumlar, ...(p.tur === undefined ? [] : [p.tur]),
    );
  }

  acikSayilari(): Record<OneriTuru, number> {
    const sonuc: Record<OneriTuru, number> = { ...BOS_ONERI_SAYILARI };
    const satirlar = this.db.all<{ tur: string; n: number }>(
      `SELECT tur, COUNT(*) AS n FROM musteri_oneri WHERE durum IN (${yerTutucu(ACIK_DURUMLAR.length)}) GROUP BY tur`,
      ...ACIK_DURUMLAR,
    );
    for (const s of satirlar) if (s.tur in sonuc) sonuc[s.tur as OneriTuru] = s.n;
    return sonuc;
  }

  /** Karar bekleyen (`acik`, `onay_bekliyor`) kartlar; `onek` dedupe anahtarının başı. */
  bekleyenler(tur: OneriTuru, onek?: string): OneriSatiri[] {
    return onek === undefined
      ? this.db.all<OneriSatiri>("SELECT * FROM musteri_oneri WHERE tur = ? AND durum IN ('acik', 'onay_bekliyor')", tur)
      : this.db.all<OneriSatiri>(
        "SELECT * FROM musteri_oneri WHERE tur = ? AND durum IN ('acik', 'onay_bekliyor') AND substr(dedupe_key, 1, ?) = ?",
        tur, onek.length, onek,
      );
  }

  /** Verilen önekle başlayan bütün anahtarlar (kapalılar dahil). */
  anahtarlar(onek: string): Set<string> {
    return new Set(this.db.all<{ k: string }>(
      'SELECT dedupe_key AS k FROM musteri_oneri WHERE substr(dedupe_key, 1, ?) = ?', onek.length, onek,
    ).map((s) => s.k));
  }

  /** Koşul kalktı: kart `gecersiz`, bekleyen onayı düşer. */
  gecersizYap(s: OneriSatiri, simdi: number): void {
    this.db.tx(() => {
      if (s.approval_id !== null) {
        this.db.run("UPDATE approval SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'bekliyor'", simdi, s.approval_id);
      }
      this.db.run(
        `UPDATE musteri_oneri SET durum = 'gecersiz', approval_id = NULL, mutation_key = NULL, onizleme_hash = NULL,
          guncelleme_at = ?, karar_at = ? WHERE id = ? AND durum IN ('acik', 'onay_bekliyor')`, simdi, simdi, s.id,
      );
    });
  }

  kart(s: OneriSatiri): OneriKarti | null {
    let veri: OneriVerisi;
    try {
      const v = OneriVerisiSemasi.safeParse(JSON.parse(s.veri_json));
      if (!v.success) return null;
      veri = v.data;
    } catch {
      return null;
    }
    const hata = hataKodu(s.sonuc_json);
    const ozet = s.tur === 'fatura_toplu_muaf' && s.durum === 'uygulandi' ? topluOzet(s.sonuc_json) : undefined;
    return {
      id: s.id, tur: s.tur, durum: s.durum, musteriId: s.musteri_id, hizmetId: s.hizmet_id, varlik: s.varlik, veri,
      kanitOzeti: s.kanit_ozeti.slice(0, 500), bekleyenMakbuz: s.bekleyen_makbuz === 1, hata,
      olusturmaAt: s.olusturma_at, guncellemeAt: s.guncelleme_at, kararAt: s.karar_at, ...(ozet === undefined ? {} : { topluOzet: ozet }),
    };
  }
}
