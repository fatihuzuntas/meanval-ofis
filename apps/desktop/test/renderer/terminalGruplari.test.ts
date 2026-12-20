// Terminal grupları: anahtar/etiket, Claude+kabuk tek grup, tek açık grup indirgeyicisi.
import { describe, expect, it } from 'vitest';
import {
  BOS_SECIM, grubuAc, grupAnahtari, grupEtiketi, grupla, secimiDuzelt, sekmeyiSec, type GrupGirdisi,
} from '../../src/renderer/sekmeler/terminal/terminalGruplari.js';

const A = { tur: 'proje' as const, projeId: 'alfa', ad: 'Alfa Proje' };
const B = { tur: 'proje' as const, projeId: 'beta', ad: 'Beta' };
const K = { tur: 'kisisel' as const, konu: 'Genel' };
const g = (termId: string, tur: 'claude' | 'kabuk', hedef: GrupGirdisi['hedef'], baslik = tur === 'claude' ? 'Claude' : 'zsh'): GrupGirdisi =>
  ({ termId, tur, hedef, baslik });

describe('grup anahtarı ve etiketi', () => {
  it('proje p:<id>, kişisel k:<küçük harf konu>', () => {
    expect(grupAnahtari(A)).toBe('p:alfa');
    expect(grupAnahtari(K)).toBe('k:genel');
    expect(grupAnahtari({ tur: 'kisisel', konu: 'GENEL' })).toBe('k:genel');
  });
  it('etiket proje adı ya da "Kişisel: konu"', () => {
    expect(grupEtiketi(A)).toBe('Alfa Proje');
    expect(grupEtiketi(K)).toBe('Kişisel: Genel');
  });
});

describe('grupla', () => {
  it('aynı projenin Claude ve kabuğu tek grupta, Claude önce', () => {
    const r = grupla([g('s1', 'kabuk', A), g('c1', 'claude', A), g('c2', 'claude', B)]);
    expect(r.map((x) => x.anahtar)).toEqual(['p:alfa', 'p:beta']);
    expect(r[0]?.sekmeler.map((s) => s.termId)).toEqual(['c1', 's1']);
    expect(r[0]?.etiket).toBe('Alfa Proje');
  });
  it('gruplar ilk görülme sırasıyla; kişisel konu büyük/küçük harfte tek grup', () => {
    const r = grupla([g('a', 'claude', B), g('b', 'claude', K), g('c', 'kabuk', { tur: 'kisisel', konu: 'genel' }), g('d', 'claude', A)]);
    expect(r.map((x) => x.anahtar)).toEqual(['p:beta', 'k:genel', 'p:alfa']);
    expect(r[1]?.sekmeler).toHaveLength(2);
  });
  it('gruptaki tekrarlı başlıklar sayıyla ayrılır', () => {
    const r = grupla([g('s1', 'kabuk', A), g('s2', 'kabuk', A), g('s3', 'kabuk', A)]);
    expect(r[0]?.sekmeler.map((s) => s.etiket)).toEqual(['zsh', 'zsh 2', 'zsh 3']);
  });
  it('boş girdi boş liste', () => {
    expect(grupla([])).toEqual([]);
  });
});

describe('tek açık grup', () => {
  const gruplar = grupla([g('c1', 'claude', A), g('s1', 'kabuk', A), g('c2', 'claude', B)]);

  it('boş seçim ilk grubun ilk sekmesine düzelir; geçerli seçim korunur', () => {
    const s = secimiDuzelt(BOS_SECIM, gruplar);
    expect(s).toMatchObject({ grup: 'p:alfa', termId: 'c1' });
    expect(secimiDuzelt(s, gruplar)).toBe(s);
  });

  it('gruba tıklayınca o grup açılır; önceki grup daralır, dönünce son sekmesi gelir', () => {
    let s = secimiDuzelt(BOS_SECIM, gruplar);
    s = sekmeyiSec(s, gruplar, 's1');
    expect(s).toMatchObject({ grup: 'p:alfa', termId: 's1' });
    s = grubuAc(s, gruplar, 'p:beta');
    expect(s).toMatchObject({ grup: 'p:beta', termId: 'c2' });
    s = grubuAc(s, gruplar, 'p:alfa');
    expect(s).toMatchObject({ grup: 'p:alfa', termId: 's1' });
  });

  it('açık gruba tekrar tıklama seçimi bozmaz; bilinmeyen grup yok sayılır', () => {
    const s = sekmeyiSec(BOS_SECIM, gruplar, 's1');
    expect(grubuAc(s, gruplar, 'p:alfa')).toBe(s);
    expect(grubuAc(s, gruplar, 'p:yok')).toBe(s);
  });

  it('sekme seçimi kendi grubunu açar', () => {
    const s = sekmeyiSec(secimiDuzelt(BOS_SECIM, gruplar), gruplar, 'c2');
    expect(s).toMatchObject({ grup: 'p:beta', termId: 'c2' });
  });

  it('seçili sekme kapanınca aynı grubun kalanına, grup bitince tercihe/ilk gruba düşer', () => {
    const s = sekmeyiSec(secimiDuzelt(BOS_SECIM, gruplar), gruplar, 's1');
    const kalan = grupla([g('c1', 'claude', A), g('c2', 'claude', B)]);
    expect(secimiDuzelt(s, kalan)).toMatchObject({ grup: 'p:alfa', termId: 'c1' });
    const tek = grupla([g('c2', 'claude', B)]);
    expect(secimiDuzelt(s, tek, 'c2')).toMatchObject({ grup: 'p:beta', termId: 'c2' });
    expect(secimiDuzelt(s, [])).toEqual(BOS_SECIM);
  });
});
