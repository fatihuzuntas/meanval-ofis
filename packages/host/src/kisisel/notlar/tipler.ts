// Notlar modülünün iç tipleri. Şifreleme kasa erişiminden (AAD = tablo + 'veri_enc' + satır kimliği).
import type { NotSinifi, NotTuru, TakvimListeSonucu } from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../../db.js';

export interface NotKasaErisimi {
  db: Db;
  sifrele(tablo: 'personal_item', id: string, veri: unknown): Uint8Array;
  coz<T>(tablo: 'personal_item', id: string, blob: Uint8Array, sema: z.ZodType<T>): T;
}

export const NotVeriSemasi = z.strictObject({
  baslik: z.string(),
  govde: z.string(),
  vadeSaati: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
});
export type NotVeri = z.infer<typeof NotVeriSemasi>;

export interface NotKaydi extends NotVeri {
  id: string;
  tur: NotTuru;
  sinif: NotSinifi;
  durum: 'acik' | 'tamam';
  revizyon: number;
  vade: string | null;
  /** Dolu = gerçek görev kimliği; `ata:` önekli değer yarım kalmış talep. */
  gorevId: string | null;
  olusturma: number;
}

/** Takvim modülünün görev önbelleğinden (Google Tasks, Anımsatıcılar) gelen salt-okuma satır. */
export type HariciGorev = TakvimListeSonucu['gorevler'][number] & { telegramBaslik?: boolean };

export type NotHataKodu =
  | 'bulunamadi' | 'revizyon_degisti' | 'sinif_dusurme_onayi' | 'saglik_atanamaz' | 'harici_atanamaz'
  | 'onizleme_degisti' | 'ata_suruyor' | 'gorev_baglantisi_yok' | 'ata_basarisiz';

const MESAJLAR: Readonly<Record<NotHataKodu, string>> = {
  bulunamadi: 'Öğe bulunamadı',
  revizyon_degisti: 'Öğe başka bir yerde değişmiş; listeyi yenile',
  sinif_dusurme_onayi: 'Sağlık işaretini kaldırmak açık onay ister',
  saglik_atanamaz: 'Sağlık işaretli öğe çalışana atanamaz',
  harici_atanamaz: 'Harici kaynaktaki görev atanamaz',
  onizleme_degisti: 'Önizleme değişti; yeniden onizle',
  ata_suruyor: 'Atama sürüyor',
  gorev_baglantisi_yok: 'Görev oluşturma bağlı değil',
  ata_basarisiz: 'Görev oluşturulamadı',
};

export class NotHatasi extends Error {
  constructor(readonly kod: NotHataKodu) {
    super(MESAJLAR[kod]);
    this.name = 'NotHatasi';
  }
}
