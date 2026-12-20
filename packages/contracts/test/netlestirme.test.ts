import { describe, expect, it } from 'vitest';
import {
  KISISEL_METOTLAR, MetodSemasi, NETLESTIRME_HATA_KODLARI, NETLESTIRME_METOTLARI, NETLESTIRME_SEMALARI,
  NetlestirmeGuncellendiOlaySemasi, NetlestirmeTaslakSemasi, OlaySemasi,
} from '../src/index.js';

describe('netleştirme sözleşmeleri', () => {
  it('11 metot kayıtlı, kişisel sayılmaz; olay türü tanınır', () => {
    expect(NETLESTIRME_METOTLARI).toEqual([
      'netlestirme.kuyruk', 'netlestirme.yenile', 'netlestirme.kart', 'netlestirme.taslakKaydet',
      'netlestirme.ertele', 'netlestirme.topluEle', 'netlestirme.geriAl', 'netlestirme.onizle',
      'netlestirme.onayReddet', 'netlestirme.yaz', 'netlestirme.makbuzAl',
    ]);
    for (const m of NETLESTIRME_METOTLARI) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      expect(KISISEL_METOTLAR.has(m), m).toBe(false);
    }
    expect(NETLESTIRME_HATA_KODLARI).toEqual([
      'aday_yok', 'kart_bayat', 'taslak_eksik', 'yansima_eski', 'onizleme_bayat',
      'onay_gecersiz', 'makbuz_bekliyor', 'crm_erisim_yok', 'kayit_modu',
    ]);
    expect(OlaySemasi.safeParse({ type: 'netlestirme.guncellendi', ts: 1, acikAdedi: 2 }).success).toBe(true);
  });

  it('olay yükü yalnız sayı taşır; ad, alan adı ve tutar reddedilir', () => {
    const olay = {
      type: 'netlestirme.guncellendi', ts: 1, acikAdedi: 3, ertelenenAdedi: 1,
      elenenAdedi: 2, yazildiAdedi: 4, bekleyenMakbuzAdedi: 0,
    };
    expect(NetlestirmeGuncellendiOlaySemasi.safeParse(olay).success).toBe(true);
    expect(NetlestirmeGuncellendiOlaySemasi.safeParse({ ...olay, alan: 'ornek.com' }).success).toBe(false);
    expect(NetlestirmeGuncellendiOlaySemasi.safeParse({ ...olay, musteriAd: 'Acme' }).success).toBe(false);
  });

  it('taslak ve RPC params şemaları katıdır', () => {
    const taslak = {
      kimin: { mod: 'yeni', ad: 'Örnek A.Ş.', sirket: null, slug: 'ornek-as' },
      iliski: 'dogrudan',
      isDurumu: 'canli',
      varliklar: [],
      baglar: [{ tur: 'repo', deger: 'acme/web', dahil: true }],
      sonraSor: ['bedel', 'bakim'],
      not: 'yerel not',
    };
    expect(NetlestirmeTaslakSemasi.safeParse(taslak).success).toBe(true);
    expect(NetlestirmeTaslakSemasi.safeParse({ ...taslak, bilinmeyen: 1 }).success).toBe(false);
    expect(NETLESTIRME_SEMALARI['netlestirme.kuyruk'].params.safeParse({ kapsam: 'ertelenen' }).success).toBe(true);
    expect(NETLESTIRME_SEMALARI['netlestirme.kuyruk'].params.safeParse({ kapsam: 'hepsi' }).success).toBe(false);
    expect(NETLESTIRME_SEMALARI['netlestirme.topluEle'].params.safeParse({
      kumeler: Array.from({ length: 201 }, (_, i) => `repo:a/b-${i}`), neden: 'deneme',
    }).success).toBe(false);
    expect(NETLESTIRME_SEMALARI['netlestirme.yaz'].params.safeParse({
      kume: 'fqdn:ornek.com', onayId: '11111111-1111-4111-8111-111111111111', hash: 'A'.repeat(43), revizyon: 1,
    }).success).toBe(true);
  });
});
