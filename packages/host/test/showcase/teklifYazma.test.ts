import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { SHOWCASE_DEFTER_YAZMA_ANAHTARI } from '../../src/showcase/anahtar.js';
import { DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import { DefterHatasiSemasi } from '../../src/showcase/defterYazmaSemasi.js';
import {
  AnaTaslakIstegiSemasi, EkIsTaslakIstegiSemasi, TeklifGuncelleIstegiSemasi, TeklifGuncelleMakbuzuSemasi, TeklifTaksitIstegiSemasi, TeklifTaksitMakbuzuSemasi, TeklifTaslakBirlesimSemasi,
  TeklifTaslakMakbuzuSemasi, type AnaTaslakIstegi, type TeklifTaksitIstegi, type TeklifTaslakIstegi,
} from '../../src/showcase/teklifYazmaSemasi.js';

const HEDEF = 'https://showcase.example';
const TOKEN = 'defter-yazma-token-gizli-123';
// Ortak fixture kimlikleri (Showcase esas): ana kabul teklifi 6666, ek iş taslağı 006e.
const ANA = '66666666-6666-4666-8666-666666666666';
const EK = '00000000-0000-4000-8000-00000000006e';
const MUSTERI = '11111111-1111-4111-8111-111111111111';
/** Ortak taksit fixture'ı ana teklif içindir; beklenen müşteri ve tür onayda sabitlenir. */
const BEKLENEN = { musteriId: MUSTERI, tur: 'ana' } as const;
const oku = (ad: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/ledger-yazma/${ad}.json`, import.meta.url), 'utf8')) as unknown;

function kur(yanitlar: Response[]) {
  const fetchFn = vi.fn<typeof fetch>();
  for (const y of yanitlar) fetchFn.mockResolvedValueOnce(y);
  const anahtarlar = { oku: (ad: string) => (ad === SHOWCASE_DEFTER_YAZMA_ANAHTARI ? TOKEN : null) };
  return { istemci: new DefterYazmaIstemcisi({ ag: new FetchSarmal({ showcaseUrl: HEDEF, fetchFn }), anahtarlar }), fetchFn };
}

const taslak = () => oku('proposal-draft-istek') as TeklifTaslakIstegi;
const taksit = () => oku('installments-istek') as TeklifTaksitIstegi;
const anaTaslak = () => oku('proposal-main-istek') as AnaTaslakIstegi;
// Ortak fixture (kesit v6): site kararından ana teklif 9999.
const ANA_SK = '99999999-9999-4999-8999-999999999999';
type Makbuz = { result: { proposal: Record<string, unknown>; payments?: Record<string, unknown>[] } };

describe('Showcase teklif yazma (SÖZLEŞME-P)', () => {
  it('ortak fixture\'lar şemalardan geçer; durum, yayın ve biçimsiz fiyat bağı reddedilir', () => {
    expect(EkIsTaslakIstegiSemasi.safeParse(taslak()).success).toBe(true);
    expect(TeklifTaslakMakbuzuSemasi.safeParse(oku('proposal-draft-yanit-201')).success).toBe(true);
    expect(TeklifTaslakMakbuzuSemasi.safeParse(oku('proposal-draft-yanit-200-tekrar')).success).toBe(true);
    expect(TeklifTaksitIstegiSemasi.safeParse(taksit()).success).toBe(true);
    expect(TeklifTaksitMakbuzuSemasi.safeParse(oku('installments-yanit-201')).success).toBe(true);
    expect(TeklifTaksitMakbuzuSemasi.safeParse(oku('installments-yanit-200-tekrar')).success).toBe(true);
    for (const ad of ['hata-409-proposal-not-accepted', 'hata-409-proposal-installments-exist', 'hata-409-pricing-ref',
      'hata-422-installment-total']) expect(DefterHatasiSemasi.safeParse(oku(ad)).success).toBe(true);
    for (const fazla of [{ status: 'taslak' }, { publish: true }, { kind: 'ana' }, { pricing_ref: 'fk-12' }, { total_minor: 0 }, { title: '   ' },
      { sections: [{ title: ' ' }] }]) {
      expect(EkIsTaslakIstegiSemasi.safeParse({ ...taslak(), ...fazla }).success).toBe(false);
    }
    const g = taksit();
    expect(TeklifTaksitIstegiSemasi.safeParse({ ...g, installments: [...g.installments, g.installments[0]], total_minor: 9000000 }).success)
      .toBe(false);
    expect(TeklifTaksitIstegiSemasi.safeParse({ ...g, total_minor: g.total_minor + 1 }).success).toBe(false);
    expect(TeklifTaksitIstegiSemasi.safeParse({ ...g, installments: [] }).success).toBe(false);
  });

  it('taslak: yol, gövde, ilk yazım ve tekrar; farklı fiyat bağlı makbuz belirsiz', async () => {
    const baska = oku('proposal-draft-yanit-201') as Makbuz;
    baska.result.proposal['pricing_ref'] = 'fk-ffffffffffffffffffffffffffffffff';
    const { istemci, fetchFn } = kur([
      Response.json(oku('proposal-draft-yanit-201'), { status: 201 }),
      Response.json(oku('proposal-draft-yanit-200-tekrar'), { status: 200 }),
      Response.json(baska, { status: 201 }),
    ]);
    await expect(istemci.teklifTaslak(taslak(), () => true)).resolves.toMatchObject({
      ok: true, veri: { replay: false, result: { proposal: { id: EK, status: 'taslak' } } },
    });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${HEDEF}/api/office/v1/ledger/proposals`);
    expect(init).toMatchObject({ method: 'POST' });
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init?.body))).toEqual(oku('proposal-draft-istek'));
    await expect(istemci.teklifTaslak(taslak(), () => true)).resolves.toMatchObject({ ok: true, veri: { replay: true } });
    await expect(istemci.teklifTaslak(taslak(), () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it.each([
    ['parent_proposal_id', null],
    ['total_minor', 125051],
    ['currency', 'USD'],
  ] as const)('taslak makbuzunda farklı %s belirsiz sayılır', async (alan, deger) => {
    const m = oku('proposal-draft-yanit-201') as Makbuz;
    m.result.proposal[alan] = deger;
    const { istemci } = kur([Response.json(m, { status: 201 })]);
    await expect(istemci.teklifTaslak(taslak(), () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it('taksit: yol, ilk yazım ve tekrar; anahtar, tutar ya da vade farkı belirsiz', async () => {
    const vade = oku('installments-yanit-201') as Makbuz;
    const ilk = vade.result.payments?.[0];
    if (ilk) ilk['due_date'] = '2026-03-01';
    const anahtar = oku('installments-yanit-201') as Makbuz;
    const ikinci = anahtar.result.payments?.[1];
    if (ikinci) ikinci['key'] = 'kapanis';
    const { istemci, fetchFn } = kur([
      Response.json(oku('installments-yanit-201'), { status: 201 }),
      Response.json(oku('installments-yanit-200-tekrar'), { status: 200 }),
      Response.json(vade, { status: 201 }),
      Response.json(anahtar, { status: 201 }),
    ]);
    await expect(istemci.teklifTaksit(ANA, taksit(), () => true, BEKLENEN)).resolves.toMatchObject({
      ok: true, veri: { replay: false, result: { proposal: { id: ANA, status: 'kabul' } } },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${HEDEF}/api/office/v1/ledger/proposals/${ANA}/installments`);
    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).toEqual(oku('installments-istek'));
    await expect(istemci.teklifTaksit(ANA, taksit(), () => true, BEKLENEN)).resolves.toMatchObject({ ok: true, veri: { replay: true } });
    await expect(istemci.teklifTaksit(ANA, taksit(), () => true, BEKLENEN)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz' });
    await expect(istemci.teklifTaksit(ANA, taksit(), () => true, BEKLENEN)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz' });
  });

  it.each([
    ['başka müşteri', { musteriId: '22222222-2222-4222-8222-222222222222', tur: 'ana' }],
    ['başka teklif türü', { musteriId: MUSTERI, tur: 'ek_is' }],
  ] as const)('taksit makbuzunda %s gecersiz_makbuz (belirsiz) olur', async (_ad, beklenen) => {
    const { istemci } = kur([Response.json(oku('installments-yanit-201'), { status: 201 })]);
    await expect(istemci.teklifTaksit(ANA, taksit(), () => true, beklenen))
      .resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it('başka teklifin makbuzu kabul edilmez', async () => {
    const { istemci } = kur([Response.json(oku('installments-yanit-201'), { status: 201 })]);
    await expect(istemci.teklifTaksit(EK, taksit(), () => true, BEKLENEN)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz' });
  });

  it.each([
    ['hata-409-proposal-not-accepted', 409, 'proposal_not_accepted', { current_status: 'taslak' }],
    ['hata-409-proposal-installments-exist', 409, 'proposal_installments_exist', { proposal_id: ANA }],
    ['hata-409-pricing-ref', 409, 'pricing_ref_conflict', { proposal_id: EK }],
    ['hata-422-installment-total', 422, 'installment_total_mismatch', undefined],
  ] as const)('%s kesin ret; yalnız izinli ayrıntı geçer', async (dosya, durum, kod, ayrinti) => {
    const govde = { ...(oku(dosya) as { details?: Record<string, string> }) };
    govde.details = { ...govde.details, title: 'Ornek Musteri sayfasi', total_minor: '125050' };
    const { istemci } = kur([Response.json(govde, { status: durum })]);
    const sonuc = await istemci.teklifTaksit(ANA, taksit(), () => true, BEKLENEN);
    expect(sonuc).toMatchObject({ ok: false, kod, httpDurum: durum, belirsiz: false, erisimYok: false });
    expect(sonuc.ok ? undefined : sonuc.ayrinti).toEqual(ayrinti);
  });

  it('teklif revizyon çakışması ayrıntısı ve biçimsiz durum süzülür', async () => {
    const { istemci } = kur([
      Response.json({ code: 'revision_conflict', details: { entity: 'proposal', id: ANA, current_revision: '3' } }, { status: 409 }),
      Response.json({ code: 'proposal_not_accepted', details: { current_status: 'Ornek Musteri' } }, { status: 409 }),
    ]);
    expect(await istemci.teklifTaksit(ANA, taksit(), () => true, BEKLENEN)).toMatchObject({
      kod: 'revision_conflict', ayrinti: { entity: 'proposal', id: ANA, current_revision: '3' },
    });
    const ikinci = await istemci.teklifTaksit(ANA, taksit(), () => true, BEKLENEN);
    expect(ikinci).toMatchObject({ kod: 'proposal_not_accepted' });
    expect(ikinci.ok ? null : ikinci.ayrinti).toBeUndefined();
  });

  it('geçersiz yol kimliği, uyuşmayan toplam ve bayat önizleme ağa çıkmaz', async () => {
    const { istemci, fetchFn } = kur([]);
    await expect(istemci.teklifTaksit('YANLIS', taksit(), () => true, BEKLENEN)).resolves.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(istemci.teklifTaksit(ANA, { ...taksit(), total_minor: 1 }, () => true, BEKLENEN)).resolves.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(istemci.teklifTaslak({ ...taslak(), pricing_ref: 'fk-1' }, () => true)).resolves.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(istemci.teklifTaslak(taslak(), () => false)).resolves.toMatchObject({ kod: 'onizleme_bayat' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('ana teklif (v6): ortak fixture\'lar geçer; üst teklif, `fk-` bağı ve ek işte `sk-` reddedilir', () => {
    expect(AnaTaslakIstegiSemasi.safeParse(anaTaslak()).success).toBe(true);
    expect(TeklifTaslakBirlesimSemasi.safeParse(anaTaslak()).success).toBe(true);
    expect(TeklifTaslakBirlesimSemasi.safeParse(taslak()).success).toBe(true);
    expect(TeklifTaslakMakbuzuSemasi.safeParse(oku('proposal-main-yanit-201')).success).toBe(true);
    for (const bozuk of [{ parent_proposal_id: ANA }, { pricing_ref: 'fk-0123456789abcdef0123456789abcdef' }, { pricing_ref: 'sk-1' },
      { kind: 'bakim' }]) {
      expect(TeklifTaslakBirlesimSemasi.safeParse({ ...anaTaslak(), ...bozuk }).success).toBe(false);
    }
    expect(TeklifTaslakBirlesimSemasi.safeParse({ ...taslak(), pricing_ref: 'sk-fedcba9876543210fedcba9876543210' }).success).toBe(false);
    expect(EkIsTaslakIstegiSemasi.safeParse(anaTaslak()).success).toBe(false);
  });

  it('ana teklif taslağı: aynı P1 yolu ve gövde; ek iş makbuzu ya da başka bağ belirsiz', async () => {
    const ekIs = oku('proposal-main-yanit-201') as Makbuz;
    ekIs.result.proposal['kind'] = 'ek_is';
    const baska = oku('proposal-main-yanit-201') as Makbuz;
    baska.result.proposal['pricing_ref'] = 'sk-ffffffffffffffffffffffffffffffff';
    const { istemci, fetchFn } = kur([
      Response.json(oku('proposal-main-yanit-201'), { status: 201 }),
      Response.json(ekIs, { status: 201 }),
      Response.json(baska, { status: 201 }),
    ]);
    const g: TeklifTaslakIstegi = anaTaslak();
    await expect(istemci.teklifTaslak(g, () => true)).resolves.toMatchObject({
      ok: true, veri: { replay: false, result: { proposal: { id: ANA_SK, kind: 'ana', parent_proposal_id: null } } },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${HEDEF}/api/office/v1/ledger/proposals`);
    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).toEqual(oku('proposal-main-istek'));
    await expect(istemci.teklifTaslak(g, () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
    await expect(istemci.teklifTaslak(g, () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });
});

describe('Showcase teklif güncelleme', () => {
  const g = () => TeklifGuncelleIstegiSemasi.parse(oku('proposal-update-istek'));

  it('fixture\'lar geçer; boş set, sıfır bedel ve başlık reddedilir', () => {
    expect(TeklifGuncelleMakbuzuSemasi.safeParse(oku('proposal-update-yanit-201')).success).toBe(true);
    for (const set of [{}, { total_minor: 0 }, { title: 'Yeni' }, { status: 'iptal' }, { currency: 'GBP' }]) {
      expect(TeklifGuncelleIstegiSemasi.safeParse({ ...g(), set }).success).toBe(false);
    }
    expect(TeklifGuncelleIstegiSemasi.safeParse({ ...g(), set: { valid_until: null } }).success).toBe(true);
  });

  it('yol, gövde ve yankı; farklı alan, müşteri ya da kabulsüz etkinleşme belirsiz', async () => {
    const bozuklar: ((m: Makbuz & { result: { customer: Record<string, unknown> } }) => void)[] = [
      (m) => { m.result.proposal['total_minor'] = 1; },
      (m) => { m.result.proposal['valid_until'] = null; },
      (m) => { m.result.customer['id'] = EK; },
    ];
    const yanitlar = bozuklar.map((boz) => {
      const m = oku('proposal-update-yanit-201') as Makbuz & { result: { customer: Record<string, unknown> } };
      boz(m);
      return Response.json(m, { status: 201 });
    });
    const { istemci, fetchFn } = kur([Response.json(oku('proposal-update-yanit-201'), { status: 201 }), ...yanitlar,
      Response.json(oku('proposal-update-yanit-201'), { status: 201 })]);
    await expect(istemci.teklifGuncelle(ANA, g(), () => true, MUSTERI)).resolves.toMatchObject({
      ok: true, veri: { result: { customer: { activated: true }, proposal: { status: 'kabul', previous_status: 'gonderildi' } } },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${HEDEF}/api/office/v1/ledger/proposals/${ANA}`);
    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).toEqual(oku('proposal-update-istek'));
    for (let i = 0; i < bozuklar.length; i++) {
      await expect(istemci.teklifGuncelle(ANA, g(), () => true, MUSTERI)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz' });
    }
    const durumsuz = { ...g(), set: { total_minor: 6500000 } };
    const m = oku('proposal-update-yanit-201') as Makbuz;
    expect(m.result.proposal['status']).toBe('kabul');
    await expect(istemci.teklifGuncelle(ANA, durumsuz, () => true, MUSTERI)).resolves.toMatchObject({ ok: true });
  });

  it('bağlı alacak hatası kesin ret', async () => {
    const { istemci } = kur([Response.json(oku('hata-409-proposal-installments-exist'), { status: 409 })]);
    await expect(istemci.teklifGuncelle(ANA, g(), () => true, MUSTERI)).resolves.toMatchObject({
      ok: false, kod: 'proposal_installments_exist', belirsiz: false,
    });
  });
});
