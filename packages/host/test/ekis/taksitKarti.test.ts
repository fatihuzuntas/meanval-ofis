import { TAKSIT_KARTI_ACIK } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { FiyatKartTaramasi } from '../../src/ekis/kartlar.js';
import { AN, EK, HEDEF, kod, kur, v5Kesit, type EkIsKurulumu } from './ortak.js';

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

/** Ek iş teklifi kabul edildi, henüz taksidi yok. */
const kabulKesiti = () => v5Kesit((h) => {
  const t = h.proposals.find((p) => p['id'] === EK);
  if (t !== undefined) t['status'] = 'kabul';
});

function kartKur(): { x: EkIsKurulumu; id: number } {
  const x = kur({ kesit: kabulKesiti() });
  expect(x.tarama.esitlemeSonrasi()).toBe(true);
  const kart = x.oneri.liste({ tur: 'teklif_taksidi' }).kartlar[0];
  if (kart === undefined) throw new Error('taksit kartı yok');
  return { x, id: kart.id };
}

describe('teklif taksidi kartı', () => {
  it('yalnız kabul edilmiş ve taksitsiz ek iş teklifinde açılır; reddedilemez', async () => {
    const yok = kur();
    expect(yok.tarama.taksitTara()).toBe(false);
    yok.db.kapat();
    const { x, id } = kartKur();
    k = x;
    expect(x.oneri.kart(id)).toMatchObject({
      durum: 'acik', veri: { tur: 'teklif_taksidi', teklifId: EK, toplamKurus: 125_050, paraBirimi: 'TRY' },
    });
    // Onaylayan kişi müşteriyi ve teklif başlığını kartta görür.
    const t = x.db.get<{ ad: string; baslik: string }>(
      'SELECT m.ad, t.baslik FROM teklif_yansima t JOIN musteri_yansima m ON m.id = t.musteri_id WHERE t.id = ?', EK);
    expect(x.oneri.kart(id).varlik).toBe(`${t?.ad ?? '?'} · ${t?.baslik ?? '?'}`);
    expect(await kod(() => x.oneri.reddet({ oneriId: id }))).toBe('reddedilemez');
  });

  it('toplam eşitliği önizlemede; onaylı P2 sıralı anahtarlarla tek istek', async () => {
    const { x, id } = kartKur();
    k = x;
    const taksitler = [{ tutar: 62_525, vade: '2026-12-01' }, { tutar: 62_525, vade: '2027-01-01' }];
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: { eylem: 'showcase_taksit', taksitler: taksitler.slice(0, 1) } })))
      .toBe('girdi_gecersiz');
    const o = x.uygulayici.onizle({ oneriId: id, girdi: { eylem: 'showcase_taksit', taksitler } });
    expect(o.beklenenRevizyon).toBe(1);
    await x.uygulayici.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(x.teklifTaksit).toHaveBeenCalledTimes(1);
    const [teklifId, govde] = x.teklifTaksit.mock.calls[0] ?? [];
    expect(teklifId).toBe(EK);
    expect(govde).toMatchObject({
      expected_revision: 1, currency: 'TRY', total_minor: 125_050,
      installments: [
        { key: 'taksit-01', amount_minor: 62_525, due_date: '2026-12-01', description: null },
        { key: 'taksit-02', amount_minor: 62_525, due_date: '2027-01-01', description: null },
      ],
    });
  });

  it('teklife bağlı ödeme gelince kart geçersiz olur', () => {
    const { x, id } = kartKur();
    k = x;
    x.musteri.kesitUygula(v5Kesit((h) => {
      const t = h.proposals.find((p) => p['id'] === EK);
      if (t !== undefined) t['status'] = 'kabul';
      const o = h.payments[0];
      if (o !== undefined) o['proposal_id'] = EK;
      h['content_hash'] = 'b'.repeat(64);
    }), HEDEF, AN + 1);
    expect(x.tarama.taksitTara()).toBe(true);
    expect(x.oneri.kart(id).durum).toBe('gecersiz');
  });

  it('bedeli değişen açık kart yeni veriyle yenilenir; vade sınırı ve arşivli müşteri önizlemede durur', async () => {
    const { x, id } = kartKur();
    k = x;
    const kesit = (degistir: (h: Parameters<NonNullable<Parameters<typeof v5Kesit>[0]>>[0]) => void, hash: string) => v5Kesit((h) => {
      const t = h.proposals.find((p) => p['id'] === EK);
      if (t !== undefined) Object.assign(t, { status: 'kabul', total_minor: 10_000 });
      degistir(h);
      h['content_hash'] = hash.repeat(64);
    });
    x.musteri.kesitUygula(kesit(() => undefined, 'c'), HEDEF, AN + 1);
    expect(x.tarama.taksitTara()).toBe(true);
    expect(x.oneri.kart(id)).toMatchObject({ durum: 'acik', veri: { toplamKurus: 10_000 } });
    const tek = (vade: string) => ({ eylem: 'showcase_taksit' as const, taksitler: [{ tutar: 10_000, vade }] });
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: tek('2031-11-30') }))).toBe('girdi_gecersiz');
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: tek('2031-11-29') }))).toBe('basarili');
    x.musteri.kesitUygula(kesit((h) => {
      const m = (h as unknown as { customers: Record<string, unknown>[] }).customers.find((c) => c['id'] === x.oneri.kart(id).musteriId);
      if (m !== undefined) m['archived_at'] = '2026-11-20T00:00:00.000Z';
    }, 'd'), HEDEF, AN + 2);
    expect(await kod(() => x.uygulayici.onizle({ oneriId: id, girdi: tek('2027-01-01') }))).toBe('onizleme_bayat');
    expect(x.tarama.taksitTara()).toBe(true);
    expect(x.oneri.kart(id).durum).toBe('gecersiz');
  });
});

describe('taksit kartı bayrağı (Kullanıcı taksit yapmıyor)', () => {
  it('bayrak kapalıyken tarama kart açmaz ve bekleyen taksit kartını kapatır', () => {
    const { x, id } = kartKur();
    k = x;
    const kapali = new FiyatKartTaramasi(x.fiyat, x.musteri, x.oneri, () => AN, false);
    expect(TAKSIT_KARTI_ACIK).toBe(false);
    expect(kapali.taksitTara()).toBe(true);
    expect(x.oneri.kart(id).durum).toBe('gecersiz');
    expect(kapali.taksitTara()).toBe(false);
    expect(kapali.esitlemeSonrasi()).toBe(false);
    expect(x.oneri.liste({ tur: 'teklif_taksidi' }).kartlar).toEqual([]);
  });
});
