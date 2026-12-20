// Yeni site fiyat kartı: yerel karar, Showcase'e istek yok, v5 kesiti gerekmez. Tutarlar test kalibrasyonudur.
import { SiteFiyatVerisiSemasi, type SiteIsiKartAcParams } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { siteIsiMetotlariKaydet } from '../../src/ekis/siteRpc.js';
import { SiteIsiServisi } from '../../src/ekis/siteServis.js';
import type { IstekBaglami, Isleyici } from '../../src/ipc/tipler.js';
import { AN, IKI_SAYFA, MUSTERI, kod, kur, type EkIsKurulumu } from './ortak.js';

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

const PARAMS: SiteIsiKartAcParams = { musteriId: MUSTERI, etiket: 'Kurumsal site', backend: 'yok', kaynak: 'form', kalemler: [] };

function kartKur(p: Partial<SiteIsiKartAcParams> = {}, s: Parameters<typeof kur>[0] = {}): { x: EkIsKurulumu; servis: SiteIsiServisi; id: number } {
  const x = kur(s);
  const servis = new SiteIsiServisi(x.musteri, x.fiyat, x.oneri, () => AN);
  const r = servis.kartAc({ ...PARAMS, ...p });
  if (r.tur !== 'kart') throw new Error('kart bekleniyordu');
  return { x, servis, id: r.oneriId };
}

describe('yeni site fiyat kartı', () => {
  it('kalibrasyon yoksa kart açılmaz', () => {
    const x = kur({ katalog: false });
    k = x;
    expect(new SiteIsiServisi(x.musteri, x.fiyat, x.oneri, () => AN).kartAc(PARAMS)).toEqual({ tur: 'kalibrasyon_gerekli' });
    expect(x.oneri.liste({ tur: 'site_fiyati' }).kartlar).toEqual([]);
  });

  it('bant ortası önerisiyle kart ve `oneri` kararı açılır; olay yalnız sayı taşır', () => {
    const { x, servis, id } = kartKur();
    k = x;
    const kart = x.oneri.kart(id);
    const veri = SiteFiyatVerisiSemasi.parse(kart.veri);
    expect(veri).toMatchObject({ backend: 'yok', bantAltKurus: 1_000_000, bantUstKurus: 4_000_000, onerilenKurus: 2_500_000, dayanak: 'bant_ortasi' });
    expect(kart.musteriId).toBe(MUSTERI);
    expect(servis.depo.al(veri.kararRef)).toMatchObject({ durum: 'oneri', onerilenKurus: 2_500_000, oneriId: id, faturali: false });
    const olay = JSON.stringify(x.olaylar.at(-1));
    expect(olay).not.toContain('Kurumsal');
    expect(olay).not.toContain('2500000');
  });

  it('önizle → onay: tutar zorunlu, karar `onaylandi` + faturalı; Showcase çağrısı yok, v5 gerekmez', async () => {
    const { x, servis, id } = kartKur({ backend: 'var' });
    k = x;
    vi.spyOn(x.fiyat, 'hazirMi').mockReturnValue(false);
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id }))).toBe('girdi_gecersiz');
    const on = x.uygulayici.onizle({ oneriId: id, girdi: { eylem: 'site_fiyat_onayi', tutar: 6_000_000, faturali: true } });
    expect(on.beklenenRevizyon).toBeNull();
    expect(on.degisiklik.alanlar).toContainEqual({ alan: 'total_minor', onceki: '5500000', yeni: '6000000' });
    const { kart } = await x.uygulayici.uygula({ oneriId: id, onayId: on.onayId ?? '', hash: on.hash ?? '' });
    expect(kart.durum).toBe('uygulandi');
    const ref = SiteFiyatVerisiSemasi.parse(kart.veri).kararRef;
    expect(servis.depo.al(ref)).toMatchObject({ durum: 'onaylandi', onaylananKurus: 6_000_000, faturali: true });
    expect(x.teklifTaslak).not.toHaveBeenCalled();
    expect(x.db.get('SELECT kind, status FROM approval WHERE id = ?', on.onayId)).toEqual({ kind: 'plan', status: 'izin' });
  });

  it('ret kararı kapatır; müşterisiz iş de kart açar; arşivsiz/silinmemiş müşteri şartı', async () => {
    const { x, servis, id } = kartKur({ musteriId: null });
    k = x;
    expect(x.oneri.kart(id).musteriId).toBeNull();
    x.oneri.reddet({ oneriId: id });
    expect(servis.depo.liste()[0]).toMatchObject({ durum: 'reddedildi', musteriId: null });
    expect(await kod(() => servis.kartAc({ ...PARAMS, musteriId: '99999999-9999-4999-8999-999999999999' }))).toBe('musteri_yok');
  });

  it('site kararı ek iş emsaline ve fiyat kararlarına girmez', () => {
    const { x } = kartKur();
    k = x;
    expect(x.fiyat.depo.kararlar()).toEqual([]);
    expect(x.fiyat.emsaller(x.fiyat.depo.etkin()?.katalog ?? (() => { throw new Error('katalog yok'); })())).toEqual([]);
  });

  it('RPC kayıt modunda `kayit_modu`; sonuç yalnız kimlik', async () => {
    const x = kur();
    k = x;
    const kayitlar = new Map<string, Isleyici>();
    const kayitModu = { acik: true };
    siteIsiMetotlariKaydet({ kayitModu, metotKaydet: (ad, i) => { kayitlar.set(ad, i); } }, new SiteIsiServisi(x.musteri, x.fiyat, x.oneri, () => AN));
    const isle = kayitlar.get('siteIsi.kartAc');
    if (isle === undefined) throw new Error('kayıt yok');
    const baglam = {} as IstekBaglami;
    expect(await kod(async () => isle(PARAMS, baglam))).toBe('kayit_modu');
    kayitModu.acik = false;
    expect(await isle(PARAMS, baglam)).toMatchObject({ tur: 'kart' });
    expect(await kod(async () => isle({ ...PARAMS, etiket: '' }, baglam))).toBe('gecersiz_istek');
  });
});

describe('ek iş kartı: faturalı işareti ve KDV oranı', () => {
  it('kart verisi katalogdaki KDV oranını taşır; onayda `faturali` karara yazılır', async () => {
    const x = kur();
    k = x;
    const r = x.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', kalemler: IKI_SAYFA, acil: false });
    if (r.tur !== 'kart') throw new Error('kart bekleniyordu');
    expect(x.oneri.kart(r.oneriId).veri).toMatchObject({ tur: 'ek_is_fiyati', kdvOraniBp: null });
    const girdi = { eylem: 'showcase_ek_is_teklifi' as const, tutar: 800_000, etiket: null, baslik: 'Ek sayfalar', gecerlilik: null, faturali: true };
    const on = x.uygulayici.onizle({ oneriId: r.oneriId, girdi });
    await x.uygulayici.uygula({ oneriId: r.oneriId, onayId: on.onayId ?? '', hash: on.hash ?? '' });
    expect(x.teklifTaslak).toHaveBeenCalledTimes(1);
    expect(x.db.get('SELECT faturali, durum FROM fiyat_karari')).toEqual({ faturali: 1, durum: 'onaylandi' });
  });
});
