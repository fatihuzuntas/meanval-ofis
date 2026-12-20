// Dalga 5b inceleme regresyonları: taksit bayrağı kapalıyken önceden açılmış kart önizlenmez ve eşitleme beklemeden
// kapanır; kararın kataloğu okunamıyorsa ek iş kartı bakım kapsamını boş sayıp ücretli teklif hazırlamaz.
import { EkIsFiyatVerisiSemasi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FiyatKartTaramasi } from '../../src/ekis/kartlar.js';
import { FiyatKartYazimi } from '../../src/ekis/yazim.js';
import { AN, ANA, EK, HEDEF, IKI_SAYFA, kod, kur, MUSTERI, v5Kesit, type EkIsKurulumu } from './ortak.js';

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

const kabulKesiti = () => v5Kesit((h) => {
  const t = h.proposals.find((p) => p['id'] === EK);
  if (t !== undefined) t['status'] = 'kabul';
});

describe('taksit bayrağı ve eski katalog', () => {
  it('bayrak kapalıyken önceden açılmış taksit kartı önizlenmez; başlangıç kapatması yansıma beklemez', () => {
    k = kur({ kesit: kabulKesiti() });
    const x = k;
    expect(x.tarama.esitlemeSonrasi()).toBe(true);
    const kart = x.oneri.liste({ tur: 'teklif_taksidi' }).kartlar[0];
    const satir = kart === undefined ? null : x.oneri.satir(kart.id);
    if (kart === undefined || satir === null || kart.veri.tur !== 'teklif_taksidi') throw new Error('taksit kartı yok');
    const veri = kart.veri;
    const kapaliYazim = new FiyatKartYazimi(x.fiyat, x.musteri, () => AN, () => null, false);
    const girdi = { eylem: 'showcase_taksit' as const, taksitler: [{ tutar: veri.toplamKurus, vade: '2026-12-31' }] };
    expect(() => kapaliYazim.onizle(satir, veri, girdi, () => ({ hedef: HEDEF, ozet: 'cfg-1' })))
      .toThrow(expect.objectContaining({ kod: 'onizleme_bayat' }));
    const kapali = new FiyatKartTaramasi(x.fiyat, x.musteri, x.oneri, () => AN, false);
    expect(kapali.kapaliTaksitKapat()).toBe(true);
    expect(x.oneri.kart(kart.id).durum).toBe('gecersiz');
    expect(x.tarama.kapaliTaksitKapat()).toBe(false);
  });

  it('kararın kataloğu okunamıyorsa ek iş kartı önizlenmez (bakım kapsamı boş sayılmaz)', async () => {
    k = kur();
    const x = k;
    const r = x.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: ANA, kaynak: 'model', kalemler: IKI_SAYFA, acil: false });
    if (r.tur !== 'kart') throw new Error('kart bekleniyordu');
    const veri = EkIsFiyatVerisiSemasi.parse(x.oneri.kart(r.oneriId).veri);
    x.db.run("UPDATE fiyat_katalogu SET icerik_json = '{}' WHERE surum = ?", veri.katalogSurumu);
    const girdi = { eylem: 'showcase_ek_is_teklifi' as const, tutar: veri.onerilenKurus, etiket: null, baslik: 'Ek', gecerlilik: null };
    expect(await kod(() => x.uygulayici.onizle({ oneriId: r.oneriId, girdi }))).toBe('onizleme_bayat');
  });
});
