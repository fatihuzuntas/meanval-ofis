// Claude get_usage yoklaması pencere bazlı yazılır: 5s/7g/model pencereleri ayrı, 'enDolu' özeti yok.
import { describe, expect, it } from 'vitest';
import { HesapGorunumuSemasi, OfisYamlSemasi } from '@ofis/contracts';
import { HesapKotasi } from '../../src/orkestrasyon/kota.js';
import { kotalariOku } from '../../src/simdi/depo.js';
import { kullanimPencereleri } from '../../src/adapters/claude/kullanim.js';
import { testDb } from './yardimci.js';

const SAAT = Date.parse('2026-11-23T09:00:00Z');
const BES_SAAT = Date.parse('2026-11-23T11:40:00Z');
const YEDI_GUN = Date.parse('2026-11-27T08:00:00Z');

function esikli(ofisDur: number) {
  return OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Ofis' },
    kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }],
    kota: { claude: { ofisDur } },
  });
}

describe('yoklama pencereleri', () => {
  it('get_usage pencerelerini ayrı yazar; model penceresi hesap geneli haftalığa girmez', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    k.yoklamaYaz('claude-ana', {
      hesapId: 'claude-ana', durum: 'hazir', kotaYuzdesi: 95,
      pencereler: [
        { ad: 'five_hour', kullanim: 0.64, sifirlanma: BES_SAAT },
        { ad: 'seven_day', kullanim: 0.84, sifirlanma: YEDI_GUN },
        { ad: 'seven_day_model:Fable', kullanim: 0.95, sifirlanma: YEDI_GUN },
      ],
    }, true);
    const satir = db.get<{ windows_json: string; health: string }>(
      'SELECT windows_json, health FROM account_state WHERE account_id = ?', 'claude-ana',
    );
    const pencereler = JSON.parse(satir?.windows_json ?? '{}') as Record<string, { kullanim: number; sifirlanma: number }>;
    expect(satir?.health).toBe('hazir');
    expect(Object.keys(pencereler).sort()).toEqual(['five_hour', 'seven_day', 'seven_day_model:Fable']);
    expect(pencereler['five_hour']).toMatchObject({ kullanim: 0.64, sifirlanma: BES_SAAT });
    expect(pencereler['seven_day']).toMatchObject({ kullanim: 0.84, sifirlanma: YEDI_GUN });
    expect(k.haftalik('claude-ana')).toBe(0.84);
    expect(k.gorunum('claude-ana', 'claude', esikli(0.9))).toMatchObject({ ofisDurUstunde: false, haftalik: 0.84 });
    expect(k.gorunum('claude-ana', 'claude', esikli(0.8)).ofisDurUstunde).toBe(true);
  });

  it('yeni pencere yoklaması eski enDolu özetini ve kaybolan model penceresini atar', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    k.yoklamaYaz('claude-ana', { hesapId: 'claude-ana', durum: 'hazir', kotaYuzdesi: 50 }, true);
    k.yoklamaYaz('claude-ana', {
      hesapId: 'claude-ana', durum: 'hazir',
      pencereler: [{ ad: 'seven_day_model:Eski', kullanim: 0.5, sifirlanma: YEDI_GUN }],
    }, true);
    k.yoklamaYaz('claude-ana', {
      hesapId: 'claude-ana', durum: 'hazir',
      pencereler: [{ ad: 'seven_day', kullanim: 0.2, sifirlanma: null }],
    }, true);
    expect(k.gorunum('claude-ana', 'claude', null).pencereler.map((p) => p.ad)).toEqual(['seven_day']);
  });

  it('tek modelin dolu kotası (Fable %95) genel %20 iken ofis durdurma eşiğini tetiklemez', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    k.yoklamaYaz('claude-ana', {
      hesapId: 'claude-ana', durum: 'hazir',
      pencereler: [
        { ad: 'seven_day', kullanim: 0.2, sifirlanma: YEDI_GUN },
        { ad: 'seven_day_model:Fable', kullanim: 0.95, sifirlanma: YEDI_GUN },
        { ad: 'seven_day_sonnet', kullanim: 0.97, sifirlanma: YEDI_GUN },
      ],
    }, true);
    expect(k.gorunum('claude-ana', 'claude', esikli(0.9))).toMatchObject({ haftalik: 0.2, ofisDurUstunde: false });
  });

  it('yanıtta artık olmayan sabit model penceresi (seven_day_sonnet) silinir', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    k.yoklamaYaz('claude-ana', {
      hesapId: 'claude-ana', durum: 'hazir',
      pencereler: [
        { ad: 'seven_day', kullanim: 0.1, sifirlanma: YEDI_GUN },
        { ad: 'seven_day_sonnet', kullanim: 0.96, sifirlanma: YEDI_GUN },
      ],
    }, true);
    k.yoklamaYaz('claude-ana', {
      hesapId: 'claude-ana', durum: 'hazir', pencereler: [{ ad: 'seven_day', kullanim: 0.12, sifirlanma: YEDI_GUN }],
    }, true);
    expect(k.gorunum('claude-ana', 'claude', null).pencereler.map((p) => p.ad)).toEqual(['seven_day']);
    expect(k.haftalik('claude-ana')).toBe(0.12);
  });

  it('yoklama süren rejected pencereyi ezmez; sonraki allowed olayı limiti kaldırmaz', () => {
    const db = testDb();
    let saat = SAAT;
    const k = new HesapKotasi(db, () => saat);
    k.kosuGozlemi({
      type: 'rate_limit', provider: 'claude', accountId: 'claude-ana', runId: 'r', seq: 0, ts: SAAT, window: 'five_hour', status: 'rejected',
      utilization: 1, resetsAt: BES_SAAT / 1000,
    });
    expect(k.uygunMu('claude-ana')).toBe(false);
    // Claude yoklaması son olaydan 'limitli' döner ve get_usage pencerelerini getirir (durum taşımaz).
    k.yoklamaYaz('claude-ana', {
      hesapId: 'claude-ana', durum: 'limitli', resetsAt: BES_SAAT / 1000,
      pencereler: [
        { ad: 'five_hour', kullanim: 1, sifirlanma: BES_SAAT },
        { ad: 'seven_day', kullanim: 0.4, sifirlanma: YEDI_GUN },
      ],
    }, true);
    k.kosuGozlemi({
      type: 'rate_limit', provider: 'claude', accountId: 'claude-ana', runId: 'r', seq: 0, ts: SAAT, window: 'seven_day', status: 'allowed',
      utilization: 0.4, resetsAt: YEDI_GUN / 1000,
    });
    expect(k.uygunMu('claude-ana')).toBe(false);
    expect(k.gorunum('claude-ana', 'claude', null).pencereler.find((p) => p.ad === 'five_hour')?.durum).toBe('rejected');
    saat = BES_SAAT + 1;
    expect(k.uygunMu('claude-ana')).toBe(true);
  });

  it('simdi.durum saklanan model penceresini (iki nokta içeren ad) eler değil, aynen okur', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    k.yoklamaYaz('claude-ana', {
      hesapId: 'claude-ana', durum: 'hazir',
      pencereler: [
        { ad: 'seven_day', kullanim: 0.84, sifirlanma: YEDI_GUN },
        { ad: 'seven_day_model:Fable', kullanim: 0.95, sifirlanma: YEDI_GUN },
      ],
    }, true);
    const [kota] = kotalariOku(db, esikli(0.9), SAAT, null);
    expect(kota?.pencereler.map((p) => p.ad)).toEqual(['seven_day', 'seven_day_model:Fable']);
  });

  it('model adı simdi.durum karakter kümesine indirgenir; boş kalan ad atlanır', () => {
    const p = kullanimPencereleri({
      rate_limits_available: true,
      rate_limits: { model_scoped: [
        { display_name: 'Opus (4.5)', utilization: 10, resets_at: '2026-11-27T08:00:00Z' },
        { display_name: '()', utilization: 20, resets_at: '2026-11-27T08:00:00Z' },
      ] },
    });
    expect(p.map((x) => x.ad)).toEqual(['seven_day_model:Opus 4.5']);
  });

  it('grup pencereleri (agy) ve kredi görünüme geçer; grup penceresi hesap geneli haftalığa girmez', () => {
    const k = new HesapKotasi(testDb(), () => SAAT);
    const kredi = { etkin: false, bakiye: 0, kullanim: null, sinirsiz: false };
    k.yoklamaYaz('agy-ana', {
      hesapId: 'agy-ana', durum: 'hazir', kredi,
      pencereler: [
        { ad: 'gemini-weekly', kullanim: 0.82, sifirlanma: YEDI_GUN, grup: 'Gemini Models' },
        { ad: 'gemini-argon-wtu-weekly', kullanim: 1, sifirlanma: YEDI_GUN, grup: 'Gemini 4 Argon' },
      ],
    }, true);
    const g = k.gorunum('agy-ana', 'agy', null);
    expect(g.pencereler).toEqual([
      { ad: 'gemini-weekly', kullanim: 0.82, sifirlanma: YEDI_GUN, durum: null, grup: 'Gemini Models' },
      { ad: 'gemini-argon-wtu-weekly', kullanim: 1, sifirlanma: YEDI_GUN, durum: null, grup: 'Gemini 4 Argon' },
    ]);
    expect(g).toMatchObject({ haftalik: null, not: null, kredi, saglik: 'hazir' });
    expect(HesapGorunumuSemasi.safeParse(g).success).toBe(true);
    expect(k.gorunum('yok', 'agy', null)).toMatchObject({ not: 'agy kota yüzdesi bilinmiyor', kredi: null });

    k.yoklamaYaz('codex-ana', {
      hesapId: 'codex-ana', durum: 'hazir', kotaYuzdesi: 19,
      pencereler: [{ ad: 'seven_day', kullanim: 0.19, sifirlanma: YEDI_GUN }],
    }, false);
    expect(k.gorunum('codex-ana', 'codex', null)).toMatchObject({ haftalik: 0.19, not: null, ofisDurUstunde: false });
  });

  it('kredi windows_json içinde kalıcıdır; koşu gözlemi korur; simdi.durum grup, kredi ve agy kullanımını taşır', () => {
    const db = testDb();
    const kredi = { etkin: true, bakiye: 12, kullanim: null, sinirsiz: false, ucretsizSifirlama: 2 };
    new HesapKotasi(db, () => SAAT).yoklamaYaz('agy-ana', {
      hesapId: 'agy-ana', durum: 'hazir', kredi,
      pencereler: [{ ad: 'gemini-5h', kullanim: 0.07, sifirlanma: BES_SAAT, grup: 'Gemini Models' }],
    }, true);
    // Yeniden başlatma: yeni örnek aynı veritabanından okur; kredi pencere sayılmaz.
    const k = new HesapKotasi(db, () => SAAT);
    k.kosuGozlemi({
      type: 'rate_limit', ts: SAAT, runId: 'r', seq: 1, provider: 'agy', accountId: 'agy-ana', status: 'allowed', window: 'five_hour',
    });
    const g = k.gorunum('agy-ana', 'agy', null);
    expect(g.kredi).toEqual(kredi);
    expect(g.pencereler.map(p => p.ad).sort()).toEqual(['five_hour', 'gemini-5h']);

    const veri = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
      hesaplar: [{ id: 'agy-ana', saglayici: 'agy', home: 'varsayilan' }],
    });
    const [q] = kotalariOku(db, veri, SAAT, null);
    expect(q?.kredi).toEqual(kredi);
    expect(q?.pencereler.find(p => p.ad === 'gemini-5h')).toMatchObject({ kullanim: 0.07, grup: 'Gemini Models' });
    expect(q?.pencereler.some(p => p.ad.startsWith('$'))).toBe(false);
  });
});
