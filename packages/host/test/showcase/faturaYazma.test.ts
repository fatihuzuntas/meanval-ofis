import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { SHOWCASE_DEFTER_YAZMA_ANAHTARI } from '../../src/showcase/anahtar.js';
import { DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import { DefterHatasiSemasi } from '../../src/showcase/defterYazmaSemasi.js';
import {
  FaturaIptalIstegiSemasi, FaturaIptalMakbuzuSemasi, FaturaKesildiIstegiSemasi, FaturaKesildiMakbuzuSemasi,
  FaturaMuafIstegiSemasi, FaturaMuafMakbuzuSemasi, FaturaTaslakIstegiSemasi, FaturaTaslakMakbuzuSemasi,
  type FaturaIptalIstegi, type FaturaKesildiIstegi, type FaturaMuafIstegi, type FaturaTaslakIstegi,
} from '../../src/showcase/faturaYazmaSemasi.js';

const HEDEF = 'https://showcase.example';
const TOKEN = 'defter-yazma-token-gizli-123';
// Ortak fixture kimlikleri (Showcase esas): taslak fatura 0065, muaf alacak cccc.
const FATURA = '00000000-0000-4000-8000-000000000065';
const ODEME = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const oku = (ad: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/ledger-yazma/${ad}.json`, import.meta.url), 'utf8')) as unknown;

function kur(yanitlar: Response[]) {
  const fetchFn = vi.fn<typeof fetch>();
  for (const y of yanitlar) fetchFn.mockResolvedValueOnce(y);
  const anahtarlar = { oku: (ad: string) => (ad === SHOWCASE_DEFTER_YAZMA_ANAHTARI ? TOKEN : null) };
  return { istemci: new DefterYazmaIstemcisi({ ag: new FetchSarmal({ showcaseUrl: HEDEF, fetchFn }), anahtarlar }), fetchFn };
}

const taslak = () => oku('invoice-draft-istek') as FaturaTaslakIstegi;
const kesildi = () => oku('invoice-issue-istek') as FaturaKesildiIstegi;

describe('Showcase fatura yazma (SÖZLEŞME-F)', () => {
  it('ortak fixture\'lar şemalardan geçer; normalize olmayan numara ve büyük harf ETTN reddedilir', () => {
    expect(FaturaTaslakIstegiSemasi.safeParse(oku('invoice-draft-istek')).success).toBe(true);
    expect(FaturaTaslakMakbuzuSemasi.safeParse(oku('invoice-draft-yanit-201')).success).toBe(true);
    expect(FaturaTaslakMakbuzuSemasi.safeParse(oku('invoice-draft-yanit-200-tekrar')).success).toBe(true);
    expect(FaturaKesildiIstegiSemasi.safeParse(oku('invoice-issue-istek')).success).toBe(true);
    expect(FaturaKesildiMakbuzuSemasi.safeParse(oku('invoice-issue-yanit-201')).success).toBe(true);
    expect(FaturaIptalIstegiSemasi.safeParse(oku('invoice-cancel-istek')).success).toBe(true);
    expect(FaturaIptalMakbuzuSemasi.safeParse(oku('invoice-cancel-yanit-201')).success).toBe(true);
    expect(FaturaMuafIstegiSemasi.safeParse(oku('invoice-exempt-istek')).success).toBe(true);
    expect(FaturaMuafIstegiSemasi.safeParse(oku('invoice-exempt-kaldir-istek')).success).toBe(true);
    expect(FaturaMuafMakbuzuSemasi.safeParse(oku('invoice-exempt-yanit-201')).success).toBe(true);
    for (const ad of ['hata-409-invoice-no', 'hata-409-invoice-ettn', 'hata-409-payment-already-invoiced',
      'hata-409-invoice-not-draft', 'hata-422-invoice-total']) expect(DefterHatasiSemasi.safeParse(oku(ad)).success).toBe(true);
    for (const no of [' GIB1', 'gib1', 'A-', '-A', 'A'.repeat(65)]) {
      expect(FaturaKesildiIstegiSemasi.safeParse({ ...kesildi(), invoice_no: no }).success).toBe(false);
    }
    expect(FaturaKesildiIstegiSemasi.safeParse({ ...kesildi(), ettn: kesildi().ettn?.toUpperCase() }).success).toBe(false);
    const g = taslak();
    expect(FaturaTaslakIstegiSemasi.safeParse({ ...g, payments: [...g.payments, g.payments[0]] }).success).toBe(false);
    expect(FaturaMuafIstegiSemasi.safeParse({ mutation_key: 'ornek:muaf:0001', expected_revision: 1, exempt: false, reason: 'abc' }).success).toBe(false);
    expect(FaturaMuafIstegiSemasi.safeParse({ mutation_key: 'ornek:muaf:0001', expected_revision: 1, exempt: true, reason: '😀😀' }).success).toBe(false);
  });

  it('taslak: yol, gövde, ilk yazım ve tekrar; alacak kümesi farklı makbuz belirsiz', async () => {
    const { istemci, fetchFn } = kur([
      Response.json(oku('invoice-draft-yanit-201'), { status: 201 }),
      Response.json(oku('invoice-draft-yanit-200-tekrar'), { status: 200 }),
      Response.json(oku('invoice-draft-yanit-201'), { status: 201 }),
    ]);
    await expect(istemci.faturaTaslak(taslak(), () => true)).resolves.toMatchObject({ ok: true, veri: { replay: false } });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${HEDEF}/api/office/v1/ledger/invoices`);
    expect(init).toMatchObject({ method: 'POST' });
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init?.body))).toEqual(oku('invoice-draft-istek'));
    await expect(istemci.faturaTaslak(taslak(), () => true)).resolves.toMatchObject({ ok: true, veri: { replay: true } });
    const eksik = { ...taslak(), payments: taslak().payments.slice(0, 1), total_minor: 2000000 };
    await expect(istemci.faturaTaslak(eksik, () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it('taslak makbuzunda eski alacak revizyonu, kesildi makbuzunda farklı KDV belirsiz sayılır', async () => {
    type Taslak = { result: { payments: { id: string; revision: number }[] } };
    const eski = oku('invoice-draft-yanit-201') as Taslak;
    eski.result.payments = eski.result.payments.map((o) => ({ ...o, revision: 1 }));
    type Kesildi = { result: { invoice: Record<string, unknown> } };
    const kdv = oku('invoice-issue-yanit-201') as Kesildi;
    kdv.result.invoice['vat_amount_minor'] = 1;
    const { istemci } = kur([Response.json(eski, { status: 201 }), Response.json(kdv, { status: 201 })]);
    await expect(istemci.faturaTaslak(taslak(), () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
    await expect(istemci.faturaKesildi(FATURA, kesildi(), () => true)).resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it('fatura toplamı ödeme satırı üst sınırını aşabilir (güvenli tamsayı)', () => {
    const buyuk = 12_000_000_000_000;
    expect(FaturaTaslakIstegiSemasi.safeParse({ ...taslak(), total_minor: buyuk }).success).toBe(true);
    expect(FaturaKesildiIstegiSemasi.safeParse({ ...kesildi(), vat_amount_minor: buyuk }).success).toBe(true);
    expect(FaturaTaslakIstegiSemasi.safeParse({ ...taslak(), total_minor: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false);
  });

  it('kesildi: numara, tarih ve ETTN makbuzla eşleşmeli', async () => {
    const { istemci, fetchFn } = kur([
      Response.json(oku('invoice-issue-yanit-201'), { status: 201 }),
      Response.json(oku('invoice-issue-yanit-201'), { status: 201 }),
    ]);
    await expect(istemci.faturaKesildi(FATURA, kesildi(), () => true)).resolves.toMatchObject({ ok: true });
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${HEDEF}/api/office/v1/ledger/invoices/${FATURA}/issue`);
    await expect(istemci.faturaKesildi(FATURA, { ...kesildi(), invoice_no: 'GIB2026000000124' }, () => true))
      .resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz', belirsiz: true });
  });

  it('iptal ve muafiyet uçları; muaf değeri istenenle aynı olmalı', async () => {
    const { istemci, fetchFn } = kur([
      Response.json(oku('invoice-cancel-yanit-201'), { status: 201 }),
      Response.json(oku('invoice-exempt-yanit-201'), { status: 201 }),
      Response.json({ ...(oku('invoice-exempt-yanit-201') as object), mutation_key: 'ornek:fatura-muaf:0002' }, { status: 201 }),
    ]);
    await expect(istemci.faturaIptal(FATURA, oku('invoice-cancel-istek') as FaturaIptalIstegi, () => true))
      .resolves.toMatchObject({ ok: true, veri: { result: { invoice: { status: 'iptal', previous_status: 'kesildi' } } } });
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${HEDEF}/api/office/v1/ledger/invoices/${FATURA}/cancel`);
    await expect(istemci.faturaMuaf(ODEME, oku('invoice-exempt-istek') as FaturaMuafIstegi, () => true))
      .resolves.toMatchObject({ ok: true, veri: { result: { payment: { invoice_exempt: true } } } });
    expect(fetchFn.mock.calls[1]?.[0]).toBe(`${HEDEF}/api/office/v1/ledger/payments/${ODEME}/invoice-exempt`);
    await expect(istemci.faturaMuaf(ODEME, oku('invoice-exempt-kaldir-istek') as FaturaMuafIstegi, () => true))
      .resolves.toMatchObject({ ok: false, kod: 'gecersiz_makbuz' });
  });

  it.each([
    ['hata-409-invoice-no', 409, 'invoice_no_conflict', { invoice_id: '00000000-0000-4000-8000-000000000066' }],
    ['hata-409-invoice-ettn', 409, 'invoice_ettn_conflict', { invoice_id: '00000000-0000-4000-8000-000000000067' }],
    ['hata-409-payment-already-invoiced', 409, 'payment_already_invoiced',
      { payment_id: '55555555-5555-4555-8555-555555555555', invoice_id: FATURA }],
    ['hata-409-invoice-not-draft', 409, 'invoice_not_draft', { status: 'kesildi' }],
    ['hata-422-invoice-total', 422, 'invoice_total_mismatch', undefined],
  ] as const)('%s kesin ret; yalnız izinli ayrıntı geçer', async (dosya, durum, kod, ayrinti) => {
    const govde = { ...(oku(dosya) as { details?: Record<string, string> }) };
    govde.details = { ...govde.details, invoice_no: 'GIB2026000000123', name: 'Ornek Musteri' };
    const { istemci } = kur([Response.json(govde, { status: durum })]);
    const sonuc = await istemci.faturaKesildi(FATURA, kesildi(), () => true);
    expect(sonuc).toMatchObject({ ok: false, kod, httpDurum: durum, belirsiz: false, erisimYok: false });
    expect(sonuc.ok ? undefined : sonuc.ayrinti).toEqual(ayrinti);
  });

  it('geçersiz yol kimliği ve gövde ağa çıkmaz', async () => {
    const { istemci, fetchFn } = kur([]);
    await expect(istemci.faturaKesildi('YANLIS', kesildi(), () => true)).resolves.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(istemci.faturaKesildi(FATURA, { ...kesildi(), invoice_no: 'gib' }, () => true)).resolves.toMatchObject({ kod: 'gecersiz_istek' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
