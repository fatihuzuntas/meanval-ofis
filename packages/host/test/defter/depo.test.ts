import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { gitIlkOku, gitIlkYaz, tasEkle, tasGuncelle, tasListele, tasSil } from '../../src/defter/depo.js';
import { DefterHatasi } from '../../src/defter/hata.js';
import { dbKur } from './ortak.js';

let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

const TAS = { projeId: 'lig', zaman: 100, baslik: 'Alan adı', girdi: { tur: 'domain' as const, alanAdi: 'lig.app' } };

function kod(f: () => unknown): string | undefined {
  try {
    f();
  } catch (hata) {
    if (hata instanceof DefterHatasi) return hata.kod;
    throw hata;
  }
  return undefined;
}

describe('defter deposu', () => {
  it('ekler, `tur` kind sütununa ve geri kalanı data_json’a yazar; listede elle satır döner', () => {
    const { id, revizyon } = tasEkle(db, TAS, 5);
    expect(revizyon).toBe(1);
    expect(db.get('SELECT kind, data_json FROM project_milestone WHERE id = ?', id))
      .toEqual({ kind: 'domain', data_json: '{"alanAdi":"lig.app"}' });
    expect(tasListele(db, 'lig', undefined)).toEqual([{
      id, kaynak: 'elle', zaman: 100, baslik: 'Alan adı', revizyon: 1, icerik: { tur: 'domain', alanAdi: 'lig.app' },
    }]);
    expect(tasListele(db, 'lig', 100)).toEqual([]);
    expect(tasListele(db, 'ekin', undefined)).toEqual([]);
  });

  it('revizyon çakışması: eski revizyonla yazma reddedilir, başka proje bulunamadı sayılır', () => {
    const { id } = tasEkle(db, TAS, 5);
    expect(tasGuncelle(db, id, 1, { ...TAS, baslik: 'Yeni' }, 6)).toBe(2);
    expect(kod(() => tasGuncelle(db, id, 1, TAS, 7))).toBe('revizyon_degisti');
    expect(kod(() => tasGuncelle(db, id, 2, { ...TAS, projeId: 'ekin' }, 7))).toBe('bulunamadi');
    expect(kod(() => tasGuncelle(db, crypto.randomUUID(), 1, TAS, 7))).toBe('bulunamadi');
    expect(db.get('SELECT title, revision, updated_at FROM project_milestone')).toEqual({ title: 'Yeni', revision: 2, updated_at: 6 });
  });

  it('siler; revizyon verilip uyuşmazsa reddeder', () => {
    const { id } = tasEkle(db, TAS, 5);
    expect(kod(() => tasSil(db, id, 3))).toBe('revizyon_degisti');
    expect(tasSil(db, id, 1)).toBe(true);
    expect(tasSil(db, id, undefined)).toBe(false);
  });

  it('bozuk data_json’lu satır listeyi düşürmez', () => {
    tasEkle(db, TAS, 5);
    db.run(`INSERT INTO project_milestone(id, project_id, kind, at, title, data_json, created_at, updated_at)
      VALUES ('bozuk', 'lig', 'sunucu', 1, 'x', '{"panelId": 3}', 1, 1)`);
    expect(tasListele(db, 'lig', undefined).map((s) => s.baslik)).toEqual(['Alan adı']);
  });

  it('içeriği geçerli, revizyonu bozuk satır (revision = 0) atlanır; sağlam satır döner', () => {
    tasEkle(db, TAS, 5);
    db.run(`INSERT INTO project_milestone(id, project_id, kind, at, title, data_json, revision, created_at, updated_at)
      VALUES ('rev0', 'lig', 'domain', 50, 'x', '{"alanAdi":"x.app"}', 0, 1, 1)`);
    expect(tasListele(db, 'lig', undefined, 5).map((s) => s.baslik)).toEqual(['Alan adı']);
  });

  it('sınırlı okuma: aynı ms’de bozuk satırlar eksik kadar ek okumayla atlanır, imleçle her taş bir kez görünür', () => {
    // Defter sırası (id azalan): g geçerli, j okunamayan JSON, s şemaya uymayan geçerli JSON.
    // Şemadaki json_valid denetimi öncesinden kalmış bozuk kayıt taklidi.
    db.run('PRAGMA ignore_check_constraints = ON');
    const dizi = [['t9', 'g'], ['t8', 'g'], ['t7', 'j'], ['t6', 's'], ['t5', 'g'], ['t4', 'g'], ['t3', 'g'], ['t2', 'j'], ['t1', 'g'], ['t0', 's']];
    for (const [id = '', tur] of dizi) {
      const [kind, veri] = tur === 'g' ? ['domain', `{"alanAdi":"${id}.app"}`] : tur === 'j' ? ['domain', '{bozuk'] : ['sunucu', '{"panelId": 3}'];
      db.run(`INSERT INTO project_milestone(id, project_id, kind, at, title, data_json, created_at, updated_at)
        VALUES (?, 'lig', ?, 50, 'x', ?, 1, 1)`, id, kind, veri);
    }
    db.run('PRAGMA ignore_check_constraints = OFF');
    const gecerli = ['t9', 't8', 't5', 't4', 't3', 't1'];
    expect(tasListele(db, 'lig', undefined).map((s) => s.id)).toEqual(gecerli);
    const all = vi.spyOn(db, 'all');
    // Her çağrının `(kimlik, LIMIT)` parametreleri ve dönen ham satır sayısı.
    const cagrilar = (): [unknown, unknown, number][] => all.mock.calls.map((c, i) => {
      const r = all.mock.results[i];
      return [c[4], c[5], r?.type === 'return' ? (r.value as unknown[]).length : -1];
    });
    try {
      const ilk = tasListele(db, 'lig', undefined, 3);
      expect(ilk.map((s) => s.id)).toEqual(['t9', 't8', 't5']);
      expect(cagrilar()).toEqual([[null, 3, 3], ['t7', 1, 1], ['t6', 1, 1]]);
      const son = ilk.at(-1);
      expect(son).toBeDefined();
      all.mockClear();
      const ikinci = tasListele(db, 'lig', undefined, 3, { once: son?.zaman ?? 0, oncekiId: son?.id ?? '' });
      expect(ikinci.map((s) => s.id)).toEqual(['t4', 't3', 't1']);
      expect(cagrilar()).toEqual([['t5', 3, 3], ['t2', 1, 1]]);
      const gorulen = [...ilk, ...ikinci].map((s) => s.id);
      expect(new Set(gorulen).size).toBe(gorulen.length);
      expect(gorulen).toEqual(gecerli);
      // Son sayfa yalnız bozuk satırdan oluşur: dolu okuma sonrası boş okumayla biter.
      all.mockClear();
      expect(tasListele(db, 'lig', undefined, 1, { once: 50, oncekiId: 't1' })).toEqual([]);
      expect(cagrilar()).toEqual([['t1', 1, 1], ['t0', 1, 0]]);
      all.mockClear();
      expect(tasListele(db, 'lig', undefined, 3, { once: 50, oncekiId: 't1' })).toEqual([]);
      expect(cagrilar()).toEqual([['t1', 3, 1]]);
    } finally {
      all.mockRestore();
    }
  });

  it('ilk commit önbelleği yazılır, güncellenir, okunur', () => {
    expect(gitIlkOku(db, 'lig')).toBeNull();
    gitIlkYaz(db, 'lig', { yol: '/a', zaman: 10 }, 1);
    gitIlkYaz(db, 'lig', { yol: '/b', zaman: 20 }, 2);
    expect(gitIlkOku(db, 'lig')).toEqual({ yol: '/b', zaman: 20 });
  });
});
