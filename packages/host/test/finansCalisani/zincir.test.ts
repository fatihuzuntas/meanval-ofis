import { describe, expect, it } from 'vitest';
import type { ProjeTahsilatiGirdisi } from '../../src/finansCalisani/semalar.js';
import { FinansYazici } from '../../src/finansCalisani/yazim.js';
import { ProjeTahsilatZinciri } from '../../src/finansCalisani/zincir.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { M1, odemeEkle, sahteDefter, teklifEkle, type SahteDefter } from './ortak.js';

const girdi: ProjeTahsilatiGirdisi = {
  musteriId: M1, baslik: 'Kurumsal site', toplamKurus: 300_000,
  taksitler: [
    { tutarKurus: 100_000, vade: '2025-03-01', odendi: { tarih: '2025-03-02', dekont: null } },
    { tutarKurus: 200_000, vade: '2025-06-01' },
  ],
};

function zincir(d: SahteDefter, dogrudan = true): ProjeTahsilatZinciri {
  return new ProjeTahsilatZinciri(d.s, new FinansYazici(d.s, d.kosu({ dogrudan }), d.kuyruk()));
}

const odemeler = (d: SahteDefter) => d.db.all<{ durum: string; tutar_kurus: number; fatura_muaf_gerekce: string | null }>(
  'SELECT durum, tutar_kurus, fatura_muaf_gerekce FROM odeme_yansima WHERE silindi_at IS NULL ORDER BY vade');

describe('proje_tahsilati zinciri', () => {
  it('teklifsiz fiyatla ana teklifi açar, kabul eder, taksitleri yazar, ödeneni kapatıp faturasız işaretler', async () => {
    const d = sahteDefter();
    const r = await zincir(d).calistir(girdi);
    expect(r.durum).toBe('tamam');
    expect(r.adimlar.map((a) => [a.adim, a.durum])).toEqual([
      ['teklif', 'uygulandi'], ['kabul', 'uygulandi'], ['taksit', 'uygulandi'], ['odendi', 'uygulandi'], ['fatura_gerekmez', 'uygulandi'],
    ]);
    expect(d.db.get('SELECT durum, toplam_kurus FROM teklif_yansima WHERE id = ?', r.teklifId)).toEqual({ durum: 'kabul', toplam_kurus: 300_000 });
    expect(odemeler(d)).toEqual([
      { durum: 'odendi', tutar_kurus: 100_000, fatura_muaf_gerekce: 'muaf' },
      { durum: 'bekliyor', tutar_kurus: 200_000, fatura_muaf_gerekce: null },
    ]);
  });

  it('2. adımda kesilirse yeniden çağrı teklifi yeniden açmadan kaldığı yerden sürer', async () => {
    const d = sahteDefter();
    d.bozucu.f = (id) => (d.db.get<{ tur: string }>('SELECT tur FROM musteri_oneri WHERE id = ?', id)?.tur === 'teklif_duzeltme'
      ? new IpcHatasi('onizleme_bayat', 'Kayıt değişti') : null);
    const ilk = await zincir(d).calistir(girdi);
    expect(ilk).toMatchObject({ durum: 'durdu', neden: 'onizleme_bayat' });
    expect(ilk.adimlar.map((a) => a.adim)).toEqual(['teklif', 'kabul']);
    expect(ilk.teklifId).not.toBeNull();
    d.bozucu.f = () => null;
    const ikinci = await zincir(d).calistir(girdi);
    expect(ikinci.durum).toBe('tamam');
    expect(ikinci.teklifId).toBe(ilk.teklifId);
    expect(ikinci.adimlar[0]).toEqual({ adim: 'teklif', durum: 'var' });
    expect(d.siteAcilis).toBe(1);
    expect(d.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM teklif_yansima')?.n).toBe(1);
    // Üçüncü çağrı yazım yapmaz.
    const once = d.uygulananlar.length;
    expect((await zincir(d).calistir(girdi)).durum).toBe('tamam');
    expect(d.uygulananlar.length).toBe(once);
  });

  it('kabul edilmiş ödemesiz ana teklifi kullanır', async () => {
    const d = sahteDefter();
    const t = teklifEkle(d.db, { durum: 'kabul', toplam: 300_000 });
    const r = await zincir(d).calistir({ ...girdi, faturali: true });
    expect(r).toMatchObject({ durum: 'tamam', teklifId: t });
    expect(d.siteAcilis).toBe(0);
    expect(r.adimlar.map((a) => a.adim)).toEqual(['teklif', 'kabul', 'taksit', 'odendi']);
  });

  it('tutarı farklı ödemesiz kabul teklifi belirsizdir', async () => {
    const d = sahteDefter();
    const t = teklifEkle(d.db, { durum: 'kabul', toplam: 999 });
    expect(await zincir(d).calistir(girdi)).toMatchObject({ durum: 'durdu', neden: 'teklif_belirsiz', adaylar: [t] });
  });

  it('mevcut ödemeler taksitlerle uyuşmazsa durur', async () => {
    const d = sahteDefter();
    const t = teklifEkle(d.db, { durum: 'kabul', toplam: 300_000 });
    odemeEkle(d.db, { teklifId: t, vade: '2025-03-01', tutar: 300_000 });
    expect(await zincir(d).calistir({ ...girdi, teklifId: t })).toMatchObject({ durum: 'durdu', neden: 'taksit_eslesmedi' });
  });

  it('kullanıcı görevi değilse ilk kartı açıp durur', async () => {
    const d = sahteDefter();
    const r = await zincir(d, false).calistir(girdi);
    expect(r).toMatchObject({ durum: 'kart_bekliyor', neden: 'onay_bekliyor' });
    expect(r.adimlar).toHaveLength(1);
    expect(d.uygulananlar).toEqual([]);
  });

  it('belirsiz yazımda durur ve yeniden çağrıda makbuz bekler', async () => {
    const d = sahteDefter();
    d.bozucu.f = () => 'belirsiz';
    expect(await zincir(d).calistir(girdi)).toMatchObject({ durum: 'durdu', neden: 'bekleyen_makbuz' });
    d.bozucu.f = () => null;
    expect(await zincir(d).calistir(girdi)).toMatchObject({ durum: 'durdu', neden: 'bekleyen_makbuz' });
    expect(d.siteAcilis).toBe(1);
  });

  it('seçilen teklif kaydedilir: taksitten sonra kesilen zincir yeni teklif açmaz', async () => {
    const d = sahteDefter();
    const t = teklifEkle(d.db, { durum: 'kabul', toplam: 300_000 });
    d.bozucu.f = (id) => (d.db.get<{ tur: string }>('SELECT tur FROM musteri_oneri WHERE id = ?', id)?.tur === 'odeme_odendi'
      ? new IpcHatasi('onizleme_bayat', 'x') : null);
    expect(await zincir(d).calistir(girdi)).toMatchObject({ durum: 'durdu', teklifId: t });
    d.bozucu.f = () => null;
    expect(await zincir(d).calistir(girdi)).toMatchObject({ durum: 'tamam', teklifId: t });
    expect(d.siteAcilis).toBe(0);
    expect(d.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM teklif_yansima')?.n).toBe(1);
  });

  it('TRY olmayan teklife yazmaz', async () => {
    const d = sahteDefter();
    const t = teklifEkle(d.db, { durum: 'kabul', toplam: 300_000, para: 'EUR' });
    expect(await zincir(d).calistir({ ...girdi, teklifId: t })).toMatchObject({ durum: 'durdu', neden: 'para_birimi' });
    expect(d.uygulananlar).toEqual([]);
    // Otomatik seçimde EUR teklif aday sayılmaz ama belirsizlik bildirilir.
    expect(await zincir(d).calistir(girdi)).toMatchObject({ durum: 'durdu', neden: 'teklif_belirsiz' });
  });

  it('aynı vade ve tutarlı taksitlerde makbuz anahtarıyla doğru ödeme kapanır', async () => {
    const d = sahteDefter();
    const ikiz: ProjeTahsilatiGirdisi = { musteriId: M1, baslik: 'Bakım', toplamKurus: 200_000, faturali: true, taksitler: [
      { tutarKurus: 100_000, vade: '2025-03-01' },
      { tutarKurus: 100_000, vade: '2025-03-01', odendi: { tarih: '2025-03-05' } },
    ] };
    const r = await zincir(d).calistir(ikiz);
    expect(r.durum).toBe('tamam');
    const kayit = d.db.get<{ data_json: string }>("SELECT data_json FROM env_snapshot WHERE kind = 'finans_zincir'");
    const harita = (JSON.parse(kayit?.data_json ?? '{}') as { odemeler: Record<string, string> }).odemeler;
    expect(d.db.get('SELECT durum FROM odeme_yansima WHERE id = ?', harita['taksit-02'] ?? '')).toEqual({ durum: 'odendi' });
    expect(d.db.get('SELECT durum FROM odeme_yansima WHERE id = ?', harita['taksit-01'] ?? '')).toEqual({ durum: 'bekliyor' });
  });

  it('makbuz eşlemesi yoksa ikiz taksitte yazmadan durur', async () => {
    const d = sahteDefter();
    const t = teklifEkle(d.db, { durum: 'kabul', toplam: 200_000 });
    odemeEkle(d.db, { teklifId: t, vade: '2025-03-01', tutar: 100_000 });
    odemeEkle(d.db, { teklifId: t, vade: '2025-03-01', tutar: 100_000 });
    const r = await zincir(d).calistir({ musteriId: M1, baslik: 'B', toplamKurus: 200_000, teklifId: t, taksitler: [
      { tutarKurus: 100_000, vade: '2025-03-01' }, { tutarKurus: 100_000, vade: '2025-03-01', odendi: { tarih: '2025-03-05' } },
    ] });
    expect(r).toMatchObject({ durum: 'durdu', neden: 'taksit_eslesmedi' });
    expect(d.uygulananlar).toEqual([]);
  });

  it('aynı müşteride eşzamanlı çağrılar tek site kartı açar', async () => {
    const d = sahteDefter();
    const [a, b] = await Promise.all([zincir(d).calistir(girdi), zincir(d).calistir(girdi)]);
    expect(a.durum).toBe('tamam');
    expect(b.durum).toBe('tamam');
    expect(d.siteAcilis).toBe(1);
  });

  it('farklı işlem anahtarı aynı başlıkla ayrı iş açar', async () => {
    const d = sahteDefter();
    await zincir(d).calistir({ ...girdi, islemAnahtari: 'is-1' });
    await zincir(d).calistir({ ...girdi, islemAnahtari: 'is-2' });
    expect(d.siteAcilis).toBe(2);
  });

  it('yansıma eşitlenemezse durur', async () => {
    const d = sahteDefter();
    d.s.musteri.esitleTaze = () => Promise.reject(new Error('ağ yok'));
    expect(await zincir(d).calistir(girdi)).toMatchObject({ durum: 'durdu', neden: 'yansima_eski' });
  });
});
