import { describe, expect, it } from 'vitest';
import {
  ILAN_METOTLARI, ILAN_SEMALARI, IlanAyariSemasi, IlanDurumSonucuSemasi, IlanGuncellendiOlaySemasi, IlanIsaretleParamsSemasi,
  IlanListeSonucuSemasi, KISISEL_METOTLAR, MetodSemasi, OlaySemasi, SONUC_SOZLESMELERI, ilanSirketAdresiHatasi,
} from '../src/index.js';

const ID = '11111111-1111-4111-8111-111111111111';
const ANAHTAR = 'a'.repeat(43);
const arama = { anahtarKelimeler: ['typescript', 'react'] };
const sirket = (adres: string, id = 's1') => ({ id, ad: 'Şirket', adres });

describe('kisisel.ilan ayarı', () => {
  it('yalnız {etkin: false} geçerlidir; tam ayar kabul edilir', () => {
    expect(IlanAyariSemasi.safeParse({ etkin: false }).success).toBe(true);
    const tam = {
      etkin: true, hesap: 'claude-ana', konu: 'is-arama', aralikGun: 3, kaynaklar: ['kariyer_net', 'iskur'],
      sirketler: [sirket('https://firma.com.tr/kariyer')], arama: { ...arama, konumlar: ['İstanbul'] },
      olcutler: ['uzaktan'], esikPuan: 60, enCokBasvuru: 3,
    };
    expect(IlanAyariSemasi.safeParse(tam).success).toBe(true);
  });

  it('etkin iken anahtar kelime ister', () => {
    expect(IlanAyariSemasi.safeParse({ etkin: true }).success).toBe(false);
    expect(IlanAyariSemasi.safeParse({ etkin: true, arama: { anahtarKelimeler: [] } }).success).toBe(false);
    expect(IlanAyariSemasi.safeParse({ etkin: true, arama }).success).toBe(true);
  });

  it('günlük tarama (aralikGun 1) geçerlidir', () => {
    expect(IlanAyariSemasi.safeParse({ etkin: false, aralikGun: 1 }).success).toBe(true);
  });

  it('sınır dışı ve bilinmeyen alanlar reddedilir', () => {
    for (const kotu of [
      { etkin: false, aralikGun: 0 }, { etkin: false, aralikGun: 31 }, { etkin: false, esikPuan: 101 },
      { etkin: false, enCokBasvuru: 101 }, { etkin: false, konu: 'iş arama' }, { etkin: false, kaynaklar: ['indeed'] },
      { etkin: false, kaynaklar: ['iskur', 'iskur'] }, { etkin: false, olcutler: Array(41).fill('x') },
      { etkin: false, sirketler: Array.from({ length: 41 }, (_, i) => sirket('https://a.com', `s${i}`)) },
      { etkin: false, arama: { anahtarKelimeler: Array(21).fill('x') } }, { etkin: false, ek: 1 },
    ]) expect(IlanAyariSemasi.safeParse(kotu).success, JSON.stringify(kotu)).toBe(false);
  });

  it('LinkedIn hazır kaynak olarak seçilebilir (4 Ara 2026, kullanıcı: LinkedIn serbest)', () => {
    expect(IlanAyariSemasi.safeParse({ etkin: false, kaynaklar: ['kariyer_net', 'linkedin'] }).success).toBe(true);
  });

  it('şirket adresi: https ve kimlik bilgisiz (LinkedIn dahil); kimlik tekil', () => {
    for (const adres of ['http://firma.com/kariyer', 'https://u:p@firma.com/kariyer', 'firma.com']) {
      expect(ilanSirketAdresiHatasi(adres), adres).not.toBeNull();
      expect(IlanAyariSemasi.safeParse({ etkin: false, sirketler: [sirket(adres)] }).success, adres).toBe(false);
    }
    for (const adres of ['https://www.linkedin.com/company/x/jobs', 'https://tr.linkedin.com/jobs', 'https://lnkd.in/abc']) {
      expect(ilanSirketAdresiHatasi(adres), adres).toBeNull();
      expect(IlanAyariSemasi.safeParse({ etkin: false, sirketler: [sirket(adres)] }).success, adres).toBe(true);
    }
    const yinelenen = [sirket('https://a.com'), sirket('https://b.com')];
    expect(IlanAyariSemasi.safeParse({ etkin: false, sirketler: yinelenen }).success).toBe(false);
  });
});

describe('ilan.* sözleşmeleri', () => {
  it('durum, liste ve başlatmanın kişisel sonuçları kayıt modunda sunulmaz', () => {
    expect(ILAN_METOTLARI).toHaveLength(5);
    for (const m of ILAN_METOTLARI) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      expect(SONUC_SOZLESMELERI[m]?.sema, m).toBe(ILAN_SEMALARI[m].sonuc);
    }
    for (const m of ['ilan.durum', 'ilan.liste', 'ilan.baslat'] as const) {
      expect(KISISEL_METOTLAR.has(m), m).toBe(true);
      expect(SONUC_SOZLESMELERI[m], m).toMatchObject({ adIcermez: false, modGecisindeRet: true });
      expect(SONUC_SOZLESMELERI[m]?.sunum, m).toThrow('İlan sonucu kayıt modunda kapalı');
    }
    for (const m of ['ilan.ertele', 'ilan.isaretle'] as const) expect(SONUC_SOZLESMELERI[m]?.adIcermez, m).toBe(true);
  });

  it('durum sonucu süren taramayı ve sayıları taşır', () => {
    const durum = {
      etkin: true, hazir: { hesap: true, chrome: true, cv: false }, vadesiGeldi: false, sonTarama: 1, sonraki: 2,
      suren: { taramaId: ID, termId: ID, sessionId: ID, hesapId: 'claude-ana', konu: 'is-arama' },
      sayilar: { yeni: 1, uygun: 0, basvuruldu: 2 },
    };
    expect(IlanDurumSonucuSemasi.safeParse(durum).success).toBe(true);
    expect(IlanDurumSonucuSemasi.safeParse({ ...durum, suren: null, sonTarama: null, sonraki: null }).success).toBe(true);
    expect(IlanDurumSonucuSemasi.safeParse({ ...durum, ek: 1 }).success).toBe(false);
  });

  it('liste satırı metinleri ozel sınıfla taşır', () => {
    const ozel = (deger: string) => ({ sinif: 'ozel', deger });
    const satir = {
      anahtar: ANAHTAR, kaynak: 'kariyer_net', puan: 80, durum: 'uygun', ilkGorulme: 1, sonGorulme: 2, basvuruAt: null,
      baslik: ozel('Geliştirici'), sirket: ozel('Firma'), konum: null, url: ozel('https://kariyer.net/is/1'),
      eslesen: { sinif: 'ozel', deger: ['react'] }, eksik: { sinif: 'ozel', deger: [] },
    };
    expect(IlanListeSonucuSemasi.safeParse({ ilanlar: [satir], devami: false }).success).toBe(true);
    expect(IlanListeSonucuSemasi.safeParse({ ilanlar: Array<unknown>(201).fill(satir), devami: true }).success).toBe(false);
    expect(IlanListeSonucuSemasi.safeParse({ ilanlar: [{ ...satir, baslik: 'düz' }], devami: false }).success).toBe(false);
    expect(IlanListeSonucuSemasi.safeParse({ ilanlar: [{ ...satir, baslik: { sinif: 'is', deger: 'x' } }], devami: false }).success).toBe(false);
  });

  it('işaretle base64url anahtar ve yalnız elle durumları kabul eder', () => {
    expect(IlanIsaretleParamsSemasi.safeParse({ anahtar: ANAHTAR, durum: 'basvuruldu' }).success).toBe(true);
    expect(IlanIsaretleParamsSemasi.safeParse({ anahtar: 'a'.repeat(64), durum: 'elendi' }).success).toBe(false);
    expect(IlanIsaretleParamsSemasi.safeParse({ anahtar: ANAHTAR, durum: 'yeni' }).success).toBe(false);
    expect(ILAN_SEMALARI['ilan.ertele'].params.safeParse({ kip: 'atla' }).success).toBe(true);
    expect(ILAN_SEMALARI['ilan.ertele'].params.safeParse({ kip: 'yarin' }).success).toBe(false);
  });

  it('ilan.guncellendi olayı yalnız sayı taşır', () => {
    const olay = { type: 'ilan.guncellendi', ts: 1, yeniSayisi: 1, uygunSayisi: 0, basvuruSayisi: 0, vadesiGeldi: true };
    expect(IlanGuncellendiOlaySemasi.safeParse(olay).success).toBe(true);
    expect(IlanGuncellendiOlaySemasi.safeParse({ ...olay, baslik: 'x' }).success).toBe(false);
    expect(OlaySemasi.safeParse(olay).success).toBe(true);
  });
});
