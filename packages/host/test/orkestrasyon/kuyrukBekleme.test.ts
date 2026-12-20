// Öneri 6: kuyruk kararı seçimle birlikte her bekleyenin ilk takıldığı kuralı döndürür (ekran aynı kararı okur).
import { describe, expect, it } from 'vitest';
import { kotaKapisiTuru } from '../../src/orkestrasyon/bekleme.js';
import { kuyrukKarari, secilecekler, sinirlariCoz, type KuyrukOgesi } from '../../src/orkestrasyon/kuyruk.js';

const oge = (runId: string, calisanId: string, saglayici = 'claude', ek: Partial<KuyrukOgesi> = {}): KuyrukOgesi => ({
  runId, calisanId, saglayici, hesapId: `${saglayici}-ana`, cwd: `/depo/${calisanId}`, yazar: true, ...ek,
});
const herkes = () => true;
const sinir = sinirlariCoz({ claudeTasarrufAltinda: false });
const neden = (k: ReturnType<typeof kuyrukKarari>) => Object.fromEntries(k.bekleyenler.map((b) => [b.runId, b]));

describe('kuyrukKarari: bekleme nedenleri', () => {
  it('aynı hesapta ikinci tarayıcılı koşu bekler; başka hesap ve tarayıcısız koşu başlar', () => {
    const genis = sinirlariCoz({ claudeTasarrufAltinda: true });
    const t = { tarayici: true, yazar: false };
    const k = kuyrukKarari(
      [oge('b1', 'b', 'claude', t), oge('c1', 'c', 'claude', { ...t, hesapId: 'claude-ek' })],
      [oge('a1', 'a', 'claude', { ...t, onayBekliyor: true })], genis, herkes,
    );
    expect(k.secilen.map((o) => o.runId)).toEqual(['c1']);
    expect(neden(k)['b1']).toMatchObject({ tur: 'tarayiciMesgul', engelRunId: 'a1' });
    const ayniTur = kuyrukKarari([oge('b1', 'b', 'claude', t), oge('c1', 'c', 'claude', t)], [], genis, herkes);
    expect(ayniTur.secilen.map((o) => o.runId)).toEqual(['b1']);
    expect(neden(ayniTur)['c1']).toMatchObject({ tur: 'tarayiciMesgul', engelRunId: 'b1' });
    const tarayicisiz = kuyrukKarari([oge('b1', 'b', 'claude', { yazar: false })], [oge('a1', 'a', 'claude', t)], genis, herkes);
    expect(tarayicisiz.secilen.map((o) => o.runId)).toEqual(['b1']);
  });

  it('çalışan sırası öndeki işi, sağlayıcı ve genel kapasite sınırı gösterir', () => {
    const k = kuyrukKarari(
      [oge('a2', 'a', 'codex'), oge('b1', 'b'), oge('c1', 'c', 'agy'), oge('d1', 'd', 'codex'), oge('e1', 'e', 'codex')],
      [oge('a1', 'a')], sinir, herkes,
    );
    expect(k.secilen.map((o) => o.runId)).toEqual(['c1', 'd1']);
    const n = neden(k);
    expect(n['a2']).toMatchObject({ tur: 'calisanSirasi', engelRunId: 'a1' });
    expect(n['b1']).toMatchObject({ tur: 'saglayiciDolu', sinir: 1, saglayici: 'claude' });
    expect(n['e1']).toMatchObject({ tur: 'genelDolu', sinir: 3 });
  });

  it('aynı çalışanın kuyruktaki öndeki işi de engel olarak görünür', () => {
    const k = kuyrukKarari([oge('a1', 'a'), oge('a2', 'a', 'codex')], [], sinir, (h) => h !== 'claude-ana');
    expect(neden(k)['a1']).toMatchObject({ tur: 'limitli', hesapId: 'claude-ana', engelRunId: null });
    expect(neden(k)['a2']).toMatchObject({ tur: 'calisanSirasi', engelRunId: 'a1' });
  });

  it('aynı depoya yazan koşu (aktif ya da aynı turda seçilen) ve eylem kartının tuttuğu depo', () => {
    const ortak = { cwd: '/depo/ortak' };
    const k = kuyrukKarari(
      [oge('y1', 'y', 'codex', ortak), oge('z1', 'z', 'agy', ortak), oge('o1', 'o', 'claude', { cwd: '/depo/eylem' })],
      [oge('x1', 'x', 'claude', { ...ortak, onayBekliyor: true })], sinirlariCoz({ claudeTasarrufAltinda: true }), herkes,
      (cwd) => cwd === '/depo/eylem',
    );
    expect(k.secilen).toEqual([]);
    expect(neden(k)['y1']).toMatchObject({ tur: 'depoYaziliyor', engelRunId: 'x1' });
    expect(neden(k)['z1']).toMatchObject({ tur: 'depoYaziliyor', engelRunId: 'x1' });
    expect(neden(k)['o1']).toMatchObject({ tur: 'depoEylemde' });
    // Salt okunur koşu yazan koşuyu beklemez.
    expect(kuyrukKarari([oge('r1', 'r', 'codex', { ...ortak, yazar: false })], [oge('x1', 'x', 'claude', ortak)], sinir, herkes).secilen)
      .toHaveLength(1);
  });

  it('seçim secilecekler ile birebir aynı; her bekleyen tam bir neden taşır', () => {
    const bekleyen = [oge('1', 'a'), oge('2', 'b'), oge('3', 'a', 'codex'), oge('4', 'c', 'codex'), oge('5', 'd', 'agy'), oge('6', 'e', 'agy')];
    const k = kuyrukKarari(bekleyen, [], sinir, herkes);
    expect(k.secilen).toEqual(secilecekler(bekleyen, [], sinir, herkes));
    expect(k.secilen.length + k.bekleyenler.length).toBe(bekleyen.length);
  });
});

describe('bekleme yardımcıları', () => {
  it('kota kapısı türü haftalık ofisDur eşiğinden ayrılır', () => {
    const veri = null;
    expect(kotaKapisiTuru(0.95, veri)).toBe('ofisDur');
    expect(kotaKapisiTuru(0.5, veri)).toBe('gunlukTavan');
    expect(kotaKapisiTuru(null, veri)).toBe('gunlukTavan');
  });
});
