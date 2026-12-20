import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { HOST_KAPANISI_KODU, TerminalDepo, type YeniTerminalOturumu } from '../../src/terminal/depo.js';

let db: Db;
let depo: TerminalDepo;

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  depo = new TerminalDepo(db);
});

afterEach(() => {
  db.kapat();
});

const ornek = (ek: Partial<YeniTerminalOturumu> = {}): YeniTerminalOturumu => ({
  termId: '11111111-1111-4111-8111-111111111111',
  sessionId: '22222222-2222-4222-8222-222222222222',
  hedefTur: 'proje',
  hedefId: 'ai-ofis',
  hesapId: 'claude-ana',
  hassasiyet: 'is',
  baslangic: 1000,
  ...ek,
});

describe('TerminalDepo', () => {
  it('ekle, getir ve sessiondanGetir temel CRUD akışını yürütür', () => {
    const kayit = depo.ekle(ornek());
    expect(kayit).toEqual({
      termId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
      hedefTur: 'proje',
      hedefId: 'ai-ofis',
      hesapId: 'claude-ana',
      hassasiyet: 'is',
      durum: 'canli',
      baslangic: 1000,
      sonEtkinlik: 1000,
      bitis: null,
      cikisKodu: null,
    });
    expect(depo.getir(kayit.termId)).toEqual(kayit);
    expect(depo.sessiondanGetir(kayit.sessionId)).toEqual(kayit);
    expect(depo.getir('yok')).toBeUndefined();
    expect(depo.sessiondanGetir('yok')).toBeUndefined();
  });

  it('durumGuncelle bitiş/çıkış kodunu yazar, canlıya dönüşte sıfırlar', () => {
    const k = depo.ekle(ornek());
    expect(depo.durumGuncelle(k.termId, 'bitti', 0, 2500)).toBe(true);
    expect(depo.getir(k.termId)).toMatchObject({ durum: 'bitti', cikisKodu: 0, bitis: 2500 });

    expect(depo.durumGuncelle(k.termId, 'canli')).toBe(true);
    expect(depo.getir(k.termId)).toMatchObject({ durum: 'canli', cikisKodu: null, bitis: null });

    const once = Date.now();
    expect(depo.durumGuncelle(k.termId, 'kesildi')).toBe(true);
    const sonra = Date.now();
    const guncel = depo.getir(k.termId);
    expect(guncel?.durum).toBe('kesildi');
    expect(guncel?.cikisKodu).toBeNull();
    expect(guncel?.bitis).toBeGreaterThanOrEqual(once);
    expect(guncel?.bitis).toBeLessThanOrEqual(sonra);

    expect(depo.durumGuncelle('olmayan', 'bitti', 1)).toBe(false);
  });

  it('etkinlik son_etkinlik zamanını ilerletir ve geriye çekmez', () => {
    const k = depo.ekle(ornek({ baslangic: 1000 }));
    expect(depo.etkinlik(k.termId, 3000)).toBe(true);
    expect(depo.getir(k.termId)?.sonEtkinlik).toBe(3000);
    expect(depo.etkinlik(k.termId, 2000)).toBe(true);
    expect(depo.getir(k.termId)?.sonEtkinlik).toBe(3000);
    expect(depo.etkinlik('olmayan', 4000)).toBe(false);
  });

  it('term_id ve session_id benzersizdir; geçersiz alanlar reddedilir', () => {
    depo.ekle(ornek());
    expect(() => depo.ekle(ornek({ sessionId: '33333333-3333-4333-8333-333333333333' }))).toThrow();
    expect(() => depo.ekle(ornek({ termId: '44444444-4444-4444-8444-444444444444' }))).toThrow();
    expect(() => depo.ekle(ornek({
      termId: '55555555-5555-4555-8555-555555555555',
      sessionId: '66666666-6666-4666-8666-666666666666',
      hedefId: '../gizli',
    }))).toThrow();
    expect(() => depo.ekle(ornek({
      termId: '77777777-7777-4777-8777-777777777777',
      sessionId: '88888888-8888-4888-8888-888888888888',
      hesapId: '',
    }))).toThrow();
  });

  it('liste hedefTur, hedefId, hesapId ve sinir ile son_etkinlik DESC sıralar', () => {
    depo.ekle(ornek({ termId: 't1', sessionId: 's1', hedefTur: 'proje', hedefId: 'p1', hesapId: 'h1', baslangic: 100, sonEtkinlik: 100 }));
    depo.ekle(ornek({ termId: 't2', sessionId: 's2', hedefTur: 'proje', hedefId: 'p1', hesapId: 'h1', baslangic: 200, sonEtkinlik: 500 }));
    depo.ekle(ornek({ termId: 't3', sessionId: 's3', hedefTur: 'proje', hedefId: 'p1', hesapId: 'h2', baslangic: 300, sonEtkinlik: 400 }));
    depo.ekle(ornek({ termId: 't4', sessionId: 's4', hedefTur: 'kisisel', hedefId: 'vergi-2026', hesapId: 'h1', hassasiyet: 'ozel', baslangic: 150, sonEtkinlik: 600 }));

    expect(depo.liste().map((x) => x.termId)).toEqual(['t4', 't2', 't3', 't1']);
    expect(depo.liste({ hedefTur: 'proje', hedefId: 'p1', hesapId: 'h1' }).map((x) => x.termId)).toEqual(['t2', 't1']);
    expect(depo.liste({ hedefTur: 'kisisel' }).map((x) => x.termId)).toEqual(['t4']);
    expect(depo.liste({ hesapId: 'h2' }).map((x) => x.termId)).toEqual(['t3']);
    expect(depo.liste({ sinir: 2 }).map((x) => x.termId)).toEqual(['t4', 't2']);
    expect(depo.liste({ sinir: 0 })).toEqual([]);

    const plan = db.all<{ detail: string }>(
      `EXPLAIN QUERY PLAN SELECT term_id FROM terminal_oturumu
       WHERE hedef_tur = 'proje' AND hedef_id = 'p1' AND hesap_id = 'h1'
       ORDER BY son_etkinlik DESC LIMIT 10`,
    );
    expect(plan.map((p) => p.detail).join(' ')).toContain('terminal_oturumu_hedef');
  });

  it('acilistaKesilenleriIsaretle yalnız canlı oturumları kesildi yapar ve sayısını döner', () => {
    depo.ekle(ornek({ termId: 't-canli-1', sessionId: 's-c1', baslangic: 100, sonEtkinlik: 120 }));
    depo.ekle(ornek({ termId: 't-canli-2', sessionId: 's-c2', baslangic: 200, sonEtkinlik: 250 }));
    depo.ekle(ornek({ termId: 't-bitti', sessionId: 's-b', durum: 'bitti', baslangic: 50, bitis: 90, cikisKodu: 0 }));
    depo.ekle(ornek({ termId: 't-kesildi', sessionId: 's-k', durum: 'kesildi', baslangic: 60, bitis: 80 }));

    expect(depo.acilistaKesilenleriIsaretle(9999)).toBe(2);
    expect(depo.getir('t-canli-1')).toMatchObject({ durum: 'kesildi', bitis: 9999, cikisKodu: null, sonEtkinlik: 120 });
    expect(depo.getir('t-canli-2')).toMatchObject({ durum: 'kesildi', bitis: 9999, cikisKodu: null, sonEtkinlik: 250 });
    expect(depo.getir('t-bitti')).toMatchObject({ durum: 'bitti', bitis: 90, cikisKodu: 0 });
    expect(depo.getir('t-kesildi')).toMatchObject({ durum: 'kesildi', bitis: 80, cikisKodu: null });

    expect(depo.acilistaKesilenleriIsaretle(10000)).toBe(0);
  });

  it('host kapanışında kesilen (işaretli) satırlar sonraki açılışta bir kez sayılır, işaret temizlenir', () => {
    depo.ekle(ornek({ termId: 't-canli', sessionId: 's-c', baslangic: 100 }));
    depo.ekle(ornek({ termId: 't-kapanis-1', sessionId: 's-k1', baslangic: 100 }));
    depo.ekle(ornek({ termId: 't-kapanis-2', sessionId: 's-k2', baslangic: 100 }));
    depo.ekle(ornek({ termId: 't-eski', sessionId: 's-e', durum: 'kesildi', baslangic: 60, bitis: 80 }));
    // hepsiniKapat: düzgün kapanış satırları işaretle kesildi yazar.
    depo.durumGuncelle('t-kapanis-1', 'kesildi', HOST_KAPANISI_KODU, 500);
    depo.durumGuncelle('t-kapanis-2', 'kesildi', HOST_KAPANISI_KODU, 500);
    // 1 çöken (canli) + 2 düzgün kapanış; eski bildirilmiş kesildi sayılmaz.
    expect(depo.acilistaKesilenleriIsaretle(9999)).toBe(3);
    expect(depo.getir('t-kapanis-1')).toMatchObject({ durum: 'kesildi', bitis: 500, cikisKodu: null });
    expect(depo.getir('t-eski')).toMatchObject({ durum: 'kesildi', bitis: 80, cikisKodu: null });
    expect(depo.acilistaKesilenleriIsaretle(10000)).toBe(0);
  });

  it('sessionGuncelle başka terminalin satırını silmez ve devralmaz; çakışmasız kimlikte kendi satırını günceller', () => {
    depo.ekle(ornek({ termId: 't-ben', sessionId: 's-ben' }));
    depo.ekle(ornek({ termId: 't-eski', sessionId: 's-eski', durum: 'bitti', bitis: 90, cikisKodu: 0 }));
    depo.ekle(ornek({ termId: 't-canli', sessionId: 's-canli' }));

    expect(depo.sessionGuncelle('t-ben', 's-eski')).toBe(false);
    expect(depo.sessionGuncelle('t-ben', 's-canli')).toBe(false);
    expect(depo.getir('t-eski')).toMatchObject({ sessionId: 's-eski', durum: 'bitti' });
    expect(depo.getir('t-canli')).toMatchObject({ sessionId: 's-canli', durum: 'canli' });
    expect(depo.getir('t-ben')?.sessionId).toBe('s-ben');

    expect(depo.sessionGuncelle('t-ben', 's-ben')).toBe(true);
    expect(depo.sessionGuncelle('t-ben', 's-yeni')).toBe(true);
    expect(depo.getir('t-ben')?.sessionId).toBe('s-yeni');
    expect(depo.sessionGuncelle('t-yok', 's-baska')).toBe(false);
  });

  it('tabloda prompt, başlık, terminal baytı veya SDK özeti sütunu yoktur', () => {
    const sutunlar = db.all<{ name: string }>('PRAGMA table_info(terminal_oturumu)').map((s) => s.name);
    for (const yasak of ['prompt', 'baslik', 'title', 'summary', 'ozet', 'veri', 'output', 'buffer']) {
      expect(sutunlar).not.toContain(yasak);
    }
  });
});
