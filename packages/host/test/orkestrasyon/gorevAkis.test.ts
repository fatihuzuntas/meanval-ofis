// `gorev.akis`: tek görevin koşu olayları DB'den sayfalı; başka görev ve ofis olayı dönmez, kayıt modunda içerik boş.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GOREV_AKIS_SONUC_SOZLESMESI, GorevAkisSonucuSemasi, KOSU_OLAY_TURLERI, type KayitliOlay, type Olay } from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { GorevDeposu } from '../../src/orkestrasyon/depo.js';
import { MAKS_SATIR_BAYT, satirYap } from '../../src/ipc/cerceve.js';
import {
  GOREV_AKIS_BAYT_BUTCESI, gorevAkisiOku, gorevAkisMetoduKaydet, ONCE_SQL, SON_SQL, TEK_OLAY_BAYT,
} from '../../src/orkestrasyon/gorevAkis.js';
import { testDb } from './yardimci.js';

const KANARYA = 'Selvi KANARYA akış metni';
const SOZLUK = { Selvi: 'Proje-A' };
let db: ReturnType<typeof testDb>;
let yazici: OlayYazici;
let mod: KayitModu;

function kosuKur(gorevId: string, adimId: string, kosuId: string, deneme = 1): void {
  const gorevler = new GorevDeposu(db);
  if (db.get('SELECT 1 AS v FROM task WHERE id = ?', gorevId) === undefined) gorevler.gorevEkle(gorevId, 'İş', 'calisan', 0);
  if (db.get('SELECT 1 AS v FROM step WHERE id = ?', adimId) === undefined) gorevler.adimEkle(adimId, gorevId, 'calisan', null, 'İş');
  gorevler.kosuEkle({
    id: kosuId, adimId, deneme, saglayici: 'claude', hesapId: 'hesap-gercek', model: 'sonnet', cwd: '/tmp',
    configHash: 'profil', yetenekProfili: '{}', kurumId: null, oturumId: null,
  });
}

let seq = 0;
const taban = (runId: string) => ({ ts: 1, provider: 'claude' as const, accountId: 'hesap-gercek', runId, seq: seq++ });
const metin = (runId: string, text = KANARYA): Olay => ({ ...taban(runId), type: 'text', text });

function yaz(...olaylar: Olay[]): KayitliOlay[] {
  for (const o of olaylar) yazici.yaz(o);
  return yazici.flush();
}

function oku(gorevId: string, ek: { onceId?: number; sinir?: number } = {}) {
  return GorevAkisSonucuSemasi.parse(gorevAkisiOku(db, mod, { gorevId, ...ek }));
}

beforeEach(() => {
  db = testDb();
  yazici = new OlayYazici(db);
  mod = new KayitModu({ takmaAdlar: () => SOZLUK });
  seq = 0;
  kosuKur('g1', 'a1', 'k1');
  kosuKur('g1', 'a1', 'k1b', 2);
  kosuKur('g2', 'a2', 'k2');
});
afterEach(() => {
  yazici.kapat();
  if (db.acik) db.kapat();
});

describe('gorev.akis', () => {
  it('yalnız görevin koşu olaylarını artan sırada döndürür; başka görev ve ofis olayı girmez', () => {
    const yazilan = yaz(
      { ...taban('k1'), type: 'started' },
      metin('k2'),
      { ts: 1, type: 'gorev.olustu', gorevId: 'g1' } as Olay,
      metin('k1'),
      { ...taban('k1b'), type: 'tool_use', phase: 'start', kind: 'subagent', ad: 'Agent', ozet: 'alt', araId: 't1' },
      { ...taban('k1b'), type: 'tool_use', phase: 'start', kind: 'read', ad: 'Read', ozet: 'a.ts', ustAraId: 't1' },
    );
    const s = oku('g1');
    expect(s.dahaVar).toBe(false);
    expect(s.olaylar.map(o => o.id)).toEqual([yazilan[0]!.id, yazilan[3]!.id, yazilan[4]!.id, yazilan[5]!.id]);
    expect(s.olaylar.every(o => 'runId' in o && (o.runId === 'k1' || o.runId === 'k1b'))).toBe(true);
    expect(s.olaylar[3]).toMatchObject({ type: 'tool_use', ad: 'Read', ustAraId: 't1' });
    expect(oku('g2').olaylar.map(o => o.id)).toEqual([yazilan[1]!.id]);
  });

  it('onceId ve sinir ile geriye sayfalar; dahaVar son sayfada düşer', () => {
    const ids = yaz(...Array.from({ length: 5 }, (_, i) => metin('k1', `m${i}`)), metin('k2')).slice(0, 5).map(o => o.id);
    const s1 = oku('g1', { sinir: 2 });
    expect(s1).toMatchObject({ dahaVar: true });
    expect(s1.olaylar.map(o => o.id)).toEqual(ids.slice(3));
    const s2 = oku('g1', { sinir: 2, onceId: s1.olaylar[0]!.id });
    expect(s2.olaylar.map(o => o.id)).toEqual(ids.slice(1, 3));
    expect(s2.dahaVar).toBe(true);
    const s3 = oku('g1', { sinir: 2, onceId: s2.olaylar[0]!.id });
    expect(s3).toMatchObject({ dahaVar: false });
    expect(s3.olaylar.map(o => o.id)).toEqual(ids.slice(0, 1));
    expect(oku('g1', { onceId: ids[0]! })).toEqual({ olaylar: [], dahaVar: false });
  });

  it('varsayılan sayfa 500; bilinmeyen görev boş liste', () => {
    yaz(...Array.from({ length: 501 }, (_, i) => metin('k1', `m${i}`)));
    const s = oku('g1');
    expect(s.olaylar).toHaveLength(500);
    expect(s.dahaVar).toBe(true);
    expect(s.olaylar.at(-1)).toMatchObject({ text: 'm500' });
    expect(oku('yok')).toEqual({ olaylar: [], dahaVar: false });
  });

  it('kayıt modunda içerik boş, tür ve koşu kimliği kalır, hesap opak', () => {
    yaz(
      metin('k1'),
      { ...taban('k1'), type: 'tool_use', phase: 'start', kind: 'subagent', ad: KANARYA, ozet: KANARYA, akisAdi: KANARYA },
      { ...taban('k1'), type: 'bilgi', tur: 'ilerleme', metin: KANARYA, araId: 't1' },
      {
        ...taban('k1'), type: 'done', rapor: KANARYA,
        soru: { sorular: [{ soru: KANARYA, coklu: false, secenekler: [{ etiket: KANARYA }, { etiket: 'b' }] }] },
      },
    );
    expect(JSON.stringify(oku('g1'))).toContain('KANARYA');
    mod.ayarla(true);
    const s = oku('g1');
    const metinler = JSON.stringify(s);
    expect(metinler).not.toContain('KANARYA');
    expect(metinler).not.toContain('Selvi');
    expect(metinler).not.toContain('hesap-gercek');
    expect(s.olaylar.map(o => o.type)).toEqual(['text', 'tool_use', 'bilgi', 'done']);
    expect(s.olaylar[0]).toMatchObject({ runId: 'k1', text: '' });
    expect(s.olaylar[1]).toMatchObject({ ad: '', ozet: '', akisAdi: '', kind: 'subagent' });
    expect(s.olaylar[3]).not.toHaveProperty('soru');
  });

  it('kayıt modunda sözlük yoksa fail-closed', () => {
    yaz(metin('k1'));
    mod = new KayitModu();
    mod.ayarla(true);
    expect(() => gorevAkisiOku(db, mod, { gorevId: 'g1' })).toThrow(expect.objectContaining({ kod: 'ic_hata' }));
  });

  it.each(['ozel', 'finans'])('%s görevde eski içerikli satır da boş döner', hassasiyet => {
    yaz(metin('k1'));
    db.run('UPDATE task SET sensitivity = ? WHERE id = ?', hassasiyet, 'g1');
    const s = oku('g1');
    expect(s.olaylar).toHaveLength(1);
    expect(JSON.stringify(s)).not.toContain('KANARYA');
  });

  it.each(['ozel', 'finans'])('kayıt modunda %s görev hiç satır döndürmez (abonelikle aynı)', hassasiyet => {
    yaz({ ...taban('k1'), type: 'started' }, { ...taban('k1'), type: 'tool_use', phase: 'start', kind: 'read', ad: 'Read', ozet: 'x' });
    db.run('UPDATE task SET sensitivity = ? WHERE id = ?', hassasiyet, 'g1');
    expect(oku('g1').olaylar).toHaveLength(2);
    mod.ayarla(true);
    expect(oku('g1')).toEqual({ olaylar: [], dahaVar: false });
  });

  it('sayfa bayt bütçesiyle kesilir; yanıt satırı 1 MB sınırının altında kalır ve sayfalar boşluksuz sürer', () => {
    const komut = `cat <<'EOF'\n${'x'.repeat(1600)}\nEOF`;
    const ids = yaz(...Array.from({ length: 1000 }, (_, i) => (
      { ...taban('k1'), type: 'tool_use', phase: 'start', kind: 'command', ad: 'Bash', ozet: `${i} ${komut}`, araId: `t${i}` } as Olay
    ))).map(o => o.id);
    const s1 = oku('g1', { sinir: 1000 });
    expect(s1.dahaVar).toBe(true);
    expect(s1.olaylar.length).toBeLessThan(1000);
    expect(Buffer.byteLength(JSON.stringify(s1))).toBeLessThanOrEqual(GOREV_AKIS_BAYT_BUTCESI + 64);
    expect(Buffer.byteLength(satirYap({ id: 1, ok: true, sonuc: s1 }))).toBeLessThan(MAKS_SATIR_BAYT);
    expect(s1.olaylar.at(-1)!.id).toBe(ids.at(-1));
    const gelen = [...s1.olaylar.map(o => o.id)];
    let onceId = s1.olaylar[0]!.id;
    for (let i = 0; i < 5; i++) {
      const s = oku('g1', { sinir: 1000, onceId });
      gelen.unshift(...s.olaylar.map(o => o.id));
      if (!s.dahaVar) break;
      onceId = s.olaylar[0]!.id;
    }
    expect(gelen).toEqual(ids);
  });

  it('tek başına çok büyük olayın metni kırpılır', () => {
    yaz(metin('k1', 'a'.repeat(2 * 1024 * 1024)), metin('k1', 'kisa'));
    const s = oku('g1');
    expect(s.olaylar).toHaveLength(2);
    expect(Buffer.byteLength(JSON.stringify(s.olaylar[0]))).toBeLessThanOrEqual(TEK_OLAY_BAYT);
    expect(s.olaylar[0]).toMatchObject({ type: 'text' });
    expect(s.olaylar[1]).toMatchObject({ text: 'kisa' });
  });

  it('sayfadaki tüm olaylar sığmazsa boş sayfa imleçle ilerler (takılmaz)', () => {
    const reddedilenler = Array.from({ length: 100 }, (_, i) => `${i} ${'r'.repeat(1000)}`);
    const [eski, buyuk] = yaz(metin('k1', 'eski'), { ...taban('k1'), type: 'done', rapor: '', reddedilenler } as Olay);
    const s1 = oku('g1', { sinir: 1 });
    expect(s1).toEqual({ olaylar: [], dahaVar: true, sonrakiOnceId: buyuk!.id });
    const s2 = oku('g1', { sinir: 1, onceId: s1.sonrakiOnceId! });
    expect(s2.olaylar.map(o => o.id)).toEqual([eski!.id]);
    expect(s2.dahaVar).toBe(false);
  });

  it('gövdeler küçük öbeklerle okunur; bütçe dolunca okuma durur, imleç taranan son kimlik', () => {
    const komut = 'y'.repeat(1700);
    yaz(...Array.from({ length: 1000 }, (_, i) => (
      { ...taban('k1'), type: 'tool_use', phase: 'start', kind: 'command', ad: 'Bash', ozet: `${i} ${komut}`, araId: `t${i}` } as Olay
    )));
    const casus = vi.spyOn(db, 'all');
    const s = oku('g1', { sinir: 1000 });
    const govde = casus.mock.calls.filter(c => /payload/.test(String(c[0])));
    casus.mockRestore();
    expect(s.dahaVar).toBe(true);
    expect(s.sonrakiOnceId).toBe(s.olaylar[0]!.id);
    expect(govde.every(c => c.length - 1 <= 50)).toBe(true);
    expect(govde.reduce((n, c) => n + c.length - 1, 0)).toBeLessThanOrEqual(s.olaylar.length + 50);
  });

  it('görev sonradan özel yapıldıysa geçmiş içeriksiz ve hassas işaretli döner', () => {
    yaz(metin('k1'), { ...taban('k1'), type: 'tool_use', phase: 'start', kind: 'read', ad: 'Read', ozet: KANARYA } as Olay);
    db.run("UPDATE task SET sensitivity = 'ozel' WHERE id = 'g1'");
    const s = oku('g1');
    expect(JSON.stringify(s)).not.toContain('KANARYA');
    expect(s.olaylar.every(o => (o as { hassas?: boolean }).hassas === true)).toBe(true);
  });

  it.each([['ilk sayfa', SON_SQL, false], ['önceki sayfa', ONCE_SQL, true]] as const)(
    'üretim sorgusu (%s) event tablosunu indeksle okur (tam tarama yok)',
    (_ad, sql, onceli) => {
      const params = onceli ? ['g1', ...KOSU_OLAY_TURLERI, 10, 2] : ['g1', ...KOSU_OLAY_TURLERI, 2];
      const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...params).map(s => s.detail);
      expect(plan.some(d => /^SEARCH e USING INDEX/.test(d))).toBe(true);
      expect(plan.some(d => /^SCAN e\b/.test(d))).toBe(false);
      expect(sql).not.toMatch(/payload/);
    },
  );

  it('yalnız UI için kaydedilir, parametreleri ve sinir üst sınırını doğrular', async () => {
    const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmaz.sock', kayitModu: mod, hostVersion: '1' });
    const casus = vi.spyOn(sunucu, 'metotKaydet');
    gorevAkisMetoduKaydet(sunucu, db);
    const kayitli = casus.mock.calls[0];
    if (!kayitli) throw new Error('Metot kaydedilmedi');
    expect(kayitli[0]).toBe('gorev.akis');
    expect(kayitli[2]).toEqual({ roller: ['ui'], sonuc: GOREV_AKIS_SONUC_SOZLESMESI });
    const baglam: IstekBaglami = {
      rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
      yanittanSonra: () => undefined, cerceveGonder: () => true,
    };
    yaz(metin('k1'));
    await expect(Promise.resolve(kayitli[1]({ gorevId: 'g1', sinir: 1000 }, baglam))).resolves.toMatchObject({ dahaVar: false });
    for (const p of [{ gorevId: 'g1', sinir: 1001 }, { gorevId: 'g1', sinir: 0 }, { gorevId: '' }, { gorevId: 'g1', onceId: 0 }, { gorevId: 'g1', ek: 1 }]) {
      expect(() => kayitli[1](p, baglam)).toThrow(expect.objectContaining({ kod: 'gecersiz_istek' }));
    }
  });
});
