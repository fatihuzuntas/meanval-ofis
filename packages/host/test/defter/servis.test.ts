import { DefterListeSonucuSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { DefterHatasi } from '../../src/defter/hata.js';
import { tasListele } from '../../src/defter/depo.js';
import { gitIlkSatiri, otomatikSatirlar, sirala } from '../../src/defter/otomatik.js';
import { DefterServisi, ilkCommitZamani } from '../../src/defter/servis.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { AYAR, dbKur, gorevEkle, kosuEkle } from './ortak.js';

let db: Db;
let ilkCommit: ReturnType<typeof vi.fn<(yol: string) => Promise<number | null>>>;
let servis: DefterServisi;

beforeEach(() => {
  db = dbKur();
  ilkCommit = vi.fn(async () => 1);
  servis = new DefterServisi({ db, etkin: () => AYAR, ofisYamlYolu: '/tmp/ofis.yaml', simdi: () => 999, ilkCommit });
});
afterEach(() => { db.kapat(); });

async function hataKodu(p: Promise<unknown> | (() => unknown)): Promise<string | undefined> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (hata) {
    if (hata instanceof DefterHatasi) return hata.kod;
    throw hata;
  }
  return undefined;
}

/**
 * Bir sayfayı listeler; görev sorgusunun döndürdüğü aday satır sayısını ve koşu toplamı yapılan
 * görev sayısını ölçer. Toplam, aynı sorgunun son SELECT'i `top` sayımıyla değiştirilerek bulunur:
 * LIMIT son SELECT'e taşınırsa `top` tüm görevleri toplar ve sayı büyür.
 */
async function sayfaOlc(p: Parameters<DefterServisi['liste']>[0]): Promise<{
  s: Awaited<ReturnType<DefterServisi['liste']>>; aday: number; toplanan: number;
}> {
  const all = vi.spyOn(db, 'all');
  try {
    const s = await servis.liste(p);
    const i = all.mock.calls.findIndex((c) => c[0].includes('WITH g AS'));
    const sonuc = all.mock.results[i];
    const [sql = '', ...parametreler] = all.mock.calls[i] ?? [];
    const kes = sql.lastIndexOf('SELECT g.*');
    const on = sql.slice(0, kes);
    const sayi = (on.match(/\?/g) ?? []).length;
    all.mockRestore();
    const [say] = kes < 0 ? [] : db.all<{ n: number }>(`${on} SELECT COUNT(*) AS n FROM top`, ...parametreler.slice(0, sayi));
    return { s, aday: sonuc?.type === 'return' ? (sonuc.value as unknown[]).length : -1, toplanan: say?.n ?? -1 };
  } finally {
    all.mockRestore();
  }
}

/** Bir sayfayı listeler; `project_milestone` sorgularının DB'den döndürdüğü toplam satır sayısını ölçer. */
async function tasOlc(p: Parameters<DefterServisi['liste']>[0]): Promise<{
  s: Awaited<ReturnType<DefterServisi['liste']>>; tas: number;
}> {
  const all = vi.spyOn(db, 'all');
  try {
    const s = await servis.liste(p);
    const tas = all.mock.calls.reduce((t, c, i) => {
      const sonuc = all.mock.results[i];
      return c[0].includes('FROM project_milestone') && sonuc?.type === 'return' ? t + (sonuc.value as unknown[]).length : t;
    }, 0);
    return { s, tas };
  } finally {
    all.mockRestore();
  }
}

describe('defter servisi', () => {
  it('otomatik, elle ve ilk commit satırlarını zamana göre azalan birleştirir; panel YAML’dan', async () => {
    gorevEkle(db, { id: 't1', zaman: 300 });
    db.run("INSERT INTO project_transition(project_id, from_status, to_status, at, source) VALUES ('lig', 'aktif', 'gecici', 100, 'kullanici')");
    servis.kaydet({ projeId: 'lig', zaman: 200, baslik: 'Toplantı', girdi: { tur: 'musteri_gorusmesi', kisi: 'Ali' } });
    servis.kaydet({ projeId: 'lig', zaman: 400, baslik: 'Sunucu', girdi: { tur: 'sunucu', panelId: 'pano1', asama: 'yayinda' } });
    const s = DefterListeSonucuSemasi.parse(await servis.liste({ projeId: 'lig' }));
    expect(s.gizli).toBe(false);
    expect(s.satirlar.map((x) => `${x.kaynak}:${x.icerik.tur}@${x.zaman}`)).toEqual([
      'elle:sunucu@400', 'otomatik:gorev@300', 'elle:musteri_gorusmesi@200', 'otomatik:durum@100', 'otomatik:git_ilk@1',
    ]);
    expect(s.panel).toEqual({ panelId: 'pano1', uygulama: 'lig-web' });
    expect(s.sonraki).toBeNull();
    expect(ilkCommit).toHaveBeenCalledWith('/tmp/lig');
  });

  it('limit ve `once` ile sayfalar; ilk commit önbellekten (git bir kez)', async () => {
    for (let i = 1; i <= 5; i++) gorevEkle(db, { id: `t${i}`, zaman: i * 100 });
    const ilk = await servis.liste({ projeId: 'lig', limit: 2 });
    expect(ilk.satirlar.map((x) => x.zaman)).toEqual([500, 400]);
    expect(ilk.sonraki).toBe(400);
    const ikinci = await servis.liste({ projeId: 'lig', limit: 10, once: 400 });
    expect(ikinci.satirlar.map((x) => x.zaman)).toEqual([300, 200, 100, 1]);
    expect(ikinci.sonraki).toBeNull();
    expect(ilkCommit).toHaveBeenCalledTimes(1);
  });

  it('`(zaman,id)` imleci aynı milisaniyedeki satırları atlamaz; eski `once` çalışmaya devam eder', async () => {
    for (const id of ['a', 'b', 'c', 'd']) gorevEkle(db, { id, zaman: 500 });
    gorevEkle(db, { id: 'e', zaman: 100 });
    const gorulen: string[] = [];
    let imlec: { once?: number; oncekiId?: string } = {};
    for (let tur = 0; tur < 10; tur++) {
      const s = await servis.liste({ projeId: 'lig', limit: 2, ...imlec });
      gorulen.push(...s.satirlar.map((x) => x.id));
      if (s.sonraki === null) break;
      imlec = { once: s.sonraki, ...(s.sonrakiId == null ? {} : { oncekiId: s.sonrakiId }) };
    }
    expect(gorulen).toEqual(['oto:gorev:d', 'oto:gorev:c', 'oto:gorev:b', 'oto:gorev:a', 'oto:gorev:e', 'oto:git_ilk:lig']);
    const eski = await servis.liste({ projeId: 'lig', once: 500 });
    expect(eski.satirlar.map((x) => x.id)).toEqual(['oto:gorev:e', 'oto:git_ilk:lig']);
  });

  it('`sorgu`: Türkçe/aksansız, çok sözcüklü VE, sayfalamadan önce uygulanır', async () => {
    gorevEkle(db, { id: 't1', zaman: 300, prompt: 'Giriş sayfasını DÜZELT' });
    gorevEkle(db, { id: 't2', zaman: 200, prompt: 'Rapor' });
    servis.kaydet({ projeId: 'lig', zaman: 250, baslik: 'İstanbul toplantısı', girdi: { tur: 'musteri_gorusmesi', kisi: 'Şükrü' } });
    const ids = async (sorgu: string, limit?: number) =>
      (await servis.liste({ projeId: 'lig', sorgu, ...(limit === undefined ? {} : { limit }) })).satirlar.map((x) => x.icerik.tur);
    expect(await ids('duzelt giris')).toEqual(['gorev']);
    expect(await ids('istanbul sukru')).toEqual(['musteri_gorusmesi']);
    expect(await ids('ISTANBUL')).toEqual(['musteri_gorusmesi']);
    expect(await ids('yok yok')).toEqual([]);
    const sayfa = await servis.liste({ projeId: 'lig', sorgu: 'gorev', limit: 1 });
    expect(sayfa.satirlar).toHaveLength(1);
    expect(sayfa.sonraki).not.toBeNull();
    expect((await servis.liste({ projeId: 'lig', sorgu: '   ' })).satirlar.length).toBeGreaterThan(3);
  });

  it('2.000 görevde her sayfa yalnız limit + 1 görev adayı işler ve yalnız onların koşularını toplar; sayfalar sınırsız referansla aynı', async () => {
    db.tx(() => {
      for (let i = 0; i < 2000; i++) {
        // Onar onar eşit zaman: aynı milisaniyede kimlik sırası belirleyici.
        gorevEkle(db, { id: `g${i}`, zaman: 1000 + Math.floor(i / 10), ...(i === 0 ? { prompt: 'Eski İstanbul raporu' } : {}) });
        if (i % 7 === 0) kosuEkle(db, { gorev: `g${i}`, id: `g${i}-r`, bas: i, bit: i + 3, maliyet: 0.1 });
      }
    });
    servis.kaydet({ projeId: 'lig', zaman: 1196, baslik: 'Elle not', girdi: { tur: 'not', metin: 'x' } });
    const referans = sirala([
      ...otomatikSatirlar(db, 'lig', undefined, AYAR), ...tasListele(db, 'lig', undefined), gitIlkSatiri('lig', 1),
    ]);
    expect(referans).toHaveLength(2002);
    const ilk = await sayfaOlc({ projeId: 'lig', limit: 50 });
    expect(ilk.aday).toBe(51);
    // Koşusu olan görevler (her 7'de bir) yalnız 51 aday içinden toplanır; 2.000'in tamamından değil.
    expect(ilk.toplanan).toBeGreaterThan(0);
    expect(ilk.toplanan).toBeLessThanOrEqual(8);
    expect(ilk.s.satirlar).toEqual(referans.slice(0, 50));
    expect(ilk.s.satirlar.some((x) => x.kaynak === 'elle')).toBe(true);
    const son = referans[49];
    expect([ilk.s.sonraki, ilk.s.sonrakiId]).toEqual([son?.zaman, son?.id]);
    const ikinci = await sayfaOlc({ projeId: 'lig', limit: 50, once: ilk.s.sonraki ?? 0, oncekiId: ilk.s.sonrakiId ?? '' });
    expect(ikinci.aday).toBe(51);
    expect(ikinci.s.satirlar).toEqual(referans.slice(50, 100));
    // Tüm sayfalar: kimlik ve sıra referansla aynı, hiçbir sayfa 51'den fazla görev adayı işlemez.
    const gorulen: string[] = [];
    let imlec: { once?: number; oncekiId?: string } = {};
    for (let tur = 0; tur < 100; tur++) {
      const { s, aday, toplanan } = await sayfaOlc({ projeId: 'lig', limit: 50, ...imlec });
      expect(aday).toBeLessThanOrEqual(51);
      expect(toplanan).toBeLessThanOrEqual(aday);
      gorulen.push(...s.satirlar.map((x) => x.id));
      if (s.sonraki === null) break;
      imlec = { once: s.sonraki, oncekiId: s.sonrakiId ?? '' };
    }
    expect(gorulen).toEqual(referans.map((x) => x.id));
    const bulunan = await servis.liste({ projeId: 'lig', sorgu: 'istanbul', limit: 5 });
    expect(bulunan.satirlar.map((x) => x.id)).toEqual(['oto:gorev:g0']);
  });

  it('aynı ms’de görev ve elle giriş: imleç her iki kaynakta da satır atlamaz, tekrar etmez', async () => {
    gorevEkle(db, { id: 'a', zaman: 500 });
    gorevEkle(db, { id: 'b', zaman: 500 });
    gorevEkle(db, { id: 'e', zaman: 100 });
    // Elle kimlikler: biri görev kimliklerinden büyük, biri küçük (sınır iki yönden denenir).
    for (const [yeni, baslik] of [['zz-elle', 'Büyük'], ['aa-elle', 'Küçük']] as const) {
      const { id } = servis.kaydet({ projeId: 'lig', zaman: 500, baslik, girdi: { tur: 'not', metin: baslik } });
      db.run('UPDATE project_milestone SET id = ? WHERE id = ?', yeni, id);
    }
    const referans = sirala([
      ...otomatikSatirlar(db, 'lig', undefined, AYAR), ...tasListele(db, 'lig', undefined), gitIlkSatiri('lig', 1),
    ]).map((x) => x.id);
    expect(referans).toEqual(['zz-elle', 'oto:gorev:b', 'oto:gorev:a', 'aa-elle', 'oto:gorev:e', 'oto:git_ilk:lig']);
    for (const limit of [1, 2, 3]) {
      const gorulen: string[] = [];
      let imlec: { once?: number; oncekiId?: string } = {};
      for (let tur = 0; tur < 10; tur++) {
        const { s, aday } = await sayfaOlc({ projeId: 'lig', limit, ...imlec });
        expect(aday).toBeLessThanOrEqual(limit + 1);
        gorulen.push(...s.satirlar.map((x) => x.id));
        if (s.sonraki === null) break;
        imlec = { once: s.sonraki, oncekiId: s.sonrakiId ?? '' };
      }
      expect(gorulen).toEqual(referans);
    }
    // Yalnız `once`: sınır katı, eşit ms'deki tüm satırlar dışarıda.
    expect((await servis.liste({ projeId: 'lig', once: 500 })).satirlar.map((x) => x.id)).toEqual(['oto:gorev:e', 'oto:git_ilk:lig']);
  });

  it('300 elle taşta her sayfa DB’den en çok limit + 1 taş okur; karma sayfalar sınırsız referansla aynı', async () => {
    db.tx(() => {
      for (let i = 0; i < 300; i++) {
        const { id } = servis.kaydet({
          projeId: 'lig', zaman: 2000 + Math.floor(i / 5), baslik: i === 0 ? 'Eski İstanbul toplantısı' : `Taş ${i}`,
          girdi: { tur: 'not', metin: 'x' },
        });
        db.run('UPDATE project_milestone SET id = ? WHERE id = ?', `m${String(i).padStart(3, '0')}`, id);
      }
      // Aynı milisaniyelerde görevler: kimlik sırası iki kaynağı karıştırır.
      for (let i = 0; i < 40; i++) gorevEkle(db, { id: `g${i}`, zaman: 2000 + Math.floor(i / 2) });
    });
    const referans = sirala([
      ...otomatikSatirlar(db, 'lig', undefined, AYAR), ...tasListele(db, 'lig', undefined), gitIlkSatiri('lig', 1),
    ]);
    expect(referans).toHaveLength(341);
    const gorulen: string[] = [];
    let imlec: { once?: number; oncekiId?: string } = {};
    for (let tur = 0; tur < 100; tur++) {
      const { s, tas } = await tasOlc({ projeId: 'lig', limit: 20, ...imlec });
      expect(tas).toBeLessThanOrEqual(21);
      if (tur < 2) expect(tas).toBe(21);
      gorulen.push(...s.satirlar.map((x) => x.id));
      if (s.sonraki === null) break;
      imlec = { once: s.sonraki, oncekiId: s.sonrakiId ?? '' };
    }
    expect(gorulen).toEqual(referans.map((x) => x.id));
    // Aramalı çağrı sınırsızdır: en eski taş Türkçe/aksansız eşleşir.
    const { s: bulunan, tas } = await tasOlc({ projeId: 'lig', sorgu: 'istanbul', limit: 5 });
    expect(bulunan.satirlar.map((x) => x.id)).toEqual(['m000']);
    expect(tas).toBe(300);
  });

  it('durum, eylem ve İş Kabul sayfayı aşınca her kaynak sorgusu en çok limit + 1 aday döndürür; sayfalar referansla aynı', async () => {
    const KAYNAK = { durum: 'FROM project_transition', eylem: 'FROM proposal', intake: 'FROM intake_session' } as const;
    db.tx(() => {
      gorevEkle(db, { id: 't', zaman: 1 });
      for (let i = 0; i < 60; i++) {
        // Aynı milisaniyelerde üç kaynak; 9/10, 99/100 kimlikleri metin olarak sıralanır.
        const at = 3000 + Math.floor(i / 6);
        db.run(`INSERT INTO project_transition(project_id, from_status, to_status, at, source)
          VALUES ('lig', 'aktif', ?, ?, 'kullanici')`, i === 8 ? 'bozuk' : 'gecici', at);
        db.run(`INSERT INTO proposal(id, task_id, run_id, kind, project_id, payload_json, status, decided_at)
          VALUES (?, 't', 'r', ?, 'lig', '{}', 'yurutuldu', ?)`, `p${i}`, i % 2 === 0 ? 'deploy' : 'git.push', at);
        db.run(`INSERT INTO intake_session(id, status, draft_json, missing_json, created_at, updated_at, session_json, local_project_id)
          VALUES (?, 'kaydedildi', '{}', '[]', ?, ?, '{}', 'lig')`, i === 0 ? 'eski-kabul' : `k${i}`, at, at);
      }
    });
    const referans = sirala([
      ...otomatikSatirlar(db, 'lig', undefined, AYAR), ...tasListele(db, 'lig', undefined), gitIlkSatiri('lig', 1),
    ]);
    expect(referans).toHaveLength(59 + 60 + 60 + 2);
    const all = vi.spyOn(db, 'all');
    const gorulen: string[] = [];
    let imlec: { once?: number; oncekiId?: string } = {};
    try {
      for (let tur = 0; tur < 100; tur++) {
        all.mockClear();
        const s = await servis.liste({ projeId: 'lig', limit: 10, ...imlec });
        for (const parca of Object.values(KAYNAK)) {
          const okunan = all.mock.calls.reduce((t, c, i) => {
            const r = all.mock.results[i];
            return c[0].includes(parca) && r?.type === 'return' ? t + (r.value as unknown[]).length : t;
          }, 0);
          // Bozuk geçiş yalnız kendi sayfasında bir satır fazla okutur.
          expect(okunan).toBeLessThanOrEqual(parca === KAYNAK.durum ? 12 : 11);
          if (tur === 0) expect(okunan).toBe(11);
        }
        gorulen.push(...s.satirlar.map((x) => x.id));
        if (s.sonraki === null) break;
        imlec = { once: s.sonraki, oncekiId: s.sonrakiId ?? '' };
      }
    } finally {
      all.mockRestore();
    }
    expect(gorulen).toEqual(referans.map((x) => x.id));
    expect(new Set(gorulen).size).toBe(gorulen.length);
    expect(gorulen).not.toContain('oto:durum:9');
    // Yalnız `once`: eşit zamandaki tüm kaynaklar dışarıda.
    const eski = await servis.liste({ projeId: 'lig', once: 3001, limit: 50 });
    expect(eski.satirlar.every((x) => x.zaman < 3001)).toBe(true);
    expect(eski.satirlar.map((x) => x.id)).toEqual(referans.filter((x) => x.zaman < 3001).map((x) => x.id));
    // Aramalı çağrı sınırsız: en eski İş Kabul kaydına ulaşır.
    const bulunan = await servis.liste({ projeId: 'lig', sorgu: 'eski-kabul', limit: 5 });
    expect(bulunan.satirlar.map((x) => x.id)).toEqual(['oto:intake:eski-kabul']);
  });

  it('bozuk taş elenirse ardından gelen geçerli taş aynı sayfada okunur', async () => {
    for (const [id, zaman] of [['c', 500], ['b', 400], ['a', 300]] as const) {
      const { id: yeni } = servis.kaydet({ projeId: 'lig', zaman, baslik: id, girdi: { tur: 'not', metin: id } });
      db.run('UPDATE project_milestone SET id = ? WHERE id = ?', id, yeni);
    }
    db.run('UPDATE project_milestone SET data_json = ? WHERE id = ?', '{"metin":5}', 'b');
    const ilk = await tasOlc({ projeId: 'lig', limit: 1 });
    expect(ilk.s.satirlar.map((x) => x.id)).toEqual(['c']);
    // İlk sayfa: limit + 1 = 2 satır (c, b), bozuk `b` elendi; eksik bir satır `b`'den sonra okundu (a).
    expect(ilk.tas).toBe(3);
    expect(tasListele(db, 'lig', undefined, 2).map((x) => x.id)).toEqual(['c', 'a']);
    const ikinci = await tasOlc({ projeId: 'lig', limit: 1, once: ilk.s.sonraki ?? 0, oncekiId: ilk.s.sonrakiId ?? '' });
    expect(ikinci.s.satirlar.map((x) => x.id)).toEqual(['a']);
    expect(ikinci.tas).toBe(2);
    expect(tasListele(db, 'lig', undefined).map((x) => x.id)).toEqual(['c', 'a']);
  });

  it('commit bulunamazsa aynı yol için git süreç boyunca bir kez denenir; yolsuz proje git çalıştırmaz', async () => {
    ilkCommit.mockResolvedValue(null);
    await servis.liste({ projeId: 'lig' });
    await servis.liste({ projeId: 'lig' });
    expect((await servis.liste({ projeId: 'ekin' })).panel).toBeNull();
    expect(ilkCommit).toHaveBeenCalledTimes(1);
  });

  it('bilinmeyen proje, tanımsız panel reddedilir; güncelleme revizyon denetimli', async () => {
    expect(await hataKodu(servis.liste({ projeId: 'yok' }))).toBe('proje_yok');
    expect(await hataKodu(() => servis.kaydet({ projeId: 'yok', zaman: 1, baslik: 'x', girdi: { tur: 'not', metin: '' } }))).toBe('proje_yok');
    expect(await hataKodu(() => servis.kaydet({
      projeId: 'lig', zaman: 1, baslik: 'x', girdi: { tur: 'sunucu', panelId: 'baska', asama: 'planlandi' },
    }))).toBe('panel_yok');
    const girdi = { tur: 'arayuz_oturumu', saglayici: 'claude', hesapId: 'c1', arayuz: 'claude-desktop', konu: 'Tasarım' } as const;
    const { id } = servis.kaydet({ projeId: 'lig', zaman: 1, baslik: 'Oturum', girdi });
    expect(servis.kaydet({ id, revizyon: 1, projeId: 'lig', zaman: 2, baslik: 'Oturum 2', girdi })).toEqual({ id, revizyon: 2 });
    expect(await hataKodu(() => servis.kaydet({ id, revizyon: 1, projeId: 'lig', zaman: 3, baslik: 'Eski', girdi }))).toBe('revizyon_degisti');
    expect(servis.sil({ id })).toEqual({ id, silindi: true });
  });

  it('ilkCommitZamani kök commitlerin en eskisini ms olarak döndürür; git hatasında null', async () => {
    const calistir = vi.fn<KomutCalistirici>(async () => ({ kod: 0, cikti: '200\n100\n' }));
    expect(await ilkCommitZamani('/', calistir)).toBe(100_000);
    expect(calistir.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(['log', '--max-parents=0', 'HEAD']));
    expect(await ilkCommitZamani('/', vi.fn(async () => ({ kod: 128, cikti: '' })))).toBeNull();
    expect(await ilkCommitZamani('/yok/boyle/bir/yol')).toBeNull();
  });
});
