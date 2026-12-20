import { z } from 'zod';
import { FinansTarihSemasi, ParaBirimiSemasi } from './finans.js';
import { SinifliAlanSemasi } from './sunum.js';

const Id = z.uuid();
export const FaturaTuruSemasi = z.enum(['domain', 'sunucu', 'yazilim', 'ev', 'diger']);
export const FaturaDongusuSemasi = z.enum(['aylik', 'yillik', 'tek']);

export const FaturaVerisiSemasi = z.strictObject({
  etiket: z.string().trim().min(1).max(300),
  tutarKurus: z.int().nonnegative().nullable().default(null),
  paraBirimi: ParaBirimiSemasi.default('TRY'),
  saglayici: z.string().trim().min(1).max(200).nullable().default(null),
  fqdn: z.string().trim().max(254).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i)
    .nullable().default(null),
});

export const AbonelikKaydetParamsSemasi = FaturaVerisiSemasi.extend({
  id: Id.optional(),
  kurum: z.string().max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  tur: FaturaTuruSemasi,
  dongu: FaturaDongusuSemasi,
  vade: FinansTarihSemasi,
  otomatikOdeme: z.boolean().default(false),
  etkin: z.boolean().default(true),
});

export const AbonelikSilParamsSemasi = z.strictObject({ id: Id });
export const AbonelikOdendiParamsSemasi = AbonelikSilParamsSemasi.extend({ vade: FinansTarihSemasi });
export const AbonelikBaglaParamsSemasi = AbonelikSilParamsSemasi.extend({
  kaynak: z.enum(['customer_service', 'project_domain', 'payment']),
  kaynakId: z.string().min(1).max(200),
  iliski: z.enum(['ayni', 'iliskili']),
  onay: z.enum(['oneri', 'onayli', 'ret']).default('onayli'),
}).refine(bag => bag.iliski === 'iliskili' || (bag.kaynak !== 'payment' && bag.onay !== 'oneri'));

export const AbonelikYazimSonucuSemasi = SinifliAlanSemasi.extend({
  sinif: z.enum(['is', 'ozel']),
  deger: z.strictObject({ id: Id }),
});

/** Salt okuma: ofis.yaml `abonelik` bölümü etkin mi (canlı 6 madde 7; form kayıttan önce gizlenir). */
export const AbonelikDurumuSemasi = z.strictObject({ etkin: z.boolean() });

export type AbonelikKaydetParams = z.infer<typeof AbonelikKaydetParamsSemasi>;
export type AbonelikOdendiParams = z.infer<typeof AbonelikOdendiParamsSemasi>;
export type AbonelikBaglaParams = z.infer<typeof AbonelikBaglaParamsSemasi>;
export type AbonelikYazimSonucu = z.infer<typeof AbonelikYazimSonucuSemasi>;
