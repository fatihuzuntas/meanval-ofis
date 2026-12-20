// Görev canlı akışının saf üreticisi: olaylardan kronolojik satırlar.
import type { KayitliOlay } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { akisSatirlari } from '../../src/renderer/sekmeler/gorev/akisSatirlari.js';
import { AKIS_EN_DERIN, type AkisSatiri } from '../../src/renderer/sekmeler/gorev/akisTurleri.js';

const o = (id: number, type: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  ({ id, ts: 1000 + id * 10, type, gorevId: 'g1', runId: 'r1', provider: 'claude', accountId: 'h1', seq: id, ...ek }) as unknown as KayitliOlay;
const bas = (id: number, araId: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  o(id, 'tool_use', { phase: 'start', kind: 'command', ad: 'Bash', ozet: `ls ${araId}`, araId, ...ek });
const son = (id: number, araId: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  o(id, 'tool_use', { phase: 'end', kind: 'command', ad: 'Bash', ozet: `ls ${araId}`, araId, ok: true, ...ek });

type Arac = Extract<AkisSatiri, { tur: 'arac' }>;
const araclar = (s: AkisSatiri[]): Arac[] => s.filter((x): x is Arac => x.tur === 'arac');

describe('akisSatirlari', () => {
  it('koşu, metin, düşünce ve not satırları sırayla; ofis olayları ve boş metin satır üretmez', () => {
    const s = akisSatirlari([
      o(1, 'gorev.basladi'), o(2, 'started'), o(3, 'reasoning', { text: 'Düşünüyorum' }),
      o(4, 'text', { text: 'Merhaba' }), o(5, 'text', { text: 'ikinci' }), o(6, 'text', { text: '   ' }),
      o(7, 'bilgi', { tur: 'mesaj', metin: 'Ara mesaj iletildi' }), o(8, 'bilgi', { tur: 'mcp', metin: '' }),
      o(9, 'usage', { in: 1, out: 1 }), o(10, 'error', { mesaj: 'patladı', kurtarilabilir: false }),
      o(11, 'error', { mesaj: '', kurtarilabilir: false }), o(12, 'bilgi', { tur: 'kesildi', metin: 'Tur kesildi' }),
      o(13, 'done', { rapor: 'tamam' }), o(14, 'gorev.bitti'),
    ]);
    expect(s.map((x) => [x.id, x.tur])).toEqual([
      [2, 'kosu'], [3, 'dusunce'], [4, 'metin'], [5, 'metin'], [7, 'not'], [10, 'not'], [11, 'kosu'], [12, 'kosu'], [13, 'kosu'],
    ]);
    expect(s[0]).toMatchObject({ tur: 'kosu', olay: 'basladi', runId: 'r1', derinlik: 0 });
    expect(s[4]).toMatchObject({ tur: 'not', seviye: 'bilgi', metin: 'Ara mesaj iletildi' });
    expect(s[5]).toMatchObject({ tur: 'not', seviye: 'hata', metin: 'patladı' });
    expect(s[6]).toMatchObject({ tur: 'kosu', olay: 'hata', metin: '' });
    expect(s[7]).toMatchObject({ tur: 'kosu', olay: 'kesildi', metin: 'Tur kesildi' });
    expect(s[8]).toMatchObject({ tur: 'kosu', olay: 'bitti' });
  });

  it('araç başla + bitti tek satırda; süre, ret ve başarısızlık', () => {
    const s = araclar(akisSatirlari([
      bas(1, 'a'), son(3, 'a'),
      bas(4, 'b'), son(5, 'b', { ok: false }),
      bas(6, 'c'), son(9, 'c', { ok: false, reddedildi: true }),
      bas(10, 'd'),
    ]));
    expect(s.map((x) => [x.araId, x.durum, x.sureMs])).toEqual([
      ['a', 'tamam', 20], ['b', 'basarisiz', 10], ['c', 'reddedildi', 30], ['d', 'suruyor', null],
    ]);
    expect(s[0]).toMatchObject({ ad: 'Bash', ozet: 'ls a', kind: 'command', akisAdi: null, ilerleme: null });
  });

  it('başlangıcı olmayan bitiş ve araId yok: kendi satırı, eşleme yok', () => {
    const s = araclar(akisSatirlari([
      son(2, 'yok'),
      o(3, 'tool_use', { phase: 'start', kind: 'read', ad: 'Read', ozet: 'x' }),
      o(4, 'tool_use', { phase: 'end', kind: 'read', ad: 'Read', ozet: 'x', ok: true }),
    ]));
    expect(s.map((x) => [x.id, x.araId, x.durum, x.sureMs])).toEqual([
      [2, 'yok', 'tamam', null], [3, null, 'suruyor', null], [4, null, 'tamam', null],
    ]);
  });

  it('iki koşuda aynı araId ayrı satırdır', () => {
    const s = araclar(akisSatirlari([
      bas(1, 'x'), bas(2, 'x', { runId: 'r2' }), son(3, 'x', { runId: 'r2' }),
    ]));
    expect(s.map((x) => [x.runId, x.durum])).toEqual([['r1', 'suruyor'], ['r2', 'tamam']]);
  });

  it('iç içe araçlar girintilenir; üst yoksa 0, döngüde 0, tavan AKIS_EN_DERIN', () => {
    const zincir = Array.from({ length: 7 }, (_, i) => bas(i + 1, `z${i}`, i === 0 ? {} : { ustAraId: `z${i - 1}` }));
    const s = araclar(akisSatirlari([
      ...zincir,
      bas(20, 'yetim', { ustAraId: 'hic' }),
      bas(21, 'd1', { ustAraId: 'd2' }), bas(22, 'd2', { ustAraId: 'd1' }),
      bas(23, 'baska', { runId: 'r2', ustAraId: 'z0' }),
    ]));
    const derin = Object.fromEntries(s.map((x) => [x.araId, x.derinlik]));
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => derin[`z${i}`])).toEqual([0, 1, 2, 3, AKIS_EN_DERIN, AKIS_EN_DERIN, AKIS_EN_DERIN]);
    expect(derin['yetim']).toBe(0);
    expect(derin['d1']).toBe(0);
    expect(derin['d2']).toBe(0);
    expect(derin['baska']).toBe(0); // üst başka koşuda
  });

  it('iş akışı adı ve ilerleme eki aynı (runId, araId) satırına yazılır', () => {
    const s = akisSatirlari([
      bas(1, 'w', { kind: 'subagent', ad: 'deploy', ozet: 'Dağıtım', akisAdi: 'deploy' }),
      o(2, 'bilgi', { tur: 'ilerleme', araId: 'w', metin: 'Derleniyor · 3 araç' }),
      o(3, 'bilgi', { tur: 'ilerleme', araId: 'yok', metin: 'kimsesiz' }),
      o(4, 'bilgi', { tur: 'ilerleme', araId: 'w', runId: 'r2', metin: 'başka koşu' }),
      o(5, 'bilgi', { tur: 'ilerleme', araId: 'w', metin: 'Test · 5 araç' }),
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ tur: 'arac', akisAdi: 'deploy', ilerleme: 'Test · 5 araç' });
  });

  it('TodoWrite: ilk listede tümü, sonra yalnız yeni ya da durumu değişen; değişmezse satır yok', () => {
    const liste = (id: number, yapilacaklar: unknown): KayitliOlay => o(id, 'bilgi', { tur: 'yapilacaklar', metin: '', yapilacaklar });
    const s = akisSatirlari([
      liste(1, [{ metin: 'A', durum: 'suruyor' }, { metin: 'B', durum: 'bekliyor' }]),
      liste(2, [{ metin: 'A', durum: 'bitti' }, { metin: 'B', durum: 'bekliyor' }, { metin: 'C', durum: 'bekliyor' }]),
      liste(3, [{ metin: 'A', durum: 'bitti' }, { metin: 'B', durum: 'bekliyor' }, { metin: 'C', durum: 'bekliyor' }]),
      o(4, 'bilgi', { tur: 'yapilacaklar', metin: '' }),
    ]);
    expect(s.map((x) => (x.tur === 'yapilacak' ? x.degisenler : null))).toEqual([
      [{ metin: 'A', durum: 'suruyor' }, { metin: 'B', durum: 'bekliyor' }],
      [{ metin: 'A', durum: 'bitti' }, { metin: 'C', durum: 'bekliyor' }],
    ]);
  });

  it('TodoWrite: alt ajan listesi ana listeyi bozmaz; fark koşu başına ayrı', () => {
    const liste = (id: number, yapilacaklar: unknown, ek: Record<string, unknown> = {}): KayitliOlay =>
      o(id, 'bilgi', { tur: 'yapilacaklar', metin: '', yapilacaklar, ...ek });
    const abc = (a: string) => [{ metin: 'A', durum: a }, { metin: 'B', durum: 'bekliyor' }, { metin: 'C', durum: 'bekliyor' }];
    const s = akisSatirlari([
      liste(1, abc('bekliyor')),
      liste(2, [{ metin: 'X', durum: 'bekliyor' }, { metin: 'Y', durum: 'bekliyor' }], { ustAraId: 'tu-agent' }),
      liste(3, abc('bitti')),
      liste(4, [{ metin: 'X', durum: 'bitti' }, { metin: 'Y', durum: 'bekliyor' }], { ustAraId: 'tu-agent' }),
      liste(5, abc('bitti'), { runId: 'r2' }),
    ]);
    expect(s.map((x) => (x.tur === 'yapilacak' ? x.degisenler.map((d) => d.metin) : null))).toEqual([
      ['A', 'B', 'C'], ['X', 'Y'], ['A'], ['X'], ['A', 'B', 'C'],
    ]);
  });

  it('done.soru geçerliyse bitti satırından sonra soru satırı; geçersizse yok', () => {
    const soru = { sorular: [{ soru: 'Hangisi?', coklu: false, secenekler: [{ etiket: 'A' }, { etiket: 'B' }] }] };
    const s = akisSatirlari([o(1, 'done', { rapor: 'r', soru }), o(2, 'done', { rapor: 'r', runId: 'r2', soru: { sorular: [] } })]);
    expect(s.map((x) => x.tur)).toEqual(['kosu', 'soru', 'kosu']);
    expect(s[1]).toMatchObject({ id: 1, tur: 'soru', soru });
  });

  it('onay: bekliyor → izin / ret / claude.ai (uzak); eşleşmeyen sonuç yok sayılır', () => {
    const bekle = (id: number, reqId: string): KayitliOlay => o(id, 'waiting_permission', { reqId, tur: 'komut', ozet: `iş ${reqId}` });
    const coz = (id: number, reqId: string, ek: Record<string, unknown>): KayitliOlay => o(id, 'permission_resolved', { reqId, ...ek });
    const s = akisSatirlari([
      bekle(1, 'q1'), bekle(2, 'q2'), bekle(3, 'q3'), bekle(4, 'q4'),
      coz(5, 'q1', { izin: true }), coz(6, 'q2', { izin: false }), coz(7, 'q3', { izin: false, uzak: true }),
      coz(8, 'q9', { izin: true }),
    ]);
    expect(s.map((x) => (x.tur === 'onay' ? [x.ozet, x.durum] : null))).toEqual([
      ['iş q1', 'izin'], ['iş q2', 'ret'], ['iş q3', 'uzak'], ['iş q4', 'bekliyor'],
    ]);
  });

  it('tekrarlı ve sırasız olaylar id ile tekilleşip sıralanır', () => {
    const olaylar = [son(4, 'a'), o(1, 'started'), bas(2, 'a'), o(3, 'text', { text: 'x' }), bas(2, 'a'), o(1, 'started')];
    const s = akisSatirlari(olaylar);
    expect(s.map((x) => [x.id, x.tur])).toEqual([[1, 'kosu'], [2, 'arac'], [3, 'metin']]);
    expect(s[1]).toMatchObject({ durum: 'tamam', sureMs: 20 });
  });

  it('boş içerik (hassas görev): araç ve onay satırı ozet "" ile kalır, metin ve not düşer, kurtarılabilir hata içeriksiz uyarı', () => {
    const s = akisSatirlari([
      o(1, 'started'), bas(2, 'a', { ad: '', ozet: '', akisAdi: '' }), son(3, 'a', { ad: '', ozet: '', akisAdi: '' }),
      o(4, 'text', { text: '' }), o(5, 'waiting_permission', { reqId: 'q', tur: 'komut', ozet: '' }),
      o(6, 'bilgi', { tur: 'mesaj', metin: '' }), o(7, 'error', { mesaj: '', kurtarilabilir: true }),
      o(8, 'done', { rapor: '', reddedilenler: [] }),
    ]);
    expect(s.map((x) => x.tur)).toEqual(['kosu', 'arac', 'onay', 'not', 'kosu']);
    expect(s[1]).toMatchObject({ ad: '', ozet: '', akisAdi: null, durum: 'tamam' });
    expect(s[2]).toMatchObject({ ozet: '', durum: 'bekliyor' });
    expect(s[3]).toMatchObject({ id: 7, seviye: 'uyari', metin: '' });
  });

  it('hassas görevin koşu hatası (mesaj boş) son satır olarak görünür, normal ve kayıt modunda aynı', () => {
    const olaylar = [o(1, 'started'), bas(2, 'a', { ad: '', ozet: '' }), o(3, 'error', { mesaj: '', kurtarilabilir: false })];
    const bicim = (s: AkisSatiri[]) => s.filter((x) => x.tur === 'kosu').map((x) => (x.tur === 'kosu' ? [x.id, x.olay, x.metin] : null));
    expect(bicim(akisSatirlari(olaylar))).toEqual([[1, 'basladi', ''], [3, 'hata', '']]);
    expect(bicim(akisSatirlari(olaylar, { kayitModu: true }))).toEqual([[1, 'basladi', ''], [3, 'hata', '']]);
  });

  it('kayıt modu: yalnız koşu satırları, metin boş', () => {
    const soru = { sorular: [{ soru: 'Hangisi?', coklu: false, secenekler: [{ etiket: 'A' }] }] };
    const s = akisSatirlari([
      o(1, 'started'), o(2, 'text', { text: 'gizli' }), bas(3, 'a'), son(4, 'a'),
      o(5, 'waiting_permission', { reqId: 'q', tur: 'komut', ozet: 'x' }),
      o(6, 'bilgi', { tur: 'yapilacaklar', metin: '', yapilacaklar: [{ metin: 'A', durum: 'bekliyor' }] }),
      o(7, 'bilgi', { tur: 'kesildi', metin: 'Tur kesildi' }), o(8, 'error', { mesaj: 'gizli hata', kurtarilabilir: false }),
      o(9, 'done', { rapor: 'gizli', soru }),
    ], { kayitModu: true });
    expect(s.map((x) => (x.tur === 'kosu' ? [x.olay, x.metin] : x.tur))).toEqual([
      ['basladi', ''], ['kesildi', ''], ['hata', ''], ['bitti', ''],
    ]);
  });
});
