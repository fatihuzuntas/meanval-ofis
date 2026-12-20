import { OneriOnizlemeSemasi, SiteFiyatVerisiSemasi } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { SiteIsiServisi } from '../../src/ekis/siteServis.js';
import { faturaGerekliMiKur } from '../../src/fatura/isaret.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import { DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { AnaTaslakIstegiSemasi, TeklifTaslakMakbuzuSemasi, type TeklifTaslakMakbuzu } from '../../src/showcase/teklifYazmaSemasi.js';
import { AN, BASKA, HEDEF, IKI_SAYFA, MUSTERI, fixture, kod, kur, v5Kesit, type EkIsKurulumu } from './ortak.js';

const TEKLIF = '99999999-9999-4999-8999-999999999999';
const ODEME = 'f0000000-0000-4000-8000-000000000001';
const GIRDI = { eylem: 'showcase_ana_teklif', baslik: 'Kurumsal site', tutar: 2_600_000, faturali: true, gecerlilik: '2026-12-31' } as const;
const v6Kesit = () => ShowcaseKesitSemasi.parse(fixture<unknown>('../musteri/fixtures/kesit-ornek-v6.json'));

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

function kartKur(musteriId: string | null = MUSTERI, kesit = v6Kesit()) {
  const x = kur({ kesit });
  k = x;
  const servis = new SiteIsiServisi(x.musteri, x.fiyat, x.oneri, () => AN);
  const r = servis.kartAc({ musteriId, etiket: 'Kurumsal site', backend: 'yok', kaynak: 'form', kalemler: IKI_SAYFA });
  if (r.tur !== 'kart') throw new Error('Site kartı bekleniyordu');
  const oneriId = r.oneriId;
  const { kararRef } = SiteFiyatVerisiSemasi.parse(x.oneri.kart(oneriId).veri);
  const teklifler = new Map<string, TeklifTaslakMakbuzu>();
  const post: typeof fetch = async (_url, init) => {
    const g = AnaTaslakIstegiSemasi.parse(JSON.parse(String(init?.body)));
    const ilk = teklifler.get(g.mutation_key);
    if (ilk !== undefined) return Response.json({ ...ilk, replay: true });
    const m = TeklifTaslakMakbuzuSemasi.parse(fixture<unknown>('../showcase/fixtures/ledger-yazma/proposal-main-yanit-201.json'));
    m.mutation_key = g.mutation_key;
    m.result.customer_id = g.customer_id;
    Object.assign(m.result.proposal, { pricing_ref: g.pricing_ref, total_minor: g.total_minor, currency: g.currency });
    teklifler.set(g.mutation_key, m);
    return Response.json(m, { status: 201 });
  };
  const fetchFn = vi.fn(post);
  const defter = new DefterYazmaIstemcisi({
    ag: new FetchSarmal({ showcaseUrl: HEDEF, fetchFn, cozumleFn: async () => ['192.0.2.1'] }),
    anahtarlar: { oku: () => 'test-token' },
  });
  const uygulayici = new OneriUygulayici({
    db: x.db, servis: x.oneri, defter, fiyat: () => x.yazim, bag: { ekle: vi.fn() }, esitle: vi.fn(),
    yansimaHedefi: () => HEDEF, configOzeti: () => 'cfg-1', saat: () => AN,
  });
  const onizle = (girdi: { musteriId?: string; tutar?: number } = {}) => uygulayici.onizle({ oneriId, girdi: { ...GIRDI, ...girdi } });
  const onayla = (onay = onizle()) => uygulayici.uygula({ oneriId, onayId: onay.onayId ?? '', hash: onay.hash ?? '' });
  return { x, oneriId, kararRef, karar: () => servis.depo.al(kararRef), teklifler, post, fetchFn, uygulayici, onizle, onayla };
}

describe('site kartından Showcase ana teklifi', () => {
  it('açık ana taslak sayısını gösterir ve tek POST ile site kararını taslağa bağlar', async () => {
    const t = kartKur();
    t.x.db.run("UPDATE teklif_yansima SET durum = 'taslak' WHERE id = ?", TEKLIF);
    const o = OneriOnizlemeSemasi.parse(t.onizle());
    expect(o).toMatchObject({ beklenenRevizyon: 3, degisiklik: { eylem: 'showcase_ana_teklif' } });
    expect(o.degisiklik.alanlar).toContainEqual({ alan: 'acik_ana_taslak_adedi', onceki: null, yeni: '1' });
    expect(t.x.db.get('SELECT kind, summary FROM approval WHERE id = ?', o.onayId)).toEqual({
      kind: 'dis_eylem', summary: 'Showcase ana teklif taslağı',
    });
    expect(t.fetchFn).toHaveBeenCalledTimes(0);
    await expect(t.onayla(o)).resolves.toMatchObject({ kart: { durum: 'uygulandi' } });
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
    expect(t.teklifler.size).toBe(1);
    const [url, init] = t.fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${HEDEF}/api/office/v1/ledger/proposals`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      mutation_key: t.x.oneri.satir(t.oneriId)?.mutation_key, customer_id: MUSTERI, customer_expected_revision: 3,
      kind: 'ana', parent_proposal_id: null, title: GIRDI.baslik, description_html: null, sections: [{ title: 'Yeni sayfa × 2' }],
      total_minor: GIRDI.tutar, currency: 'TRY', valid_until: GIRDI.gecerlilik, pricing_ref: t.kararRef,
    });
    expect(t.karar()).toMatchObject({ durum: 'teklif_yazildi', teklifId: TEKLIF, onaylananKurus: GIRDI.tutar, faturali: true });
  });

  it('müşterisiz kart seçim ister; seçilen müşteri kart ve karara ancak teklif yazılınca bağlanır', async () => {
    const t = kartKur(null);
    expect(await kod(() => t.onizle())).toBe('girdi_gecersiz');
    expect(t.fetchFn).toHaveBeenCalledTimes(0);
    const o = t.onizle({ musteriId: MUSTERI });
    expect(o.degisiklik.alanlar).toContainEqual({ alan: 'musteri_adi', onceki: null, yeni: 'Ornek Musteri' });
    expect(t.karar()?.musteriId).toBeNull();
    expect(t.x.oneri.kart(t.oneriId).musteriId).toBeNull();
    t.fetchFn.mockImplementationOnce((...p) => {
      expect(t.x.oneri.kart(t.oneriId)).toMatchObject({ musteriId: null, varlik: 'Kurumsal site', durum: 'uygulaniyor' });
      expect(t.karar()).toMatchObject({ musteriId: null, durum: 'onaylandi', teklifId: null });
      return t.post(...p);
    });
    await expect(t.onayla(o)).resolves.toMatchObject({ kart: { durum: 'uygulandi', musteriId: MUSTERI, varlik: 'Ornek Musteri · Kurumsal site' } });
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
    expect(t.karar()).toMatchObject({ musteriId: MUSTERI, teklifId: TEKLIF, durum: 'teklif_yazildi' });
  });

  it('v5 kesitinde ana teklif yansima_eski olur, yerel site onayı çalışır', async () => {
    const t = kartKur(MUSTERI, v5Kesit());
    expect(await kod(() => t.onizle())).toBe('yansima_eski');
    const o = t.uygulayici.onizle({ oneriId: t.oneriId, girdi: { eylem: 'site_fiyat_onayi', tutar: GIRDI.tutar, faturali: true } });
    await expect(t.onayla(o)).resolves.toMatchObject({ kart: { durum: 'uygulandi' } });
    expect(await kod(() => t.onizle())).toBe('oneri_kapali');
    expect(t.fetchFn).toHaveBeenCalledTimes(0);
  });

  it('bayat v6 yansıması ve karttaki müşteriden farklı seçim yazıma çıkmaz', async () => {
    const t = kartKur();
    const hazirMi = vi.spyOn(t.x.fiyat, 'hazirMi').mockReturnValue(false);
    expect(await kod(() => t.onizle())).toBe('yansima_eski');
    hazirMi.mockRestore();
    expect(await kod(() => t.onizle({ musteriId: BASKA }))).toBe('girdi_gecersiz');
    const onay = t.onizle({ musteriId: MUSTERI });
    t.x.db.run('UPDATE musteri_yansima SET revizyon = revizyon + 1 WHERE id = ?', MUSTERI);
    expect(await kod(t.onayla(onay))).toBe('onizleme_bayat');
    expect(t.karar()?.durum).toBe('oneri');
    expect(t.fetchFn).toHaveBeenCalledTimes(0);
  });

  it.each(['arsiv_at', 'silindi_at'] as const)('seçilen müşteri %s doluysa önizleme bayattır', async (alan) => {
    const t = kartKur(null);
    t.x.db.run(`UPDATE musteri_yansima SET ${alan} = ? WHERE id = ?`, AN, MUSTERI);
    expect(await kod(() => t.onizle({ musteriId: MUSTERI }))).toBe('onizleme_bayat');
    expect(t.fetchFn).toHaveBeenCalledTimes(0);
  });

  it.each(['yeniden_onay', 'ret'] as const)('kesin ret sonrası açık kartta %s çalışır', async (eylem) => {
    const t = kartKur();
    t.fetchFn.mockResolvedValueOnce(Response.json(fixture<unknown>('../showcase/fixtures/ledger-yazma/hata-409-pricing-ref.json'), { status: 409 }));
    await expect(t.onayla()).resolves.toMatchObject({ kart: { durum: 'acik', hata: 'pricing_ref_conflict' } });
    expect(t.karar()).toMatchObject({ durum: 'onaylandi', teklifId: null });
    const o = t.onizle({ tutar: GIRDI.tutar + 100 });
    if (eylem === 'yeniden_onay') {
      await expect(t.onayla(o)).resolves.toMatchObject({ kart: { durum: 'uygulandi' } });
      expect(t.fetchFn).toHaveBeenCalledTimes(2);
      expect(t.karar()).toMatchObject({ durum: 'teklif_yazildi', onaylananKurus: GIRDI.tutar + 100, teklifId: TEKLIF });
    } else {
      t.x.oneri.reddet({ oneriId: t.oneriId });
      expect(t.fetchFn).toHaveBeenCalledTimes(1);
      expect(t.karar()).toMatchObject({ durum: 'reddedildi', teklifId: null });
    }
  });

  it('yanıt kaybında makbuzAl aynı gövde ve anahtarla ilk teklifin makbuzunu alır', async () => {
    const t = kartKur();
    t.fetchFn.mockImplementationOnce(async (...p) => {
      await t.post(...p);
      throw new TypeError('Yanıt kayboldu');
    });
    await expect(t.onayla()).resolves.toMatchObject({ kart: { durum: 'uygulaniyor', bekleyenMakbuz: true } });
    expect(t.karar()).toMatchObject({ durum: 'onaylandi', teklifId: null });
    t.x.db.run('UPDATE musteri_yansima SET revizyon = revizyon + 1 WHERE id = ?', MUSTERI);
    await expect(t.uygulayici.makbuzAl({ oneriId: t.oneriId })).resolves.toMatchObject({ kart: { durum: 'uygulandi', bekleyenMakbuz: false } });
    expect(t.fetchFn).toHaveBeenCalledTimes(2);
    expect(t.fetchFn.mock.calls[1]?.[1]?.body).toBe(t.fetchFn.mock.calls[0]?.[1]?.body);
    expect(t.teklifler.size).toBe(1);
    expect(t.karar()).toMatchObject({ durum: 'teklif_yazildi', teklifId: TEKLIF });
  });

  it('v6 eşitlemesi kayıp makbuzun teklifini bağlar ve aynı koşullardaki kabulü veya reddi işler', async () => {
    const t = kartKur();
    t.fetchFn.mockImplementationOnce(async (...p) => {
      await t.post(...p);
      throw new TypeError('Yanıt kayboldu');
    });
    await t.onayla();
    t.x.db.run('UPDATE teklif_yansima SET fiyat_ref = ?, toplam_kurus = ?, para_birimi = ? WHERE id = ?',
      t.kararRef, GIRDI.tutar, 'TRY', TEKLIF);
    t.x.db.run('UPDATE yansima_durumu SET kesit_surumu = 5');
    t.x.tarama.esitlemeSonrasi();
    expect(t.karar()).toMatchObject({ durum: 'onaylandi', teklifId: null, musteriSonucu: null });
    t.x.db.run('UPDATE yansima_durumu SET kesit_surumu = 6');
    expect(t.x.tarama.esitlemeSonrasi()).toBe(true);
    expect(t.karar()).toMatchObject({ durum: 'teklif_yazildi', teklifId: TEKLIF, musteriSonucu: 'kabul', sonucAt: AN });
    // Koşulu değişmiş kabul yazılmaz; ret her durumda yazılır (ek iş kuralı).
    t.x.db.run("UPDATE teklif_yansima SET toplam_kurus = toplam_kurus + 1 WHERE id = ?", TEKLIF);
    expect(t.x.tarama.esitlemeSonrasi()).toBe(true);
    expect(t.karar()).toMatchObject({ musteriSonucu: null, sonucAt: null });
    t.x.db.run("UPDATE teklif_yansima SET durum = 'red', para_birimi = 'EUR' WHERE id = ?", TEKLIF);
    expect(t.x.tarama.esitlemeSonrasi(AN + 1)).toBe(true);
    expect(t.karar()).toMatchObject({ musteriSonucu: 'red', sonucAt: AN + 1 });
    expect(t.x.tarama.esitlemeSonrasi(AN + 2)).toBe(false);
  });

  it('faturalı site kararının alacağı gerekli sayılır, elle işaret önceliklidir', async () => {
    const t = kartKur();
    await t.onayla();
    expect(faturaGerekliMiKur(t.x.db)(ODEME)).toBe(false);
    t.x.db.run('UPDATE teklif_yansima SET fiyat_ref = ? WHERE id = ?', t.kararRef, TEKLIF);
    expect(faturaGerekliMiKur(t.x.db)(ODEME)).toBe(true);
    t.x.db.run('INSERT INTO odeme_yerel(odeme_id, fatura_gerekli, guncelleme_at) VALUES (?, 0, ?)', ODEME, AN);
    expect(faturaGerekliMiKur(t.x.db)(ODEME)).toBe(false);
  });

  it.each([
    ['revision_conflict', 'onizleme_bayat'], ['customer_archived', 'customer_archived'],
  ] as const)('müşterisiz kartta kesin ret (%s) seçimi kilitlemez; başka müşteri ya da yerel onay seçilebilir', async (hataKodu, kartHatasi) => {
    const t = kartKur(null);
    t.x.db.run('UPDATE musteri_yansima SET arsiv_at = NULL WHERE id = ?', BASKA);
    const govde = { ...fixture<object>('../showcase/fixtures/ledger-yazma/hata-409-revision.json'), code: hataKodu };
    t.fetchFn.mockResolvedValueOnce(Response.json(govde, { status: 409 }));
    await t.onayla(t.onizle({ musteriId: MUSTERI })).catch(() => null);
    expect(t.x.oneri.kart(t.oneriId)).toMatchObject({ durum: 'acik', hata: kartHatasi, musteriId: null, varlik: 'Kurumsal site' });
    expect(t.karar()).toMatchObject({ musteriId: null, durum: 'onaylandi', teklifId: null });
    t.x.db.run('UPDATE musteri_yansima SET arsiv_at = ? WHERE id = ?', AN, MUSTERI);
    const o = t.onizle({ musteriId: BASKA });
    expect(o.degisiklik.alanlar).toContainEqual({ alan: 'musteri_adi', onceki: null, yeni: 'Ic Marka · Ornek AS' });
    const yerel = t.uygulayici.onizle({ oneriId: t.oneriId, girdi: { eylem: 'site_fiyat_onayi', tutar: GIRDI.tutar, faturali: false } });
    await expect(t.onayla(yerel)).resolves.toMatchObject({ kart: { durum: 'uygulandi' } });
    expect(t.karar()).toMatchObject({ musteriId: null, durum: 'onaylandi', onaylananKurus: GIRDI.tutar, faturali: false });
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
  });

  it('pricing_ref_conflict sonrası eşitleme Showcase teklifini bağlar, bedeli ona hizalar ve açık kartı kapatır', async () => {
    const t = kartKur();
    t.fetchFn.mockResolvedValueOnce(Response.json(fixture<unknown>('../showcase/fixtures/ledger-yazma/hata-409-pricing-ref.json'), { status: 409 }));
    await t.onayla(t.onizle({ tutar: 2_000_000 }));
    expect(t.x.oneri.kart(t.oneriId).durum).toBe('acik');
    t.x.db.run("UPDATE teklif_yansima SET fiyat_ref = ?, toplam_kurus = ?, para_birimi = 'TRY', durum = 'kabul' WHERE id = ?",
      t.kararRef, 1_000_000, TEKLIF);
    expect(t.x.tarama.esitlemeSonrasi()).toBe(true);
    expect(t.karar()).toMatchObject({ durum: 'teklif_yazildi', teklifId: TEKLIF, onaylananKurus: 1_000_000, musteriSonucu: 'kabul' });
    expect(t.x.oneri.kart(t.oneriId).durum).toBe('gecersiz');
  });

  it('ana teklifte geçmiş geçerlilik reddedilir', async () => {
    const t = kartKur();
    expect(await kod(() => t.uygulayici.onizle({ oneriId: t.oneriId, girdi: { ...GIRDI, gecerlilik: '2026-11-24' } }))).toBe('girdi_gecersiz');
  });
});
