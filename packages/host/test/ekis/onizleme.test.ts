import { EkIsFiyatVerisiSemasi, type OneriGirdisi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { ANA, fixture, IKI_SAYFA, kod, kur, MUSTERI, type EkIsKurulumu } from './ortak.js';

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

function kartAc(x: EkIsKurulumu) {
  const r = x.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: ANA, kaynak: 'model', kalemler: IKI_SAYFA, acil: false });
  if (r.tur !== 'kart') throw new Error('kart bekleniyordu');
  const veri = EkIsFiyatVerisiSemasi.parse(x.oneri.kart(r.oneriId).veri);
  return { id: r.oneriId, veri };
}

const girdi = (tutar: number, etiket: 'kapsam_genis' | null = null, gecerlilik = '2026-12-31'): OneriGirdisi =>
  ({ eylem: 'showcase_ek_is_teklifi', tutar, etiket, baslik: 'Ek sayfalar', gecerlilik });

function makbuz(govde: { customer_id: string; parent_proposal_id: string | null; total_minor: number; pricing_ref: string }) {
  const m = fixture<{ result: { proposal: Record<string, unknown> } }>('../showcase/fixtures/ledger-yazma/proposal-draft-yanit-201.json');
  Object.assign(m.result.proposal, { parent_proposal_id: govde.parent_proposal_id, total_minor: govde.total_minor, pricing_ref: govde.pricing_ref });
  return m;
}

describe('ek iş fiyat kartı → P1', () => {
  it('önerilen bedelde etiket boş, düzeltmede zorunlu; geçmiş geçerlilik reddedilir', async () => {
    k = kur();
    const x = k;
    const { id, veri } = kartAc(x);
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: girdi(veri.onerilenKurus, 'kapsam_genis') }))).toBe('girdi_gecersiz');
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: girdi(900_000) }))).toBe('girdi_gecersiz');
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: girdi(veri.onerilenKurus, null, '2026-01-01') })))
      .toBe('girdi_gecersiz');
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id }))).toBe('girdi_gecersiz');
  });

  it('onaylı yazım: karar onaylandı, tek P1 (şablon metin, birim fiyat yok), makbuzla teklif bağı', async () => {
    k = kur();
    const { id, veri } = kartAc(k);
    // Kart ve onay diyaloğu teklifin yazılacağı müşteriyi gösterir.
    expect(k.oneri.kart(id).varlik).toBe(k.db.get<{ ad: string }>('SELECT ad FROM musteri_yansima WHERE id = ?', MUSTERI)?.ad);
    const o = k.uygulayici.onizle({ oneriId: id, girdi: girdi(900_000, 'kapsam_genis') });
    expect(o).toMatchObject({ beklenenRevizyon: 3, degisiklik: { eylem: 'showcase_ek_is_teklifi', hizmetId: null } });
    expect(k.db.get('SELECT kind, action_type FROM approval WHERE id = ?', o.onayId ?? '')).toEqual({ kind: 'dis_eylem', action_type: 'db.canli' });
    k.yanitlar.push({ ok: true, veri: makbuz({ customer_id: MUSTERI, parent_proposal_id: ANA, total_minor: 900_000, pricing_ref: veri.kararRef }) });
    const { kart } = await k.uygulayici.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart.durum).toBe('uygulandi');
    expect(k.teklifTaslak).toHaveBeenCalledTimes(1);
    const [govde] = k.teklifTaslak.mock.calls[0] ?? [];
    expect(govde).toMatchObject({
      customer_id: MUSTERI, customer_expected_revision: 3, kind: 'ek_is', parent_proposal_id: ANA, title: 'Ek sayfalar',
      description_html: null, sections: [{ title: 'Yeni sayfa × 2' }], total_minor: 900_000, currency: 'TRY',
      valid_until: '2026-12-31', pricing_ref: veri.kararRef,
    });
    expect(JSON.stringify(govde)).not.toContain('400000');
    expect(k.fiyat.depo.karar(veri.kararRef)).toMatchObject({
      durum: 'teklif_yazildi', onaylananKurus: 900_000, duzeltmeEtiketi: 'kapsam_genis', teklifId: '00000000-0000-4000-8000-00000000006e',
    });
  });

  it('kesin ret kartı yeniden önizlenebilir bırakır; ret kararı kapatır', async () => {
    k = kur();
    const { id, veri } = kartAc(k);
    const o = k.uygulayici.onizle({ oneriId: id, girdi: girdi(veri.onerilenKurus) });
    k.yanitlar.push({ ok: false, kod: 'parent_not_accepted', httpDurum: 409, belirsiz: false, erisimYok: false });
    const { kart } = await k.uygulayici.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart).toMatchObject({ durum: 'acik', hata: 'parent_not_accepted' });
    expect(k.fiyat.depo.karar(veri.kararRef)?.durum).toBe('onaylandi');
    const yeniden = k.uygulayici.onizle({ oneriId: id, girdi: girdi(veri.onerilenKurus) });
    expect(yeniden.hash).toBe(o.hash);
    k.oneri.reddet({ oneriId: id });
    expect(k.fiyat.depo.karar(veri.kararRef)).toMatchObject({ durum: 'reddedildi' });
  });

  it('yansıma v5 değilse önizleme yansima_eski', async () => {
    k = kur();
    const x = k;
    const { id, veri } = kartAc(x);
    x.db.run('UPDATE yansima_durumu SET kesit_surumu = 4');
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: girdi(veri.onerilenKurus) }))).toBe('yansima_eski');
  });

  it('makbuzu beklenen iş için aynı girdi ikinci karar ve kart açmaz', async () => {
    k = kur();
    const { id, veri } = kartAc(k);
    const o = k.uygulayici.onizle({ oneriId: id, girdi: girdi(veri.onerilenKurus) });
    k.yanitlar.push({ ok: false, kod: 'ag_hatasi', belirsiz: true, erisimYok: true });
    const { kart } = await k.uygulayici.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart).toMatchObject({ durum: 'uygulaniyor', bekleyenMakbuz: true });
    expect(kartAc(k).id).toBe(id);
    expect(k.db.get('SELECT COUNT(*) AS n FROM fiyat_karari')).toEqual({ n: 1 });
  });

  it('üst teklif kabulünü kaybederse ya da müşteri arşive girerse önizleme bayat', async () => {
    k = kur();
    const x = k;
    const { id, veri } = kartAc(x);
    x.db.run("UPDATE teklif_yansima SET durum = 'gonderildi' WHERE id = ?", ANA);
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: girdi(veri.onerilenKurus) }))).toBe('onizleme_bayat');
    x.db.run("UPDATE teklif_yansima SET durum = 'kabul' WHERE id = ?", ANA);
    x.db.run('UPDATE musteri_yansima SET arsiv_at = 1 WHERE id = ?', MUSTERI);
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: girdi(veri.onerilenKurus) }))).toBe('onizleme_bayat');
  });
});
