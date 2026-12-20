import { expect, it } from 'vitest';
import {
  yillikUcretBekcisi, type BekciGirdisi, type BekciHizmeti, type BekciMusterisi, type BekciOdemesi,
} from '../../src/bakim/bekci.js';

const m: BekciMusterisi = { durum: 'aktif', iliski: 'dogrudan', arsiv_at: null, silindi_at: null, ucret_erteleme_bitis: null };
const h: BekciHizmeti = { id: 'h', tur: 'bakim', aktif: 1, silindi_at: null,
  olusturma_at: Date.parse('2025-01-05T00:00:00Z'), tutar_kurus: 1000, kok_tarih: '2025-01-05', dahil_bitis: null };
const onceki: BekciOdemesi = { id: 'o', hizmet_id: h.id, tur: 'bakim', durum: 'bekliyor', silindi_at: null,
  tutar_kurus: 400, donem_bitis: '2027-01-05' };
const suAn = { ...onceki, id: 'y', donem_bitis: '2028-01-05' };
const g: BekciGirdisi = { bugun: '2027-01-06', musteri: m, hizmetler: [h], odemeler: [onceki, suAn] };

it.each([
  { ad: 'bakım yok', ek: { hizmetler: [] }, kodlar: ['bakim_yok'] },
  { ad: 'tutar yok', ek: { hizmetler: [{ ...h, tutar_kurus: 0 }] }, kodlar: ['tutar_yok', 'donem_tahsil_edilmedi'] },
  { ad: 'mevcut alacak yok', ek: { odemeler: [{ ...onceki, durum: 'odendi' }] }, kodlar: ['donem_alacagi_yok'] },
  { ad: 'önceki dönem tahsil edilmedi', ek: {}, kodlar: ['donem_tahsil_edilmedi'] },
  { ad: 'bölünmüş kısmi ödeme', ek: { odemeler: [onceki, suAn, { ...onceki, id: 'p', durum: 'odendi' }] }, kodlar: [] },
  { ad: 'eski döneme bakmaz', ek: { odemeler: [suAn, { ...onceki, durum: 'odendi' }, { ...onceki, id: 'p', donem_bitis: '2026-01-05' }] }, kodlar: [] },
  { ad: 'önceki dönemin sonunda açılan satır', ek: { hizmetler: [{ ...h, olusturma_at: Date.parse('2027-01-05T00:00Z') }] }, kodlar: [] },
  { ad: 'dahil bitiş sınırı', ek: { hizmetler: [{ ...h, dahil_bitis: '2028-01-05' }], odemeler: [] }, kodlar: [] },
  { ad: 'dahil dönem bitmiş', ek: { hizmetler: [{ ...h, dahil_bitis: '2027-01-05' }], odemeler: [] }, kodlar: ['donem_alacagi_yok'] },
  { ad: 'erteleme dolmuş', ek: { musteri: { ...m, ucret_erteleme_bitis: '2027-01-05' } }, kodlar: ['donem_tahsil_edilmedi'] },
  { ad: 'dönemsiz eski hizmet ödemesi', ek: { odemeler: [{ ...onceki, durum: 'odendi' }, { ...suAn, tur: 'hizmet' as const }] },
    kodlar: ['donem_alacagi_yok'] },
] satisfies { ad: string; ek: Partial<BekciGirdisi>; kodlar: string[] }[])('$ad', ({ ek, kodlar }) => {
  const sonuc = yillikUcretBekcisi({ ...g, ...ek });
  expect(sonuc.kapsam).toBe('icinde');
  if (sonuc.kapsam === 'icinde') expect(sonuc.ihlaller.map((i) => i.kod)).toEqual(kodlar);
});

it('ortak üzerinden gelen müşteri de yıllık ücret kapsamında', () => {
  expect(yillikUcretBekcisi({ ...g, musteri: { ...m, iliski: 'ortak_uzerinden' } }).kapsam).toBe('icinde');
});

it.each(['ic_marka', null])('ilişki %s kapsam dışı', (iliski) => {
  expect(yillikUcretBekcisi({ ...g, musteri: { ...m, iliski } })).toEqual({ kapsam: 'disinda', neden: 'iliski' });
});

it.each([{ durum: 'pasif' }, { arsiv_at: 1 }, { silindi_at: 1 }])('etkin olmayan müşteri: %j', (ek) => {
  expect(yillikUcretBekcisi({ ...g, musteri: { ...m, ...ek } })).toEqual({ kapsam: 'disinda', neden: 'aktif_degil' });
});

it('kök eksikse tutar denetlenir, dönem ihlali çıkarılmaz', () => {
  expect(yillikUcretBekcisi({ ...g, hizmetler: [{ ...h, kok_tarih: null, tutar_kurus: null }], odemeler: [] }))
    .toMatchObject({ kapsam: 'icinde', durum: 'kok_eksik', ihlaller: [{ kod: 'tutar_yok' }] });
});

it('erteleme bitiş günü dahil, bakım satırı olmasa da geçerli', () => {
  expect(yillikUcretBekcisi({ ...g, musteri: { ...m, ucret_erteleme_bitis: g.bugun }, hizmetler: [] }))
    .toEqual({ kapsam: 'ertelendi', bitisGun: g.bugun });
});
