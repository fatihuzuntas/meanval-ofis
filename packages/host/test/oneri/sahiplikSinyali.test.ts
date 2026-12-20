import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { bulutMu, sinyalKartlari, type SinyalGirdisi, type SinyalHizmeti } from '../../src/oneri/sahiplikSinyali.js';
import { dbKur, dns, H1, H2, hizmetEkle, M1, M2, musteriEkle, servisKur } from './ortak.js';

const COOLIFY_IP = '203.0.113.10';
const alanAdi = (id: string, musteriId: string, tanimlayici: string, ek: Partial<SinyalHizmeti> = {}): SinyalHizmeti => ({
  id, musteriId, tur: 'alan_adi', tanimlayici, odeyen: 'musteri', hesapSahibi: 'musteri', revizyon: 2, ...ek,
});

function girdi(ek: Partial<SinyalGirdisi> = {}, a: Record<string, string[]> = {}): SinyalGirdisi {
  return {
    hizmetler: [], baglar: [], kasaFqdnleri: [], coolifyIpleri: new Set([COOLIFY_IP]), uygulamalar: [], adaylar: [],
    dns: (f) => (a[f] === undefined ? null : { a: a[f], cname: null }), ...ek,
  };
}

describe('sahiplik ve bağ sinyalleri (saf)', () => {
  it('kasa fatura FQDN eşleşmesi → payer=biz; v1 kalemde bilgi', () => {
    const kartlar = sinyalKartlari(girdi({ hizmetler: [alanAdi(H1, M1, 'ornek.com')], kasaFqdnleri: ['Ornek.com.'] }));
    expect(kartlar.map((k) => [k.dedupeKey, k.veri])).toEqual([[`sahiplik:${H1}:kasa_fatura:payer_biz`, {
      tur: 'sahiplik_onerisi', sinyal: 'kasa_fatura', eylem: 'showcase_sahiplik', alan: 'payer', oneri: 'biz', mevcut: 'musteri', fqdn: 'ornek.com',
    }]]);
    const v1 = sinyalKartlari(girdi({ hizmetler: [alanAdi(H1, M1, 'ornek.com', { revizyon: null })], kasaFqdnleri: ['ornek.com'] }));
    expect(v1[0]?.veri).toMatchObject({ eylem: 'bilgi' });
    expect(sinyalKartlari(girdi({ hizmetler: [alanAdi(H1, M1, 'ornek.com', { odeyen: 'biz' })], kasaFqdnleri: ['ornek.com'] }))).toEqual([]);
  });

  it('A kaydı Coolify IP\'sinde → sunucu hizmetinde account_owner=biz; bulut grubunda öneri yok, sor', () => {
    const hizmetler = [alanAdi(H1, M1, 'ornek.com'), { ...alanAdi(H2, M1, 'ornek.com'), tur: 'sunucu', tanimlayici: null, hesapSahibi: 'bilinmiyor' as const }];
    expect(sinyalKartlari(girdi({ hizmetler }, { 'ornek.com': [COOLIFY_IP] })).map((k) => k.dedupeKey))
      .toEqual([`sahiplik:${H2}:coolify_ip:account_owner_biz`]);
    const bulut = sinyalKartlari(girdi({ hizmetler }, { 'ornek.com': ['76.76.21.21'] }));
    expect(bulut.map((k) => [k.dedupeKey, k.veri.eylem])).toEqual([[`sahiplik:${H2}:bulut_ip:sor`, 'bilgi']]);
    expect(bulutMu({ a: ['104.16.1.1'], cname: null })).toBe(true);
    expect(bulutMu({ a: ['1.2.3.4'], cname: 'x.cdn.cloudflare.net' })).toBe(true);
    expect(bulutMu({ a: ['1.2.3.4'], cname: null })).toBe(false);
  });

  it('tek IP / iki müşteri: bağ kurulmaz, iki ayrı öneri', () => {
    const g = girdi({
      hizmetler: [alanAdi(H1, M1, 'bir.com'), alanAdi(H2, M2, 'iki.com')], adaylar: ['ortak.com'],
    }, { 'bir.com': ['198.51.100.5'], 'iki.com': ['198.51.100.5'], 'ortak.com': ['198.51.100.5'] });
    expect(sinyalKartlari(g).map((k) => k.dedupeKey).sort()).toEqual([`bag:${M1}:fqdn:ortak.com`, `bag:${M2}:fqdn:ortak.com`]);
  });

  it('Coolify IP\'si paylaşılan IP sinyali sayılmaz', () => {
    const g = girdi({ hizmetler: [alanAdi(H1, M1, 'bir.com')], adaylar: ['baska.com'] },
      { 'bir.com': [COOLIFY_IP], 'baska.com': [COOLIFY_IP] });
    expect(sinyalKartlari(g).filter((k) => k.veri.tur === 'bag_onerisi')).toEqual([]);
  });

  it('alt ad → Coolify uygulama bağı; iki repo / tek iş → iki ayrı repo önerisi; var olan bağ önerilmez', () => {
    const uygulamalar = [
      { panelId: 'main', uuid: 'app1', fqdnler: ['www.bir.com'], repo: 'meanval/site' },
      { panelId: 'main', uuid: 'app2', fqdnler: ['api.bir.com'], repo: 'meanval/api' },
    ];
    const hizmetler = [alanAdi(H1, M1, 'bir.com')];
    expect(sinyalKartlari(girdi({ hizmetler, uygulamalar })).map((k) => k.dedupeKey).sort())
      .toEqual([`bag:${M1}:coolify_uygulama:main:app1`, `bag:${M1}:coolify_uygulama:main:app2`]);
    const baglar = [
      { musteriId: M1, tur: 'coolify_uygulama' as const, deger: 'main:app1', durum: 'onayli' as const },
      { musteriId: M1, tur: 'coolify_uygulama' as const, deger: 'main:app2', durum: 'onayli' as const },
      { musteriId: M1, tur: 'repo' as const, deger: 'meanval/api', durum: 'red' as const },
    ];
    expect(sinyalKartlari(girdi({ hizmetler, uygulamalar, baglar })).map((k) => k.dedupeKey)).toEqual([`bag:${M1}:repo:meanval/site`]);
  });
});

describe('sinyal taraması (servis)', () => {
  let db: Db;
  beforeEach(() => {
    db = dbKur();
    musteriEkle(db, M1);
    hizmetEkle(db, { id: H1, musteri: M1, tanimlayici: 'ornek.com' });
  });
  afterEach(() => { db.kapat(); });

  it('kart açar, girdiler aynıysa iş yapmaz, koşul kalkınca kart gecersiz; bağ kurmaz', () => {
    const k = servisKur(db);
    k.kasa.deger = ['ornek.com'];
    expect(k.servis.sinyalTara()).toBe(true);
    expect(k.servis.sinyalTara()).toBe(false);
    expect(k.servis.liste().acikSayilari).toEqual({ kesif_farki: 0, sahiplik_onerisi: 1, bag_onerisi: 0, yillik_ucret_ihlali: 0, yenileme_taslagi: 0, fiyat: 0, tahsilat: 0, fatura_taslagi: 0, fatura_kesim: 0, ek_is_fiyati: 0, katalog_guncelleme: 0, teklif_taksidi: 0, fatura_toplu_muaf: 0, site_fiyati: 0, kayit_duzeltme: 0, odeme_silme: 0, teklif_duzeltme: 0, proje_taksidi: 0, odeme_odendi: 0 });
    k.kasa.deger = [];
    expect(k.servis.sinyalTara()).toBe(true);
    expect(k.servis.liste({ kapsam: 'kapali' }).kartlar.map((x) => x.durum)).toEqual(['gecersiz']);
    expect(k.bag.hepsi()).toEqual([]);
  });

  it('paylaşılan IP kartları bağ tablosuna yazılmaz', () => {
    musteriEkle(db, M2);
    hizmetEkle(db, { id: H2, musteri: M2, tanimlayici: 'iki.com' });
    const k = servisKur(db);
    k.dnsler.set('ornek.com', dns('ornek.com', ['198.51.100.5']));
    k.dnsler.set('iki.com', dns('iki.com', ['198.51.100.5']));
    k.dnsler.set('ortak.com', dns('ortak.com', ['198.51.100.5']));
    k.adaylar.deger = ['ornek.com', 'iki.com', 'ortak.com'];
    k.servis.sinyalTara();
    expect(k.servis.liste({ tur: 'bag_onerisi' }).kartlar.map((x) => x.musteriId).sort()).toEqual([M1, M2]);
    expect(k.bag.hepsi()).toEqual([]);
  });
});
