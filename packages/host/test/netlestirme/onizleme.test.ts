import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { NetlestirmeTaslak, NetlestirmeUye } from '@ofis/contracts';
import type { HizmetYansimaSatiri, MusteriYansimaSatiri } from '../../src/musteri/depo.js';
import { changesetHazirla, OnizlemeHatasi } from '../../src/netlestirme/onizleme.js';
import { ChangesetIstegiSemasi } from '../../src/showcase/defterYazmaSemasi.js';

const FIXTURE = JSON.parse(
  readFileSync(new URL('../showcase/fixtures/ledger-yazma/changeset-istek.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

const M1 = '11111111-1111-4111-8111-111111111111';
const H1 = '44444444-4444-4444-8444-444444444444';
const AN = Date.parse('2026-11-25T09:00:00.000Z');

const musteri = (revizyon: number | null = 3): MusteriYansimaSatiri => ({
  id: M1, slug: 'ornek', ad: 'Örnek Müşteri', sirket: null, durum: 'aktif', iliski: 'dogrudan',
  arsiv_at: null, olusturma_at: AN, guncelleme_at: AN, revizyon, ucret_erteleme_bitis: null, ucret_erteleme_gerekce: null, nesil: 1, cekildi_at: AN, silindi_at: null,
});

const hizmet = (revizyon: number | null = 1): HizmetYansimaSatiri => ({
  id: H1, musteri_id: M1, tur: 'sunucu', etiket: 'Sunucu', saglayici: 'Hetzner', donem_baslangic: null,
  donem_bitis: '2027-06-01', donem_yil: 1, tutar_kurus: null, para_birimi: 'TRY',
  hesap_sahibi: 'biz', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak', aktif: 1,
  olusturma_at: AN, guncelleme_at: AN, revizyon, tanimlayici: null, bitis_kaynagi: null, bitis_dogrulama_at: null,
  kok_tarih: null, dahil_bitis: null, nesil: 1, cekildi_at: AN, silindi_at: null,
});

const uye: NetlestirmeUye = {
  anahtar: 'fqdn:ornek.test', tur: 'fqdn', durum: 'acik', siraPuani: 200, yenidenAcildi: false, elemeNedeni: null,
  kanit: {
    etiket: 'ornek.test', repo: null, fqdnler: ['ornek.test'], yerelYol: null, panelId: null, uygulamaUuid: null,
    canli: false, bitisGun: '2027-03-01', bitisKaynagi: 'rdap', bitisDogrulamaAt: AN, kayitSirketi: null,
    aKayitlari: [], musteriId: M1, projeId: null, kurumId: null, ortakRepo: false, worktreeMi: false,
  },
};

const taslak: NetlestirmeTaslak = {
  kimin: { mod: 'mevcut', musteriId: M1 },
  iliski: 'dogrudan',
  isDurumu: 'canli',
  varliklar: [
    {
      uye: 'fqdn:ornek.test', dahil: true, mevcutHizmetId: null,
      hizmet: {
        tur: 'alan_adi', etiket: 'ornek.test', saglayici: null, tanimlayici: 'ornek.test',
        bitisGun: '2027-03-01', bitisKaynagi: 'rdap', hesapSahibi: 'musteri', odeyen: 'musteri',
        yansitma: 'yok', tutarKurus: null, paraBirimi: 'TRY',
      },
    },
    {
      uye: 'coolify:p1:u1', dahil: true, mevcutHizmetId: H1,
      hizmet: {
        tur: 'sunucu', etiket: 'Bakım 2027', saglayici: 'Hetzner', tanimlayici: null,
        bitisGun: '2027-06-01', bitisKaynagi: null, hesapSahibi: 'biz', odeyen: 'bilinmiyor',
        yansitma: 'dogrulanacak', tutarKurus: null, paraBirimi: 'TRY',
      },
    },
  ],
  baglar: [{ tur: 'fqdn', deger: 'ornek.test', dahil: true }],
  sonraSor: ['bedel'],
  not: 'yalnız yerel not',
};

describe('netleştirme önizleme ve SÖZLEŞME-W biçimi', () => {
  it('changeset-istek.json ortak fixture ile aynı yapıda changeset üretir; yerel not ve sonraSor sızmaz', () => {
    const parsedFixture = ChangesetIstegiSemasi.parse(FIXTURE);
    const cikti = changesetHazirla({
      taslak, uyeler: [uye], musteriOku: () => musteri(3), hizmetOku: () => hizmet(1), simdi: AN,
    });
    const tam = ChangesetIstegiSemasi.parse({ mutation_key: parsedFixture.mutation_key, ...cikti.istek });
    expect(tam.customer).toEqual(parsedFixture.customer);
    expect(tam.services).toHaveLength(2);
    expect(tam.services[0]).toEqual({
      ...parsedFixture.services[0],
      service: { ...(parsedFixture.services[0] as { op: 'create'; service: Record<string, unknown> }).service, period_start: null },
    });
    expect(tam.services[1]).toEqual(parsedFixture.services[1]);
    expect(JSON.stringify(tam)).not.toContain('yalnız yerel not');
    expect(JSON.stringify(tam)).not.toContain('bedel');
    expect(cikti.baglar).toEqual([{ tur: 'fqdn', deger: 'ornek.test' }]);
  });

  it('bedel Dalga 2\'de yazılmaz: yeni hizmette amount_minor null, mevcut hizmette tutar ve para alanı yok', () => {
    const t: NetlestirmeTaslak = {
      ...taslak,
      varliklar: taslak.varliklar.map((v) => (v.hizmet === null ? v : { ...v, hizmet: { ...v.hizmet, tutarKurus: 10_000, paraBirimi: 'USD' } })),
    };
    const { istek, hizmetler } = changesetHazirla({ taslak: t, uyeler: [uye], musteriOku: () => musteri(3), hizmetOku: () => hizmet(1), simdi: AN });
    expect(istek.services[0]).toMatchObject({ op: 'create', service: { amount_minor: null } });
    expect(istek.services[1]).toMatchObject({ op: 'update', set: { label: 'Bakım 2027' } });
    expect(Object.keys((istek.services[1] as { set: Record<string, unknown> }).set)).not.toEqual(expect.arrayContaining(['amount_minor']));
    expect(Object.keys((istek.services[1] as { set: Record<string, unknown> }).set)).not.toContain('currency');
    expect(hizmetler[0]).toMatchObject({ islem: 'create', tutarKurus: null });
  });

  it('bizim ödeyip ayrı yansıttığımız kalemde gözlem bitişi period_end olarak yazılmaz', () => {
    const bizAyri = { ...hizmet(1), tur: 'alan_adi', tanimlayici: 'ornek.test', odeyen: 'biz', yansitma: 'ayri', donem_bitis: '2026-12-01' };
    const t: NetlestirmeTaslak = { ...taslak, iliski: 'ic_marka', varliklar: [{
      uye: 'fqdn:ornek.test', dahil: true, mevcutHizmetId: H1,
      hizmet: {
        tur: 'alan_adi', etiket: 'Sunucu', saglayici: 'Hetzner', tanimlayici: 'ornek.test', bitisGun: '2027-03-01', bitisKaynagi: 'rdap',
        hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri', tutarKurus: null, paraBirimi: 'TRY',
      },
    }] };
    const kur = (): ReturnType<typeof changesetHazirla> => changesetHazirla({
      taslak: t, uyeler: [uye], musteriOku: () => musteri(3), hizmetOku: () => bizAyri, simdi: AN,
    });
    expect(kur().istek.services).toEqual([]);
    // Ayrı yansıtmaya şimdi geçen kalemde de vade taşınmaz.
    const t2: NetlestirmeTaslak = { ...t, varliklar: t.varliklar.map((v) => ({ ...v, hizmet: v.hizmet && { ...v.hizmet, etiket: 'Yeni' } })) };
    const ikinci = changesetHazirla({ taslak: t2, uyeler: [uye], musteriOku: () => musteri(3), hizmetOku: () => ({ ...bizAyri, yansitma: 'dogrulanacak' }), simdi: AN });
    expect(ikinci.istek.services).toEqual([{ op: 'update', id: H1, expected_revision: 1, set: { label: 'Yeni', charge_mode: 'ayri' } }]);
  });

  it('kesit v1 (revizyon null) ise yansima_eski hatası verir', () => {
    try {
      changesetHazirla({ taslak, uyeler: [uye], musteriOku: () => musteri(null), hizmetOku: () => hizmet(1), simdi: AN });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(OnizlemeHatasi);
      expect((e as OnizlemeHatasi).kod).toBe('yansima_eski');
    }
  });

  it('müşteri veya yeni müşteride ilişki eksikse taslak_eksik verir', () => {
    const eksik = (t: NetlestirmeTaslak) => {
      try {
        changesetHazirla({ taslak: t, uyeler: [uye], musteriOku: () => musteri(3), hizmetOku: () => hizmet(1), simdi: AN });
        return 'ok';
      } catch (e) {
        return (e as OnizlemeHatasi).kod;
      }
    };
    expect(eksik({ ...taslak, kimin: null })).toBe('taslak_eksik');
    expect(eksik({ ...taslak, kimin: { mod: 'yeni', ad: 'Yeni', sirket: null, slug: 'yeni' }, iliski: null })).toBe('taslak_eksik');
  });
});

describe('köklü bakım satırı', () => {
  it('netleştirme tür ve dönem bitişini yazmaz; Showcase kökten hizalı dönem ister', () => {
    const bakim = { ...hizmet(4), tur: 'bakim', donem_baslangic: '2026-01-05', donem_bitis: '2027-01-05', kok_tarih: '2025-01-05' };
    const varlik = taslak.varliklar[1];
    if (varlik?.hizmet == null) throw new Error('Taslak varlığı eksik');
    const t: NetlestirmeTaslak = { ...taslak, varliklar: [{ ...varlik, hizmet: { ...varlik.hizmet, tur: 'sunucu', bitisGun: '2028-01-05' } }] };
    const cikti = changesetHazirla({ taslak: t, uyeler: [], musteriOku: () => musteri(3), hizmetOku: () => bakim, simdi: AN });
    const set = cikti.istek.services[0]?.op === 'update' ? cikti.istek.services[0].set : undefined;
    expect(set).toBeDefined();
    expect(set).not.toHaveProperty('period_end');
    expect(set).not.toHaveProperty('type');
    const koksuz = changesetHazirla({ taslak: t, uyeler: [], musteriOku: () => musteri(3), hizmetOku: () => ({ ...bakim, kok_tarih: null }), simdi: AN });
    expect(koksuz.istek.services[0]).toMatchObject({ op: 'update', set: { period_end: '2028-01-05', type: 'sunucu' } });
  });
});
