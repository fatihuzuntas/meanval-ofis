import { DefterSatiriSemasi, type DefterIcerigi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { baslikKisalt, otomatikSatirlar } from '../../src/defter/otomatik.js';
import { AYAR, dbKur, gorevEkle, kosuEkle } from './ortak.js';

let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

function gorevIcerigi(id: string): Extract<DefterIcerigi, { tur: 'gorev' }> {
  const s = otomatikSatirlar(db, 'lig', undefined, AYAR).find((x) => x.id === `oto:gorev:${id}`);
  if (s?.icerik.tur !== 'gorev') throw new Error('görev satırı yok');
  return s.icerik;
}

describe('otomatik satırlar', () => {
  it('görev başına tek satır: son koşunun sağlayıcı/hesap/etiket/model/oturumu, tüm koşuların süre/maliyet/token toplamı', () => {
    gorevEkle(db, { id: 't1', zaman: 1000 });
    kosuEkle(db, { gorev: 't1', id: 'r1', saglayici: 'codex', hesap: 'x1', model: 'gpt', oturum: 'o1', bas: 1000, bit: 2000,
      maliyet: 0.5, tokIn: 10, tokOut: 5 });
    kosuEkle(db, { gorev: 't1', id: 'r2', saglayici: 'claude', hesap: 'c1', model: 'opus', oturum: 'o2', bas: 3000, bit: 5000,
      maliyet: 0.25, tokIn: 20, tokOut: 1 }, 2);
    const satirlar = otomatikSatirlar(db, 'lig', undefined, AYAR);
    expect(satirlar.filter((s) => s.icerik.tur === 'gorev')).toHaveLength(1);
    const s = satirlar[0];
    expect(DefterSatiriSemasi.parse(s)).toEqual(s);
    expect(s).toMatchObject({ id: 'oto:gorev:t1', kaynak: 'otomatik', zaman: 1000, baslik: 'Giriş sayfasını düzelt', revizyon: null });
    expect(gorevIcerigi('t1')).toEqual({
      tur: 'gorev', gorevId: 't1', durum: 'bitti', arayuz: 'masaustu', gizli: false, saglayici: 'claude', hesapId: 'c1',
      hesapEtiket: 'İş hesabı', model: 'opus', oturumId: 'o2', sureMs: 4000, maliyetUsd: 0.75, tokenGirdi: 30, tokenCikti: 6,
      kosuSayisi: 2,
    });
  });

  it('arayüz: mobil_is → cep, rutin kaynağı → rutin, aksi masaüstü; etiketsiz hesap null', () => {
    gorevEkle(db, { id: 'cep', zaman: 1 });
    db.run("INSERT INTO mobil_is(gorev_id, islem_id, son_asama) VALUES ('cep', 'i1', 'bitti')");
    gorevEkle(db, { id: 'rut', zaman: 2, kaynak: 'rutin' });
    kosuEkle(db, { gorev: 'rut', id: 'rr', saglayici: 'codex', hesap: 'x1' });
    gorevEkle(db, { id: 'kosusuz', zaman: 3 });
    expect(gorevIcerigi('cep').arayuz).toBe('cep');
    expect(gorevIcerigi('rut')).toMatchObject({ arayuz: 'rutin', hesapId: 'x1', hesapEtiket: null, sureMs: null, maliyetUsd: null });
    expect(gorevIcerigi('kosusuz')).toMatchObject({
      arayuz: 'masaustu', saglayici: null, hesapId: null, model: null, oturumId: null, kosuSayisi: 0,
    });
  });

  it('`is` dışı hassasiyette prompt parçası gizli; başka projenin görevi gelmez', () => {
    gorevEkle(db, { id: 'oz', zaman: 1, hassasiyet: 'ozel', prompt: 'Gizli konu' });
    gorevEkle(db, { id: 'baska', zaman: 2, proje: 'ekin' });
    const satirlar = otomatikSatirlar(db, 'lig', undefined, AYAR);
    expect(satirlar.map((s) => s.id)).toEqual(['oto:gorev:oz']);
    expect(satirlar[0]?.baslik).toBeNull();
    expect(JSON.stringify(satirlar)).not.toContain('Gizli konu');
    expect(gorevIcerigi('oz').gizli).toBe(true);
  });

  it('durum geçişi, yürütülen push/deploy ve kaydedilmiş İş Kabul satırları; açık öneri ve taslak gelmez', () => {
    db.run("INSERT INTO project_transition(project_id, from_status, to_status, at, source) VALUES ('lig', 'aktif', 'arsiv', 50, 'kullanici')");
    db.run("INSERT INTO project_transition(project_id, from_status, to_status, at, source) VALUES ('lig', NULL, 'aktif', 10, 'icealim')");
    gorevEkle(db, { id: 't', zaman: 5 });
    for (const [id, kind, status, at] of [['p1', 'git.push', 'yurutuldu', 60], ['p2', 'deploy', 'yurutuldu', 70],
      ['p3', 'git.push', 'acik', null], ['p4', 'komut', 'yurutuldu', 80]] as const) {
      db.run(`INSERT INTO proposal(id, task_id, run_id, kind, project_id, payload_json, status, decided_at)
        VALUES (?, 't', 'r', ?, 'lig', '{}', ?, ?)`, id, kind, status, at);
    }
    for (const [id, status] of [['i1', 'kaydedildi'], ['i2', 'taslak']] as const) {
      db.run(`INSERT INTO intake_session(id, status, draft_json, missing_json, created_at, updated_at, session_json, local_project_id)
        VALUES (?, ?, '{}', '[]', 40, 40, '{}', 'lig')`, id, status);
    }
    const satirlar = otomatikSatirlar(db, 'lig', undefined, AYAR);
    const turler = satirlar.map((s) => `${s.icerik.tur}@${s.zaman}`).sort();
    expect(turler).toEqual(['durum@10', 'durum@50', 'eylem@60', 'eylem@70', 'gorev@5', 'intake@40']);
    expect(satirlar.find((s) => s.zaman === 10)?.icerik).toEqual({ tur: 'durum', onceki: null, durum: 'aktif', kaynak: 'icealim' });
    expect(satirlar.find((s) => s.zaman === 70)?.icerik).toEqual({ tur: 'eylem', eylem: 'deploy', gorevId: 't' });
    for (const s of satirlar) DefterSatiriSemasi.parse(s);
    // `once` hariç üst sınırdır.
    expect(otomatikSatirlar(db, 'lig', 50, AYAR).map((s) => s.zaman).sort((a, b) => a - b)).toEqual([5, 10, 40]);
  });

  it('aynı başlangıçlı denemelerde son koşu: adım sırası, sonra deneme numarası büyük olan', () => {
    gorevEkle(db, { id: 'es', zaman: 1 });
    kosuEkle(db, { gorev: 'es', id: 'e1', model: 'ilk', bas: 500, bit: 600 }, 1);
    kosuEkle(db, { gorev: 'es', id: 'e2', model: 'ikinci', bas: 500, bit: 700 }, 2);
    expect(gorevIcerigi('es')).toMatchObject({ model: 'ikinci', sureMs: 200, kosuSayisi: 2 });
    db.run(`INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status)
      VALUES ('es-s1', 'es', 1, 'e', 'lig', '', 'bitti')`);
    db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, model, cwd, config_hash, status, started_at)
      VALUES ('e3', 'es-s1', 1, 'codex', 'x1', 'sonraki-adim', '/yok', 'h', 'bitti', 500)`);
    expect(gorevIcerigi('es')).toMatchObject({ saglayici: 'codex', hesapId: 'x1', model: 'sonraki-adim', kosuSayisi: 3 });
  });

  it('sorgu sayısı görev sayısından bağımsız (1 ve 100 görev)', () => {
    function sorguSay(): number {
      const all = vi.spyOn(db, 'all');
      const get = vi.spyOn(db, 'get');
      otomatikSatirlar(db, 'lig', undefined, AYAR);
      const sayi = all.mock.calls.length + get.mock.calls.length;
      all.mockRestore();
      get.mockRestore();
      return sayi;
    }
    gorevEkle(db, { id: 'g0', zaman: 1 });
    kosuEkle(db, { gorev: 'g0', id: 'g0-r', bas: 1, bit: 2 });
    const tek = sorguSay();
    for (let i = 1; i < 100; i += 1) {
      gorevEkle(db, { id: `g${i}`, zaman: i + 1 });
      if (i % 2 === 0) kosuEkle(db, { gorev: `g${i}`, id: `g${i}-r`, bas: i, bit: i + 5, maliyet: 0.1 });
    }
    const yuz = sorguSay();
    expect(otomatikSatirlar(db, 'lig', undefined, AYAR).filter((s) => s.icerik.tur === 'gorev')).toHaveLength(100);
    expect(yuz).toBe(tek);
  });

  it('görev sınırı: sorgu proje süzgecinden sonra en yeni sınır kadar aday döndürür, eşit zamanda kimlik azalan', () => {
    gorevEkle(db, { id: 'baska', zaman: 9 }); // başka proje sınırı tüketmez
    db.run("UPDATE step SET project_id = 'ekin' WHERE task_id = 'baska'");
    for (const id of ['a', 'b', 'c', 'd']) gorevEkle(db, { id, zaman: 5 });
    gorevEkle(db, { id: 'eski', zaman: 1 });
    kosuEkle(db, { gorev: 'c', id: 'c-r1', bas: 10, bit: 20, maliyet: 0.5 });
    kosuEkle(db, { gorev: 'c', id: 'c-r2', bas: 30, bit: 50, maliyet: 0.25 }, 2);
    const all = vi.spyOn(db, 'all');
    const satirlar = otomatikSatirlar(db, 'lig', undefined, AYAR, 3);
    const i = all.mock.calls.findIndex((c) => c[0].includes('WITH g AS'));
    const sonuc = all.mock.results[i];
    all.mockRestore();
    expect(sonuc?.type === 'return' ? (sonuc.value as unknown[]).length : -1).toBe(3);
    expect(satirlar.map((s) => s.id)).toEqual(['oto:gorev:d', 'oto:gorev:c', 'oto:gorev:b']);
    expect(satirlar[1]?.icerik).toMatchObject({ sureMs: 40, maliyetUsd: 0.75, kosuSayisi: 2 });
    expect(otomatikSatirlar(db, 'lig', undefined, AYAR).filter((s) => s.icerik.tur === 'gorev')).toHaveLength(5);
  });

  it('durum sınırı: metin kimlik sırası (9 > 12), bozuk geçiş elenince son ham satırdan eksik kadar okunur; imleç SQL’de', () => {
    for (let i = 1; i <= 12; i++) {
      db.run(`INSERT INTO project_transition(project_id, from_status, to_status, at, source)
        VALUES ('lig', 'aktif', ?, 100, 'kullanici')`, i === 9 ? 'bozuk' : 'gecici');
    }
    db.run("INSERT INTO project_transition(project_id, to_status, at, source) VALUES ('ekin', 'aktif', 200, 'yaml')");
    const all = vi.spyOn(db, 'all');
    const durumlar = (siniri?: number, imlec?: { once: number; oncekiId: string }): { ids: string[]; okunan: number[] } => {
      all.mockClear();
      const ids = otomatikSatirlar(db, 'lig', undefined, AYAR, siniri, imlec)
        .filter((s) => s.icerik.tur === 'durum').map((s) => s.id);
      const okunan = all.mock.calls.flatMap((c, i) => {
        const r = all.mock.results[i];
        return c[0].includes('FROM project_transition') && r?.type === 'return' ? [(r.value as unknown[]).length] : [];
      });
      return { ids, okunan };
    };
    // 9 bozuk: ilk parti 9,8,7 → iki geçerli; eksik bir satır 7'den sonra okunur.
    expect(durumlar(3)).toEqual({ ids: ['oto:durum:8', 'oto:durum:7', 'oto:durum:6'], okunan: [3, 1] });
    expect(durumlar(2, { once: 100, oncekiId: 'oto:durum:2' })).toEqual({ ids: ['oto:durum:12', 'oto:durum:11'], okunan: [2] });
    expect(durumlar().ids).toHaveLength(11);
    all.mockRestore();
  });

  it('eylem ve İş Kabul sınırı: tam kimlik metin sırası, imleç sınırdan önce, süzgeçler korunur', () => {
    gorevEkle(db, { id: 't', zaman: 1 });
    for (const id of ['p9', 'p10', 'p11']) {
      db.run(`INSERT INTO proposal(id, task_id, run_id, kind, project_id, payload_json, status, decided_at)
        VALUES (?, 't', 'r', 'deploy', 'lig', '{}', 'yurutuldu', 70)`, id);
    }
    db.run(`INSERT INTO proposal(id, task_id, run_id, kind, project_id, payload_json, status, decided_at)
      VALUES ('p99', 't', 'r', 'komut', 'lig', '{}', 'yurutuldu', 70)`);
    for (const [id, status] of [['i9', 'kaydedildi'], ['i10', 'kaydedildi'], ['i99', 'taslak']] as const) {
      db.run(`INSERT INTO intake_session(id, status, draft_json, missing_json, created_at, updated_at, session_json, local_project_id)
        VALUES (?, ?, '{}', '[]', 40, 40, '{}', 'lig')`, id, status);
    }
    const tur = (tr: string, siniri?: number, imlec?: { once: number; oncekiId: string }): string[] =>
      otomatikSatirlar(db, 'lig', undefined, AYAR, siniri, imlec).filter((s) => s.icerik.tur === tr).map((s) => s.id);
    expect(tur('eylem', 2)).toEqual(['oto:eylem:p9', 'oto:eylem:p11']);
    expect(tur('eylem', 2, { once: 70, oncekiId: 'oto:eylem:p11' })).toEqual(['oto:eylem:p10']);
    expect(tur('intake', 1)).toEqual(['oto:intake:i9']);
    expect(tur('intake', 5, { once: 40, oncekiId: 'oto:intake:i9' })).toEqual(['oto:intake:i10']);
    // Yalnız `once`: eşit zaman dışarıda.
    expect(otomatikSatirlar(db, 'lig', 40, AYAR, 5).map((s) => s.id)).toEqual(['oto:gorev:t']);
  });

  it('başlık ilk satırdan kısaltılır', () => {
    expect(baslikKisalt('  \n')).toBeNull();
    expect(baslikKisalt('a'.repeat(300))?.length).toBe(120);
  });
});
