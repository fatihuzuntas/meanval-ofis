import { ILAN_URL_AZAMI, IlanSurenSemasi, type IlanKaynagiSozlesme, type IlanKayitDurumu, type IlanSayilari, type IlanSuren } from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../../db.js';

type IlanKasaTablosu = 'ilan_kaydi' | 'ilan_tarama';

export interface IlanKasaErisimi {
  db: Db;
  sifrele(tablo: IlanKasaTablosu, id: string, veri: unknown): Uint8Array;
  coz<T>(tablo: IlanKasaTablosu, id: string, veri: Uint8Array, sema: z.ZodType<T>): T;
}

const Olcutler = z.array(z.string().max(200)).max(40);
export const IlanVeriSemasi = z.strictObject({
  baslik: z.string().max(300),
  sirket: z.string().max(200).nullable(),
  konum: z.string().max(200).nullable(),
  url: z.string().max(ILAN_URL_AZAMI),
  eslesen: Olcutler,
  eksik: Olcutler,
});
export type IlanVeri = z.infer<typeof IlanVeriSemasi>;

export interface GorulenIlan {
  /** `ilanAnahtari` çıktısı; kasa yalnız özetini saklar. */
  anahtar: string;
  kaynak: IlanKaynagiSozlesme;
  puan: number;
  durum: IlanKayitDurumu;
  taramaId: string;
  veri: IlanVeri;
}

export interface IlanDepoKaydi extends Omit<GorulenIlan, 'veri'>, IlanVeri {
  ilkGorulme: number;
  sonGorulme: number;
  basvuruAt: number | null;
}

export const IlanTaramaVeriSemasi = IlanSurenSemasi.pick({ sessionId: true, hesapId: true, konu: true });
export type IlanTaramaBitisDurumu = 'bitti' | 'kesildi';

export interface IlanTaramaKaydi extends IlanSuren {
  durum: 'suruyor' | IlanTaramaBitisDurumu;
  baslangic: number;
  bitis: number | null;
  sayilar: IlanSayilari;
}

export interface IlanZamani {
  ertelendi: number | null;
  atlanan: number | null;
}
