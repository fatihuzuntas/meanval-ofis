import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { tasListele } from '../../src/defter/depo.js';
import { gitIlkSatiri, otomatikSatirlar, sirala } from '../../src/defter/otomatik.js';
import { DefterServisi } from '../../src/defter/servis.js';
import { sorguSozcukleri, sorguyaUyar } from '../../src/defter/sorgu.js';
import { AYAR, dbKur, gorevEkle } from './ortak.js';

let db: Db;
let servis: DefterServisi;

beforeEach(() => {
  db = dbKur();
  servis = new DefterServisi({ db, etkin: () => AYAR, ofisYamlYolu: '/tmp/ofis.yaml', simdi: () => 999, ilkCommit: async () => 1 });
});
afterEach(() => { db.kapat(); });

type Liste = Parameters<DefterServisi['liste']>[0];

/** Sınırsız referans: tüm kaynaklar belleğe, defter sırası, sonra Türkçe eşleşme. */
function referans(sorgu: string): string[] {
  const sozcukler = sorguSozcukleri(sorgu);
  return sirala([
    ...otomatikSatirlar(db, 'lig', undefined, AYAR), ...tasListele(db, 'lig', undefined), gitIlkSatiri('lig', 1),
  ]).filter((s) => sorguyaUyar(s, sozcukler)).map((s) => s.id);
}

/** Bir sayfayı listeler; görev sorgusu çağrılarını ve her çağrının döndürdüğü aday sayısını ölçer. */
async function sayfaOlc(p: Liste): Promise<{ s: Awaited<ReturnType<DefterServisi['liste']>>; gorev: number[]; enCok: number }> {
  const all = vi.spyOn(db, 'all');
  try {
    const s = await servis.liste(p);
    const gorev: number[] = [];
    let enCok = 0;
    all.mock.calls.forEach((c, i) => {
      const r = all.mock.results[i];
      const n = r?.type === 'return' ? (r.value as unknown[]).length : -1;
      enCok = Math.max(enCok, n);
      if (c[0].includes('WITH g AS')) gorev.push(n);
    });
    return { s, gorev, enCok };
  } finally {
    all.mockRestore();
  }
}

/** Arama sayfalarını imleçle sonuna kadar gezer; her çağrının ≤ 100 aday döndürdüğünü denetler. */
async function hepsi(sorgu: string, limit: number): Promise<string[]> {
  const gorulen: string[] = [];
  let imlec: { once?: number; oncekiId?: string } = {};
  for (let tur = 0; tur < 1000; tur++) {
    const { s, enCok } = await sayfaOlc({ projeId: 'lig', sorgu, limit, ...imlec });
    expect(enCok).toBeLessThanOrEqual(100);
    gorulen.push(...s.satirlar.map((x) => x.id));
    if (s.sonraki === null) break;
    imlec = { once: s.sonraki, oncekiId: s.sonrakiId ?? '' };
  }
  return gorulen;
}

function tasEkle(id: string, zaman: number, baslik: string): void {
  const { id: yeni } = servis.kaydet({ projeId: 'lig', zaman, baslik, girdi: { tur: 'not', metin: baslik } });
  db.run('UPDATE project_milestone SET id = ? WHERE id = ?', id, yeni);
}

describe('defter araması parti parti okur', () => {
  it('yoğun eşleşmede ilk 100 görev adayı yeter, ikinci görev sorgusu çalışmaz; iki sayfa referansla aynı', async () => {
    db.tx(() => { for (let i = 0; i < 1000; i++) gorevEkle(db, { id: `g${String(i).padStart(4, '0')}`, zaman: 1000 + i }); });
    const ref = referans('giris duzelt');
    expect(ref).toHaveLength(1000);
    const ilk = await sayfaOlc({ projeId: 'lig', sorgu: 'GİRİŞ düzelt', limit: 20 });
    expect(ilk.gorev).toEqual([100]);
    expect(ilk.s.satirlar.map((x) => x.id)).toEqual(ref.slice(0, 20));
    expect([ilk.s.sonraki, ilk.s.sonrakiId]).toEqual([ilk.s.satirlar.at(-1)?.zaman, ref[19]]);
    const ikinci = await sayfaOlc({
      projeId: 'lig', sorgu: 'giris duzelt', limit: 20, once: ilk.s.sonraki ?? 0, oncekiId: ilk.s.sonrakiId ?? '',
    });
    expect(ikinci.gorev).toEqual([100]);
    expect(ikinci.s.satirlar.map((x) => x.id)).toEqual(ref.slice(20, 40));
  });

  it('seyrek eşleşmede üçüncü partideki İstanbul kaydı bulunur; her görev çağrısı en çok 100 aday', async () => {
    db.tx(() => {
      for (let i = 0; i < 250; i++) {
        gorevEkle(db, { id: `g${String(i).padStart(3, '0')}`, zaman: 1000 + i, ...(i === 10 ? { prompt: 'Eski İstanbul raporu' } : {}) });
      }
    });
    const { s, gorev } = await sayfaOlc({ projeId: 'lig', sorgu: 'istanbul', limit: 5 });
    expect(s.satirlar.map((x) => x.id)).toEqual(['oto:gorev:g010']);
    expect(s.sonraki).toBeNull();
    expect(gorev).toEqual([100, 100, 50]);
  });

  it('aynı ms’de karma kaynaklar, bozuk taşın ardındaki geçerli kayıt: tüm sayfalar referansla aynı', async () => {
    db.tx(() => {
      for (let i = 0; i < 260; i++) {
        const zaman = 5000 + Math.floor(i / 4);
        gorevEkle(db, { id: `g${i}`, zaman, prompt: i % 3 === 0 ? `Rapor ${i}` : 'Giriş' });
        tasEkle(`m${i}`, zaman, i % 5 === 0 ? `Rapor taşı ${i}` : 'Taş');
        db.run(`INSERT INTO project_transition(project_id, from_status, to_status, at, source)
          VALUES ('lig', 'aktif', 'gecici', ?, 'kullanici')`, zaman);
        db.run(`INSERT INTO intake_session(id, status, draft_json, missing_json, created_at, updated_at, session_json, local_project_id)
          VALUES (?, 'kaydedildi', '{}', '[]', ?, ?, '{}', 'lig')`, `rapor-${i}`, zaman, zaman);
      }
      // Bozuk taş, ardındaki geçerli eşleşmeyi gizlememeli.
      tasEkle('m-bozuk', 4000, 'Rapor bozuk');
      db.run('UPDATE project_milestone SET data_json = ? WHERE id = ?', '{"metin":5}', 'm-bozuk');
      tasEkle('m-gecerli', 4000 - 1, 'Rapor geçerli');
    });
    const ref = referans('rapor');
    expect(ref).toContain('m-gecerli');
    expect(ref).not.toContain('m-bozuk');
    for (const limit of [1, 7, 50]) expect(await hepsi('rapor', limit)).toEqual(ref);
    expect(await hepsi('taşı', 30)).toEqual(referans('tasi'));
    expect(await hepsi('gecerli', 3)).toEqual(['m-gecerli']);
  });

  it('SQLite sırasız seçimi tersine çevirse de görev partileri defter sırasıyla birleşir', async () => {
    db.tx(() => { for (let i = 0; i < 250; i++) gorevEkle(db, { id: `g${String(i).padStart(3, '0')}`, zaman: 1000 + i }); });
    const ref = referans('giris');
    db.run('PRAGMA reverse_unordered_selects = ON');
    expect(await hepsi('giris', 30)).toEqual(ref);
  });

  it('yalnız `once` ile arama sınırı katıdır; ilk commit de eşleşmeye girer', async () => {
    for (const id of ['a', 'b', 'c']) gorevEkle(db, { id, zaman: 500 });
    gorevEkle(db, { id: 'd', zaman: 400 });
    const s = await servis.liste({ projeId: 'lig', sorgu: 'giris', once: 500 });
    expect(s.satirlar.map((x) => x.id)).toEqual(['oto:gorev:d']);
    const git = await servis.liste({ projeId: 'lig', sorgu: 'git_ilk' });
    expect(git.satirlar.map((x) => x.id)).toEqual(['oto:git_ilk:lig']);
  });
});
