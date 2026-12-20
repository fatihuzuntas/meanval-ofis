import type { KesifFarkiVerisi, OneriDegisiklik, SahiplikVerisi } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OneriSatiri } from './depo.js';
import type { HazirIstek } from './istekler.js';
import type { EslesenHizmet } from './kesifFarki.js';

interface HizmetSatiri { revizyon: number | null; donem_bitis: string; odeyen: string; hesap_sahibi: string; yansitma: string }

export function kesifSahiplikOnizle(
  db: Db, s: OneriSatiri, v: KesifFarkiVerisi | SahiplikVerisi,
  bagAl: () => { hedef: string; ozet: string }, eslesenHizmet: (alan: string) => EslesenHizmet | null,
): { istek: HazirIstek; degisiklik: OneriDegisiklik } {
  const h = s.hizmet_id === null ? undefined : db.get<HizmetSatiri>(
    'SELECT revizyon, donem_bitis, odeyen, hesap_sahibi, yansitma FROM hizmet_yansima WHERE id = ? AND silindi_at IS NULL', s.hizmet_id,
  );
  if (h === undefined || h.revizyon === null || s.hizmet_id === null) throw new IpcHatasi('onizleme_bayat', 'Kayıt revizyonu yok; yansımayı eşitleyin');
  const { hedef, ozet } = bagAl();
  if (v.tur === 'kesif_farki' && eslesenHizmet(v.alan)?.id !== s.hizmet_id) {
    throw new IpcHatasi('onizleme_bayat', 'Alan adının eşleştiği hizmet değişti');
  }
  let istek: HazirIstek;
  let degisiklik: OneriDegisiklik;
  if (v.tur === 'kesif_farki') {
    if (v.yeniGun === null || v.kaynak === null || v.dogrulamaAt === null || (h.odeyen === 'biz' && h.yansitma === 'ayri')) {
      throw new IpcHatasi('onizleme_bayat', 'Bitiş teyidi bu kalemde yazılamaz');
    }
    istek = { tur: 'bitis', hedef, ozet, hizmetId: s.hizmet_id, govde: {
      expected_revision: h.revizyon, period_end: v.yeniGun, expiry_source: v.kaynak,
      verified_at: new Date(v.dogrulamaAt).toISOString(),
    } };
    degisiklik = { eylem: v.eylem, hizmetId: s.hizmet_id, alanlar: [{ alan: 'period_end', onceki: h.donem_bitis, yeni: v.yeniGun }] };
  } else if (v.tur === 'sahiplik_onerisi' && v.oneri === 'biz') {
    const set = v.alan === 'payer' ? { payer: 'biz' as const } : { account_owner: 'biz' as const };
    istek = { tur: 'sahiplik', hedef, ozet, hizmetId: s.hizmet_id, govde: { expected_revision: h.revizyon, set } };
    degisiklik = { eylem: v.eylem, hizmetId: s.hizmet_id, alanlar: [{
      alan: v.alan, onceki: v.alan === 'payer' ? h.odeyen : h.hesap_sahibi, yeni: 'biz',
    }] };
  } else {
    throw new IpcHatasi('onizleme_bayat', 'Kart dış yazım taşımıyor');
  }
  return { istek, degisiklik };
}
