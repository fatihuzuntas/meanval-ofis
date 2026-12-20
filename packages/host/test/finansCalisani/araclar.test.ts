import { describe, expect, it } from 'vitest';
import type { FinansAraci } from '../../src/finansCalisani/araclar.js';
import { FINANS_ARAC_ZAMAN_ASIMI_MS, FINANS_MCP_ADI, finansAraclari, finansMcpKur, type SdkMcpKurucu } from '../../src/finansCalisani/index.js';
import { FINANS_TALIMATI } from '../../src/finansCalisani/talimat.js';
import { kalemOzeti } from '../../src/finansCalisani/toplu.js';
import { kartEkle, M1, odemeEkle, sahteDefter, type SahteDefter } from './ortak.js';

const M2 = '22222222-2222-4222-8222-222222222222';

function arac(d: SahteDefter, ad: string, kosu = d.kosu()): FinansAraci {
  const a = finansAraclari(d.s, kosu, d.kuyruk()).find((x) => x.ad === ad);
  if (a === undefined) throw new Error(ad);
  return a;
}

const json = (y: { content: { text: string }[] }): unknown => JSON.parse(y.content[0]?.text ?? 'null');

describe('ofis-finans araçları', () => {
  it('beklenen araç adları', () => {
    const d = sahteDefter();
    expect(finansAraclari(d.s, d.kosu(), d.kuyruk()).map((a) => a.ad).sort()).toEqual([
      'bakim_durumu', 'bakim_karti_uygula', 'eksikler', 'esitle', 'fatura_gerekmez', 'fatura_kuyrugu', 'fatura_toplu_gerekmez',
      'finans_dokumu', 'kartlar', 'kayit_duzelt', 'kurallar', 'musteri_detay', 'musteri_liste', 'odeme_sil', 'odendi',
      'proje_tahsilati', 'tahsilat_tarihi_oner', 'teklif_duzelt',
    ]);
  });

  it('geçersiz girdi işleyiciye ulaşmaz', async () => {
    const d = sahteDefter();
    const y = await arac(d, 'musteri_detay').calistir({ musteriId: 'x' });
    expect(y.isError).toBe(true);
    expect(json(y)).toMatchObject({ hata: 'girdi_gecersiz' });
    expect((await arac(d, 'odendi').calistir({ odemeId: M1, tarih: '2025-02-30' })).isError).toBe(true);
    expect((await arac(d, 'kurallar').calistir({ fazla: 1 })).isError).toBe(true);
  });

  it('proje_tahsilati taksit toplamını denetler', async () => {
    const d = sahteDefter();
    const y = await arac(d, 'proje_tahsilati').calistir({
      musteriId: M1, baslik: 'Site', toplamKurus: 100, taksitler: [{ tutarKurus: 60, vade: '2025-01-01' }],
    });
    expect(json(y)).toMatchObject({ hata: 'girdi_gecersiz' });
    expect(d.siteAcilis).toBe(0);
  });

  it('kayıt modunda araçlar çalışmaz', async () => {
    const d = sahteDefter();
    const y = await arac(d, 'kurallar', d.kosu({ kayitModuAcik: () => true })).calistir({});
    expect(json(y)).toMatchObject({ hata: 'kayit_modu' });
  });

  it('kurallar talimatı döndürür; talimatta rakam yok', async () => {
    const d = sahteDefter();
    expect(json(await arac(d, 'kurallar').calistir({}))).toEqual({ kurallar: FINANS_TALIMATI });
    expect(FINANS_TALIMATI).not.toMatch(/\d{3,}/);
  });

  it('bakim_karti_uygula yalnız bakım kartı', async () => {
    const d = sahteDefter();
    const id = kartEkle(d.db, 'odeme_silme');
    expect(json(await arac(d, 'bakim_karti_uygula').calistir({ musteriId: M1, oneriId: id }))).toMatchObject({ hata: 'girdi_gecersiz' });
    const bakim = kartEkle(d.db, 'tahsilat');
    expect(json(await arac(d, 'bakim_karti_uygula').calistir({ musteriId: M1, oneriId: bakim }))).toEqual({ oneriId: bakim, durum: 'uygulandi' });
    // Başka müşterinin kartı reddedilir.
    const baska = kartEkle(d.db, 'tahsilat', 'acik', M2);
    expect(json(await arac(d, 'bakim_karti_uygula').calistir({ musteriId: M1, oneriId: baska }))).toMatchObject({ hata: 'musteri_uyusmuyor' });
  });

  it('yazım tavanı araç hatası olarak döner', async () => {
    const d = sahteDefter();
    const odemeId = odemeEkle(d.db, { vade: '2025-01-01', tutar: 100 });
    const y = await arac(d, 'odeme_sil', d.kosu({ yazimSayisi: 40 })).calistir({ musteriId: M1, odemeId, sebep: 'Yanlış kayıt' });
    expect(json(y)).toMatchObject({ hata: 'yazim_tavani' });
  });

  it('salt okunur koşuda yazım araçları yok', () => {
    const d = sahteDefter();
    const adlar = finansAraclari(d.s, d.kosu({ yazabilir: false }), d.kuyruk()).map((a) => a.ad);
    expect(adlar).toContain('musteri_detay');
    expect(adlar).not.toContain('odendi');
    expect(adlar).not.toContain('proje_tahsilati');
  });

  it('Showcase hedefi yansımanınkinden farklıysa okuma da yok', async () => {
    const d = sahteDefter();
    d.s.hedefGecerli = () => false;
    expect(json(await arac(d, 'kurallar').calistir({}))).toMatchObject({ hata: 'hedef_degisti' });
  });

  it('musteri_detay okunan müşteriyi koşuya yazar; okunmayan müşteriye yalnız kart', async () => {
    const d = sahteDefter();
    d.s.musteri.detay = () => ({}) as never;
    const kosu = d.kosu({ okunanMusteriler: new Set() });
    const odemeId = odemeEkle(d.db, { vade: '2025-01-01', tutar: 100 });
    const odendi = () => arac(d, 'odendi', kosu).calistir({ musteriId: M1, odemeId, tarih: '2025-01-02' });
    expect(json(await odendi())).toMatchObject({ durum: 'kart_acildi' });
    await arac(d, 'musteri_detay', kosu).calistir({ musteriId: M1 });
    expect(kosu.okunanMusteriler.has(M1)).toBe(true);
    expect(json(await odendi())).toMatchObject({ durum: 'uygulandi' });
  });

  it('fatura_toplu_gerekmez kalem özeti değişen kartı reddeder, eşleşende kalemleri tek tek yazar', async () => {
    const d = sahteDefter();
    const a = odemeEkle(d.db, { vade: '2025-01-01', tutar: 100, durum: 'odendi' });
    const b = odemeEkle(d.db, { vade: '2025-02-01', tutar: 100, durum: 'odendi' });
    const id = kartEkle(d.db, 'fatura_toplu_muaf', 'acik', null, JSON.stringify({ odemeIdleri: [a, b] }));
    const toplu = (ozet: string) => arac(d, 'fatura_toplu_gerekmez').calistir({ oneriId: id, kalemOzeti: ozet, gerekce: 'Geçmiş ödemeler' });
    expect(json(await toplu(kalemOzeti([a])))).toMatchObject({ hata: 'kart_degisti' });
    expect(json(await toplu(kalemOzeti([b, a])))).toMatchObject({ durum: 'tamam', tamam: [a, b] });
    expect(d.saat.beklemeler.length).toBeGreaterThan(0);
  });

  it('beklenmeyen hata iç ayrıntı sızdırmaz', async () => {
    const d = sahteDefter();
    d.s.eksikler = () => { throw new Error('/gizli/yol'); };
    expect(json(await arac(d, 'eksikler').calistir({}))).toEqual({ hata: 'ic_hata', mesaj: 'Beklenmeyen hata' });
  });

  it('finansMcpKur her çağrıda yeni sunucu kurar', () => {
    const d = sahteDefter();
    const cagrilar: unknown[] = [];
    const kurucu = ((s: unknown) => { cagrilar.push(s); return { type: 'sdk', name: FINANS_MCP_ADI, instance: {} }; }) as unknown as SdkMcpKurucu;
    const a = finansMcpKur(kurucu, finansAraclari(d.s, d.kosu(), d.kuyruk()));
    finansMcpKur(kurucu, finansAraclari(d.s, d.kosu(), d.kuyruk()));
    expect(Object.keys(a)).toEqual([FINANS_MCP_ADI]);
    expect(cagrilar).toHaveLength(2);
    expect(cagrilar[0]).toMatchObject({ name: FINANS_MCP_ADI, timeout: FINANS_ARAC_ZAMAN_ASIMI_MS, alwaysLoad: true });
  });
});
