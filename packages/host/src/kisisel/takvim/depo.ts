// Takvim kasa deposu: kaynak, olay ve görev önbelleği (salt-okuma kopya). Şifreleme kasa erişiminden.
import { randomUUID } from 'node:crypto';
import type {
  TakvimIcerik, TakvimKaynakAyarlaParams, TakvimKaynakDurumu, TakvimKaynakTuru, TakvimTelegramGorunumu,
} from '@ofis/contracts';
import { z } from 'zod';
import {
  GorevVeriSemasi, KaynakVeriSemasi, OlayVeriSemasi,
  type GorevGirdisi, type GorevKaydi, type KaynakKaydi, type KaynakVeri, type OlayGirdisi, type OlayKaydi,
  type TakvimKasaErisimi,
} from './tipler.js';

type KaynakSatiri = {
  id: string; kind: TakvimKaynakTuru; icerik: TakvimIcerik; sinif: KaynakKaydi['sinif'];
  telegram_view: TakvimTelegramGorunumu; mantiksal_id: string | null; durum: TakvimKaynakDurumu;
  last_ok_at: number | null; baglanti_id: string | null; veri_enc: Uint8Array;
};
type OlaySatiri = {
  source_id: string; ext_id: string; original_start: number; start_at: number; end_at: number;
  all_day: number; cancelled: number; veri_enc: Uint8Array;
};
type GorevSatiri = { source_id: string; ext_id: string; due_date: string | null; due_at: number | null; veri_enc: Uint8Array };

function baglantiHesabiYaz(k: TakvimKasaErisimi, id: string, hesap: string): void {
  k.db.run(`INSERT INTO google_baglanti_hesap(baglanti_id, veri_enc)
    VALUES (?, ?) ON CONFLICT(baglanti_id) DO NOTHING`, id, k.sifrele('google_baglanti_hesap', id, hesap));
}

function gorevYaz(k: TakvimKasaErisimi, kaynakId: string, g: GorevGirdisi): void {
  const veri = {
    baslik: g.baslik,
    ...(g.not === undefined || g.not === '' ? {} : { not: g.not }),
    ...(g.tamamlandiAt === undefined ? {} : { tamamlandiAt: g.tamamlandiAt }),
  };
  k.db.run(`
    INSERT INTO calendar_task(source_id, ext_id, due_date, due_at, veri_enc) VALUES(?, ?, ?, ?, ?)
    ON CONFLICT(source_id, ext_id) DO UPDATE SET due_date = excluded.due_date, due_at = excluded.due_at, veri_enc = excluded.veri_enc
  `, kaynakId, g.extId, g.vadeGun, g.vadeAni, k.sifrele('calendar_task', gorevAnahtari(kaynakId, g.extId), veri));
}

export class TakvimHatasi extends Error {
  constructor(readonly kod: 'kaynak_yok' | 'saglik_baslik' | 'salt_okunur') {
    super({
      kaynak_yok: 'Takvim kaynağı bulunamadı',
      saglik_baslik: 'Sağlık takviminde başlık görünümü seçilemez',
      salt_okunur: 'Bu kaynağa görev yazılamaz',
    }[kod]);
    this.name = 'TakvimHatasi';
  }
}

const olayAnahtari = (s: Pick<OlaySatiri, 'source_id' | 'ext_id' | 'original_start'>) =>
  JSON.stringify([s.source_id, s.ext_id, s.original_start]);
const gorevAnahtari = (kaynakId: string, extId: string) => JSON.stringify([kaynakId, extId]);

export interface YeniKaynak {
  tur: TakvimKaynakTuru;
  icerik: TakvimIcerik;
  baglantiId: string | null;
  veri: KaynakVeri;
  varsayilanGorunum: TakvimTelegramGorunumu;
}

export function takvimDeposuKur(al: () => TakvimKasaErisimi) {
  function kaynakCoz(k: TakvimKasaErisimi, s: KaynakSatiri): KaynakKaydi {
    return {
      id: s.id, tur: s.kind, icerik: s.icerik, sinif: s.sinif, telegramGorunumu: s.telegram_view,
      mantiksalId: s.mantiksal_id, durum: s.durum, sonBasari: s.last_ok_at, baglantiId: s.baglanti_id,
      veri: k.coz('calendar_source', s.id, s.veri_enc, KaynakVeriSemasi),
    };
  }

  function olayYaz(k: TakvimKasaErisimi, kaynakId: string, o: OlayGirdisi): void {
    const satir = { source_id: kaynakId, ext_id: o.extId, original_start: o.ozgunBaslangic };
    const veri = {
      baslik: o.baslik,
      ...(o.icalUid === undefined ? {} : { icalUid: o.icalUid }),
      ...(o.baslangicGun === undefined ? {} : { baslangicGun: o.baslangicGun }),
      ...(o.bitisGun === undefined ? {} : { bitisGun: o.bitisGun }),
    };
    k.db.run(`
      INSERT INTO calendar_event(source_id, ext_id, original_start, start_at, end_at, all_day, cancelled, veri_enc)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, ext_id, original_start) DO UPDATE SET start_at = excluded.start_at,
        end_at = excluded.end_at, all_day = excluded.all_day, cancelled = excluded.cancelled, veri_enc = excluded.veri_enc
    `, kaynakId, o.extId, o.ozgunBaslangic, o.baslangic, o.bitis, Number(o.tumGun), Number(o.iptal),
    k.sifrele('calendar_event', olayAnahtari(satir), veri));
  }

  function kaynakVerisiYaz(k: TakvimKasaErisimi, id: string, veri: KaynakVeri): void {
    k.db.run('UPDATE calendar_source SET veri_enc = ? WHERE id = ?', k.sifrele('calendar_source', id, veri), id);
  }

  function kaynaklar(): KaynakKaydi[] {
    const k = al();
    return k.db.all<KaynakSatiri>('SELECT * FROM calendar_source ORDER BY rowid').map(s => kaynakCoz(k, s));
  }

  return {
    kaynaklar,

    /** Aynı tür/içerik/bağlantı + harici kimlik varsa onu döndürür; yoksa ekler. Ad değişmişse günceller. */
    kaynakBulVeyaEkle(y: YeniKaynak): KaynakKaydi {
      const k = al();
      return k.db.tx(() => {
        const varOlan = kaynaklar().find(s => s.tur === y.tur && s.icerik === y.icerik &&
          s.baglantiId === y.baglantiId && s.veri.harici === y.veri.harici);
        if (varOlan !== undefined) {
          if (varOlan.veri.ad !== y.veri.ad || varOlan.veri.hesap !== y.veri.hesap) {
            const veri = { ...varOlan.veri, ad: y.veri.ad, hesap: y.veri.hesap };
            kaynakVerisiYaz(k, varOlan.id, veri);
            return { ...varOlan, veri };
          }
          return varOlan;
        }
        const id = randomUUID();
        k.db.run(`
          INSERT INTO calendar_source(id, kind, icerik, sinif, telegram_view, mantiksal_id, durum, last_ok_at, baglanti_id, veri_enc)
          VALUES(?, ?, ?, 'ozel', ?, NULL, 'bekliyor', NULL, ?, ?)
        `, id, y.tur, y.icerik, y.varsayilanGorunum, y.baglantiId, k.sifrele('calendar_source', id, y.veri));
        return {
          id, tur: y.tur, icerik: y.icerik, sinif: 'ozel', telegramGorunumu: y.varsayilanGorunum, mantiksalId: null,
          durum: 'bekliyor', sonBasari: null, baglantiId: y.baglantiId, veri: y.veri,
        };
      });
    },

    durumYaz(id: string, durum: TakvimKaynakDurumu, simdi?: number): void {
      const k = al();
      if (durum === 'tamam' && simdi !== undefined) k.db.run('UPDATE calendar_source SET durum = ?, last_ok_at = ? WHERE id = ?', durum, simdi, id);
      else k.db.run('UPDATE calendar_source SET durum = ? WHERE id = ?', durum, id);
    },

    ayarla(p: TakvimKaynakAyarlaParams): void {
      if (p.sinif === 'saglik' && p.telegramGorunumu === 'baslik') throw new TakvimHatasi('saglik_baslik');
      const sonuc = al().db.run('UPDATE calendar_source SET sinif = ?, telegram_view = ?, mantiksal_id = ? WHERE id = ?',
        p.sinif, p.telegramGorunumu, p.mantiksalId, p.id);
      if (sonuc.changes !== 1) throw new TakvimHatasi('kaynak_yok');
    },

    /** Kaynağın tüm olaylarını verilen kümeyle değiştirir (tam senkron / EventKit anlığı). */
    olaylariDegistir(kaynakId: string, olaylar: readonly OlayGirdisi[], veri?: KaynakVeri): void {
      const k = al();
      k.db.tx(() => {
        k.db.run('DELETE FROM calendar_event WHERE source_id = ?', kaynakId);
        for (const o of olaylar) olayYaz(k, kaynakId, o);
        if (veri !== undefined) kaynakVerisiYaz(k, kaynakId, veri);
      });
    },

    /** Artımlı senkron: değişenler yazılır, silinen/iptal/pencere dışı kimlikler kaldırılır. */
    olaylariIsle(kaynakId: string, yazilacak: readonly OlayGirdisi[], silinecek: readonly string[], veri: KaynakVeri): void {
      const k = al();
      k.db.tx(() => {
        for (const ext of silinecek) k.db.run('DELETE FROM calendar_event WHERE source_id = ? AND ext_id = ?', kaynakId, ext);
        for (const o of yazilacak) {
          k.db.run('DELETE FROM calendar_event WHERE source_id = ? AND ext_id = ? AND original_start <> ?', kaynakId, o.extId, o.ozgunBaslangic);
          olayYaz(k, kaynakId, o);
        }
        kaynakVerisiYaz(k, kaynakId, veri);
      });
    },

    olaySayisi(kaynakId: string): number {
      return al().db.get<{ n: number }>('SELECT COUNT(*) AS n FROM calendar_event WHERE source_id = ?', kaynakId)?.n ?? 0;
    },

    /** [bas, son) aralığına değen, iptal edilmemiş olaylar. */
    olaylar(bas: number, son: number): OlayKaydi[] {
      const k = al();
      return k.db.all<OlaySatiri>(`
        SELECT * FROM calendar_event WHERE cancelled = 0 AND start_at < ? AND end_at > ? ORDER BY start_at, rowid
      `, son, bas).map((s) => {
        const v = k.coz('calendar_event', olayAnahtari(s), s.veri_enc, OlayVeriSemasi);
        return {
          kaynakId: s.source_id, extId: s.ext_id, ozgunBaslangic: s.original_start, baslangic: s.start_at, bitis: s.end_at,
          tumGun: s.all_day === 1, iptal: false, baslik: v.baslik,
          ...(v.icalUid === undefined ? {} : { icalUid: v.icalUid }),
          ...(v.baslangicGun === undefined ? {} : { baslangicGun: v.baslangicGun }),
          ...(v.bitisGun === undefined ? {} : { bitisGun: v.bitisGun }),
        };
      });
    },

    gorevleriDegistir(kaynakId: string, gorevler: readonly GorevGirdisi[]): void {
      const k = al();
      k.db.tx(() => {
        k.db.run('DELETE FROM calendar_task WHERE source_id = ?', kaynakId);
        for (const g of gorevler) gorevYaz(k, kaynakId, g);
      });
    },

    /** Tek görevi ekler ya da günceller (Google yazımından sonra önbellek anında güncellenir). */
    gorevKaydet(kaynakId: string, g: GorevGirdisi): void {
      gorevYaz(al(), kaynakId, g);
    },

    gorevKaydiSil(kaynakId: string, extId: string): boolean {
      return al().db.run('DELETE FROM calendar_task WHERE source_id = ? AND ext_id = ?', kaynakId, extId).changes === 1;
    },

    gorevler(): GorevKaydi[] {
      const k = al();
      return k.db.all<GorevSatiri>('SELECT * FROM calendar_task ORDER BY due_date IS NULL, due_date, due_at, rowid').map(s => {
        const v = k.coz('calendar_task', gorevAnahtari(s.source_id, s.ext_id), s.veri_enc, GorevVeriSemasi);
        return {
          kaynakId: s.source_id, extId: s.ext_id, vadeGun: s.due_date, vadeAni: s.due_at, baslik: v.baslik,
          ...(v.not === undefined ? {} : { not: v.not }),
          ...(v.tamamlandiAt === undefined ? {} : { tamamlandiAt: v.tamamlandiAt }),
        };
      });
    },

    baglantiEkle(id: string, simdi: number, hesap?: string): void {
      const k = al();
      k.db.tx(() => {
        k.db.run("INSERT INTO google_baglanti(id, durum, created_at) VALUES(?, 'bagli', ?)", id, simdi);
        if (hesap !== undefined) baglantiHesabiYaz(k, id, hesap);
      });
    },

    baglantiHesabi(id: string): string | undefined {
      const k = al();
      const satir = k.db.get<{ veri_enc: Uint8Array }>('SELECT veri_enc FROM google_baglanti_hesap WHERE baglanti_id = ?', id);
      return satir === undefined ? undefined : k.coz('google_baglanti_hesap', id, satir.veri_enc, z.string().min(1));
    },

    baglantiHesabiYaz(id: string, hesap: string): void {
      baglantiHesabiYaz(al(), id, hesap);
    },

    /** `yazma`: görev yazma kapsamı; kayıt yoksa (eski bağlantı, bilinmiyor) true, ilk 403'te false yazılır. */
    baglantilar(): Array<{ id: string; durum: 'bagli' | 'yeniden_baglan'; yazma: boolean }> {
      return al().db.all<{ id: string; durum: 'bagli' | 'yeniden_baglan'; yazma: number | null }>(`
        SELECT b.id, b.durum, y.yazma FROM google_baglanti b LEFT JOIN google_baglanti_yetki y ON y.baglanti_id = b.id
        ORDER BY b.created_at, b.id`).map(b => ({ id: b.id, durum: b.durum, yazma: b.yazma !== 0 }));
    },

    baglantiYazmaYaz(id: string, yazma: boolean): void {
      al().db.run(`INSERT INTO google_baglanti_yetki(baglanti_id, yazma) SELECT id, ? FROM google_baglanti WHERE id = ?
        ON CONFLICT(baglanti_id) DO UPDATE SET yazma = excluded.yazma`, Number(yazma), id);
    },

    baglantiDurum(id: string, durum: 'bagli' | 'yeniden_baglan'): boolean {
      return al().db.run('UPDATE google_baglanti SET durum = ? WHERE id = ?', durum, id).changes === 1;
    },

    /** Bağlantıyı ve ona ait tüm kaynak, olay ve görev önbelleğini siler. */
    baglantiSil(id: string): boolean {
      const k = al();
      return k.db.tx(() => {
        const altSorgu = 'SELECT id FROM calendar_source WHERE baglanti_id = ?';
        k.db.run(`DELETE FROM calendar_event WHERE source_id IN (${altSorgu})`, id);
        k.db.run(`DELETE FROM calendar_task WHERE source_id IN (${altSorgu})`, id);
        k.db.run('DELETE FROM calendar_source WHERE baglanti_id = ?', id);
        k.db.run('DELETE FROM google_baglanti_yetki WHERE baglanti_id = ?', id);
        return k.db.run('DELETE FROM google_baglanti WHERE id = ?', id).changes === 1;
      });
    },

    /** Artık sağlayıcıda olmayan kaynağı önbelleğiyle siler. */
    kaynakSil(id: string): void {
      const k = al();
      k.db.tx(() => {
        k.db.run('DELETE FROM calendar_event WHERE source_id = ?', id);
        k.db.run('DELETE FROM calendar_task WHERE source_id = ?', id);
        k.db.run('DELETE FROM calendar_source WHERE id = ?', id);
      });
    },
  };
}

export type TakvimDeposu = ReturnType<typeof takvimDeposuKur>;
