// Dalga 7 (öneri 1 ve 3): finans verisi sağlayıcı istemine girmez, form yolu sağlayıcısız çalışır,
// yarım taslaklar son düzenleme zamanıyla listelenir ve açmak CRM'e yazmaz.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IntakeBekleyenOturumlarSemasi, IntakeDurumuSemasi, IntakeOnizlemeSemasi, IntakeSorularSonucuSemasi, IntakeYarimTaslaklarSemasi,
  type Metod,
} from '@ofis/contracts';
import { intakeKur, intakeMetotlariniKaydet } from '../../src/baslat/intake.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { TUTAR_GIZLI, tutarMaskele } from '../../src/intake/finans.js';
import type { IntakeKayit } from '../../src/intake/kaydet.js';
import type { ShowcaseIstemcisi } from '../../src/showcase/istemci.js';
import { yollariBelirle } from '../../src/yollar.js';
import { govdeAl, makbuzUret, makbuzYanit, secim, taslakAc, testKur } from './m1aYardimci.js';
import { bos, cevap, servis } from './yardimci.js';

let kok = '';
const temizlik: (() => void)[] = [];
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'intake-d7-')); });
afterEach(() => {
  for (const fn of temizlik.splice(0).reverse()) fn();
  rmSync(kok, { recursive: true, force: true });
});

const TUTARLAR = ['15.000', '5.000', '1234500', '12345', '%30', '2.500', '18000', 'beş bin lira', '45000', '450'];

describe('öneri 1: finans verisi sağlayıcı istemine girmez', () => {
  it('forma fiyat gir → sohbete dön: sahte sağlayıcıya giden istemde tutar, taksit ve hizmet tutarı yok', async () => {
    const { query, oturumlar } = servis(kok, cevap(bos()), cevap(bos()));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: {
      fiyat: { tutarKurus: 1_234_500, paraBirimi: 'USD', aciklama: 'Kanarya fiyat notu' },
      odemePlani: [{ key: 'pesin', tutarKurus: 450_000, paraBirimi: 'USD', vade: null, aciklama: 'Kanarya peşinat' }],
      yenilenenHizmetler: [{ key: 'h', type: 'hosting', label: 'Hosting', provider: null, periodStart: null, periodEnd: null,
        tutarKurus: 45_000, paraBirimi: 'TRY' }],
      aciklama: 'Kurumsal site, toplam 12345 USD',
    } });
    expect(query).not.toHaveBeenCalled();

    await oturumlar.yanitla({ oturumId, mesaj: 'Müşteri 15.000 TL peşin verir, kalan 3 taksit 5.000 TL; %30 kapora, ₺2.500 hosting' });
    await oturumlar.yanitla({ oturumId, mesaj: 'fiyat 18000, ek iş beş bin lira; başlangıç 15.12.2026, tel 0555 123 45 67' });
    expect(query).toHaveBeenCalledTimes(2);
    const [ilk = '', ikinci = ''] = query.mock.calls.map((c) => String(c[0].prompt));
    for (const istem of [ilk, ikinci]) {
      for (const t of TUTARLAR) expect(istem).not.toContain(t);
      expect(istem).not.toMatch(/tutarKurus":\d|Kanarya (fiyat|peşinat)|"USD"|"TRY"/);
      expect(istem).toContain('"fiyat":{"durum":"dolu"}');
      expect(istem).toContain('"odemePlani":{"durum":"dolu"}');
      expect(istem).toContain(TUTAR_GIZLI);
    }
    // Konuşma geçmişindeki ilk mesaj da maskeli; tarih ve iş bilgisi korunur.
    expect(ikinci).toContain('Önceki konuşma:');
    expect(ikinci).toContain('15.12.2026');
    expect(ikinci).toContain('Kurumsal site');
    const sistem = String(query.mock.calls[0]?.[0].options?.systemPrompt);
    expect(sistem).not.toMatch(/- fiyat:|- odemePlani:/);
    // Form değerleri yerelde aynen durur.
    expect(oturumlar.onizle(oturumId).taslak.fiyat.deger).toEqual({ tutarKurus: 1_234_500, paraBirimi: 'USD', aciklama: 'Kanarya fiyat notu' });
  });

  it('modelin fiyat/taksit güncellemesi atılır; formdaki değer korunur, hizmet tutarı aynı anahtarda kalır', async () => {
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'fiyat', durum: 'dolu', deger: { tutarKurus: 1, paraBirimi: 'TRY' }, kanit: 'fiyatı değiştir' },
      { alan: 'odemePlani', durum: 'dolu', deger: [], kanit: 'fiyatı değiştir' },
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: 'Hosting', deger: [{ key: 'h', type: 'hosting', label: 'Hosting',
        provider: 'Sağlayıcı', periodStart: null, periodEnd: null, tutarKurus: 99, paraBirimi: 'EUR' }] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: {
      fiyat: { tutarKurus: 500_000, paraBirimi: 'TRY' },
      yenilenenHizmetler: [{ key: 'h', type: 'hosting', label: 'Hosting', provider: null, periodStart: null, periodEnd: null,
        tutarKurus: 45_000, paraBirimi: 'TRY' }],
    } });
    const d = await oturumlar.yanitla({ oturumId, mesaj: 'fiyatı değiştir, Hosting sağlayıcısı Sağlayıcı' });
    expect(d.taslak.fiyat).toEqual({ deger: { tutarKurus: 500_000, paraBirimi: 'TRY' }, kaynak: 'kullanici', durum: 'dolu' });
    expect(d.reddedilenler.filter((r) => r.neden === 'finans_formda').map((r) => r.alan)).toEqual(['fiyat', 'odemePlani']);
    expect(d.sorular.map((s) => s.alan)).not.toContain('fiyat');
    expect(d.taslak.yenilenenHizmetler.deger?.[0]).toMatchObject({ provider: 'Sağlayıcı', tutarKurus: 45_000, paraBirimi: 'TRY' });
  });

  it('maske tutarı gizler; tarih, telefon ve göreli ifade korunur', () => {
    const korunan = ['2026-12-01', '15.12.2026', '0555 123 45 67', 'önümüzdeki pazartesi'];
    for (const m of korunan) expect(tutarMaskele(m)).toBe(m);
    // Varsayılan red (dalga 9): tarih/telefon dışındaki her rakam dizisi maskelenir.
    for (const m of ['15.000 TL', '$1,200', '2.500,50 USD', '€300', '20 bin', 'yüzde 40', '1.500.000', 'tutar: 750', 'üç bin lira',
      '3 sayfa', 'Bölüm 2']) {
      expect(tutarMaskele(`x ${m} y`)).not.toMatch(/\d{2,}|bin lira/);
    }
  });
});

function rpcKur(kayit: IntakeKayit, bag: Parameters<typeof intakeMetotlariniKaydet>[2]) {
  const sunucu = new IpcSunucusu({ soketYolu: join(kok, 'x.sock'), token: 'cd'.repeat(32), hostVersion: 'test' });
  sunucu.kayitModu.sozlukBagla(() => ({}));
  const kayitlar = vi.spyOn(sunucu, 'metotKaydet');
  intakeMetotlariniKaydet(sunucu, kayit, bag);
  const baglam = {
    baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
    kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
  };
  const isle = (ad: Metod) => async (p: unknown) => {
    const c = kayitlar.mock.calls.find(([a]) => a === ad);
    if (!c) throw new Error(`Kayıt yok: ${ad}`);
    return c[1](p, baglam);
  };
  return { sunucu, isle };
}

describe('öneri 1: Claude taşıyıcısı ve İş Kabul çalışanı yokken form yolu', () => {
  it('Formla başla → form yanıtı → önizleme çalışır; serbest metin saglayici_yok döner, oturum açılmaz', async () => {
    const f = testKur(kok, vi.fn<typeof fetch>());
    const { db } = f.ac();
    temizlik.push(() => db.kapat());
    const adaptor = vi.fn(() => null);
    const kayit = await intakeKur({
      db, yollar: yollariBelirle({ veri: join(kok, 'veri') }), bag: f.config,
      crm: { hedef: () => null } as unknown as ShowcaseIstemcisi, adaptorler: { al: adaptor, idler: () => [] },
    });
    expect(kayit.saglayiciHazir()).toBe(false);
    const { isle } = rpcKur(kayit, f.config);
    const once = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM intake_session')?.n ?? 0;
    await expect(isle('intake.baslat')({ mesaj: 'Yeni iş 15.000 TL' })).rejects.toMatchObject({ kod: 'saglayici_yok' });
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM intake_session')?.n).toBe(once);

    const d = IntakeDurumuSemasi.parse(await isle('intake.baslat')({}));
    expect(d.sorular.map((s) => s.alan)).toEqual(['musteriAd', 'firma', 'mevcutMusteri']);
    const y = IntakeDurumuSemasi.parse(await isle('intake.yanitla')({ oturumId: d.oturumId, alanlar: {
      musteriAd: 'Sentetik Müşteri', mevcutMusteri: false, fiyat: { tutarKurus: 100_000, paraBirimi: 'TRY' },
    }, isaretler: { firma: 'uygulanmaz' } }));
    expect(y.taslak.fiyat.durum).toBe('dolu');
    await expect(isle('intake.yanitla')({ oturumId: d.oturumId, mesaj: 'ek bilgi' })).rejects.toMatchObject({ kod: 'saglayici_yok' });
    const o = IntakeOnizlemeSemasi.parse(await isle('intake.onizle')({ oturumId: d.oturumId }));
    expect(o.satirlar).toContain('Müşteri adı: Sentetik Müşteri (siz yazdınız)');
  });
});

describe('öneri 3: yarım taslaklar', () => {
  function kur() {
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
    const f = testKur(kok, fetchFn);
    const o = f.ac();
    temizlik.push(() => o.db.kapat());
    return { ...f, ...o, fetchFn };
  }

  it('içerikli taslaklar son düzenleme sırasıyla; boş oturum ve onay kartı taslak listesinde yok', async () => {
    const { db, kayit } = kur();
    const eski = await taslakAc(kayit, { baslik: 'Eski iş' });
    const yeni = await taslakAc(kayit, { baslik: 'Yeni iş' });
    const kartli = await taslakAc(kayit, { baslik: 'Kartlı iş' });
    await kayit.oturumlar.baslat(); // boş "Formla başla"
    await kayit.onayHazirla(secim(kartli));
    db.run('UPDATE intake_session SET updated_at = ? WHERE id = ?', Date.parse('2026-11-22T20:00:00Z'), eski);
    db.run('UPDATE intake_session SET updated_at = ? WHERE id = ?', Date.parse('2026-11-22T21:00:00Z'), yeni);
    const liste = kayit.taslaklar(true);
    expect(liste.map((t) => [t.oturumId, t.etiket])).toEqual([[yeni, 'Yeni iş'], [eski, 'Eski iş']]);
    expect(liste[0]).toMatchObject({ asama: 'taslak', guncellendi: Date.parse('2026-11-22T21:00:00Z') });
    expect(liste[0]?.eksikSayisi).toBeGreaterThan(0);
    expect(kayit.bekleyenler().map((b) => b.oturumId)).toEqual([kartli]); // makbuz/onay önceliği ayrı liste
    db.run('UPDATE intake_session SET updated_at = ? WHERE id = ?', Date.parse('2026-10-01T00:00:00Z'), eski);
    expect(kayit.taslaklar(true).map((t) => t.oturumId)).toEqual([yeni]); // 30 günden eski terk edilmiş taslak
  });

  it('taslağı açmak (durum + önizleme) yazmaz: revizyon, zaman ve CRM değişmez; sıradaki sorular döner', async () => {
    const { db, kayit, fetchFn, config } = kur();
    const id = await taslakAc(kayit, { email: 'sentetik@example.test' });
    const once = db.get<{ updated_at: number; revision: number }>('SELECT updated_at, revision FROM intake_session WHERE id = ?', id);
    const { isle } = rpcKur(kayit, config);
    const k = await isle('intake.durum')({ oturumId: id });
    const o = IntakeOnizlemeSemasi.parse(await isle('intake.onizle')({ oturumId: id }));
    const { sorular } = IntakeSorularSonucuSemasi.parse(await isle('intake.sorular')({ oturumId: id }));
    expect(k).toMatchObject({ asama: 'taslak', tekrar: false });
    expect(o.sorular).toBeUndefined(); // eski istemci önizlemeyi katı okur (astra 6)
    expect(sorular.length).toBeGreaterThan(0);
    expect(sorular.every((s) => o.eksikler.includes(s.alan))).toBe(true);
    expect(db.get('SELECT updated_at, revision FROM intake_session WHERE id = ?', id)).toEqual(once);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('kayıt modunda liste ve önizleme müşteri adı taşımaz; sorular sabit metin', async () => {
    const { kayit, config } = kur();
    const id = await taslakAc(kayit, { musteriAd: 'Kanarya Ad', firma: 'Kanarya Firma', baslik: 'Kanarya Başlık' });
    const { sunucu, isle } = rpcKur(kayit, config);
    const acik = IntakeYarimTaslaklarSemasi.parse(await isle('intake.taslaklar')({}));
    expect(acik.taslaklar[0]).toMatchObject({ oturumId: id, etiket: 'Kanarya Başlık' });
    expect(IntakeBekleyenOturumlarSemasi.parse(await isle('intake.durum')({ bekleyen: true })).taslaklar).toBeUndefined();
    sunucu.kayitModu.ayarla(true);
    const gizli = IntakeYarimTaslaklarSemasi.parse(await isle('intake.taslaklar')({}));
    const o = IntakeOnizlemeSemasi.parse(await isle('intake.onizle')({ oturumId: id }));
    const s = IntakeSorularSonucuSemasi.parse(await isle('intake.sorular')({ oturumId: id }));
    expect(gizli.taslaklar[0]?.etiket).toBeUndefined();
    expect(JSON.stringify([gizli, o, s])).not.toContain('Kanarya');
    expect(s.sorular.length).toBeGreaterThan(0);
  });
});
