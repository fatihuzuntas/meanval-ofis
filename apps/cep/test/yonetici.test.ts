import { describe, expect, it } from 'vitest';
import { BOS_ANLIK, macYukUygula, type CepAnlik } from '../src/cekirdek/durum.js';
import {
  bekleyenIstekler, fazlaIstekler, gecersizlikNedeni, gorunenRozetler, IMZA_ALANLARI, imzaAlanlariAyniMi, kalanSaniye,
  kurulumDurumu, onaylanabilirMi, parmakIziEslesmesi, YONETICI_BITIS_EN_COK_MS, yoneticiIstekleri,
} from '../src/cekirdek/yonetici.js';
import { ONCE, ornekIstek, ornekListe, vektor } from './yoneticiSahte.js';

const temel: CepAnlik = { ...BOS_ANLIK, hazir: true, modRev: 1 };

function uygula(a: CepAnlik, y: Parameters<typeof macYukUygula>[1]): CepAnlik {
  return macYukUygula(a, y, ONCE)?.anlik ?? a;
}

describe('yonetici.liste uygulanışı', () => {
  it('listeyi anlığa yazar; önbellek dilimi yok, hassas silme yok', () => {
    const s = macYukUygula(temel, ornekListe(), ONCE);
    expect(s?.anlik.yonetici?.istekler).toHaveLength(1);
    expect(s?.dilimler).toEqual([]);
    expect(s?.hassasSil).toBe(false);
  });

  it('eski rev yenisini ezmez; eski modRev atılır', () => {
    const a = uygula(temel, ornekListe({ rev: 5 }));
    expect(macYukUygula(a, ornekListe({ rev: 4, istekler: [] }), ONCE)).toBeNull();
    expect(macYukUygula(a, ornekListe({ modRev: 0, rev: 9, istekler: [] }), ONCE)).toBeNull();
    expect(uygula(a, ornekListe({ rev: 6, istekler: [] })).yonetici?.istekler).toEqual([]);
  });

  it('kayıt modu açılınca istekler silinir, kurulum kalır; kayıt modunda gelen istekler tutulmaz', () => {
    const a = uygula(temel, ornekListe());
    const kayitli = uygula(a, { tur: 'kayit.modu', modRev: 2, acik: true });
    expect(kayitli.yonetici?.istekler).toEqual([]);
    expect(kurulumDurumu(kayitli)).toBe('kurulu');
    const yeni = uygula(kayitli, ornekListe({ modRev: 2, rev: 2 }));
    expect(yeni.yonetici?.istekler).toEqual([]);
    expect(yoneticiIstekleri({ ...a, kayit: { acik: true, sonKapali: null } })).toEqual([]);
  });
});

describe('yönetici seçicileri', () => {
  it('bekleyen: sonucu olan ve süresi dolan düşer', () => {
    const a = uygula(temel, ornekListe({
      istekler: [ornekIstek(), ornekIstek({ istekId: 'B'.repeat(22), sonuc: { durum: 'tamam', cikisKodu: 0 } }), ornekIstek({ istekId: 'C'.repeat(22), bitis: ONCE })],
    }));
    expect(yoneticiIstekleri(a)).toHaveLength(3);
    expect(bekleyenIstekler(a, ONCE).map((i) => i.istekId)).toEqual([vektor.istek.istekId]);
    expect(kalanSaniye(ornekIstek(), ONCE)).toBe(60);
    expect(kalanSaniye(ornekIstek(), vektor.istek.bitisMs + 1)).toBe(0);
  });

  it('onaylanabilir: süre, sonuç, yasak karakter', () => {
    expect(onaylanabilirMi(ornekIstek(), ONCE)).toBe(true);
    expect(onaylanabilirMi(ornekIstek(), vektor.istek.bitisMs)).toBe(false);
    expect(onaylanabilirMi(ornekIstek({ sonuc: { durum: 'hata' } }), ONCE)).toBe(false);
    expect(onaylanabilirMi(ornekIstek({ komut: 'id\u202E -u' }), ONCE)).toBe(false);
    expect(onaylanabilirMi(ornekIstek({ cwd: '/tmp\n/x' }), ONCE)).toBe(false);
  });

  it('süre: bitiş telefon saatinden en çok 150 sn ileride olabilir (sınır dahil)', () => {
    const bitis = vektor.istek.bitisMs;
    expect(onaylanabilirMi(ornekIstek(), bitis - YONETICI_BITIS_EN_COK_MS)).toBe(true);
    expect(onaylanabilirMi(ornekIstek(), bitis - YONETICI_BITIS_EN_COK_MS - 1)).toBe(false);
    expect(gecersizlikNedeni(ornekIstek(), bitis - YONETICI_BITIS_EN_COK_MS - 1)).toBe('sure_uzun');
    expect(gecersizlikNedeni(ornekIstek({ bitis: ONCE + 30 * 24 * 3_600_000 }), ONCE)).toBe('sure_uzun');
    expect(gecersizlikNedeni(ornekIstek(), bitis)).toBe('suresi_doldu');
  });

  it('göreli, NFC olmayan ya da görünmez karakterli cwd/komut onaylanamaz', () => {
    expect(gecersizlikNedeni(ornekIstek({ cwd: 'Users/ornek' }), ONCE)).toBe('cwd');
    expect(gecersizlikNedeni(ornekIstek({ cwd: '/tmp/s\u0327' }), ONCE)).toBe('cwd');
    expect(gecersizlikNedeni(ornekIstek({ komut: 'id\u00A0-u' }), ONCE)).toBe('komut');
    expect(gecersizlikNedeni(ornekIstek({ komut: 'id\u2060 -u' }), ONCE)).toBe('komut');
  });

  it('rozetler: host listesi ∪ yerel hesap; host rozeti kaldıramaz', () => {
    expect(gorunenRozetler(ornekIstek({ komut: 'rm -rf /tmp/x', rozetler: [] }))).toEqual(['kalici_silme']);
    expect(gorunenRozetler(ornekIstek({ komut: 'python3 /tmp/x.py', rozetler: ['ag'] }))).toEqual(['kullanici_yurutulebilir', 'ag']);
    expect(gorunenRozetler(ornekIstek({ komut: 'id -u', rozetler: [] }))).toEqual([]);
  });

  it('en çok 3 bekleyen onaylanabilir; fazlası sırayla işaretlenir, bitmiş/süresi dolmuş sayılmaz', () => {
    const id = (h: string) => h.repeat(22);
    const istekler = [
      ornekIstek({ istekId: id('Z'), sonuc: { durum: 'tamam' } }),
      ...['A', 'B', 'C', 'D', 'E'].map((h) => ornekIstek({ istekId: id(h) })),
    ];
    expect([...fazlaIstekler(istekler, ONCE)]).toEqual([id('D'), id('E')]);
    expect(fazlaIstekler(istekler.slice(0, 4), ONCE).size).toBe(0);
  });

  it('imza alanlarından biri değişirse aynı değil', () => {
    expect(IMZA_ALANLARI).toEqual(['komut', 'cwd', 'nonce', 'sureSn', 'bitis', 'makineId', 'istekId']);
    const a = ornekIstek();
    expect(imzaAlanlariAyniMi(a, { ...a, isteyen: 'baska', rozetler: ['ag'] })).toBe(true);
    for (const ek of [{ komut: 'id' }, { cwd: '/' }, { nonce: 'X'.repeat(24) }, { sureSn: 1 }, { bitis: 1 }, { makineId: 'Y'.repeat(20) }, { istekId: 'Q'.repeat(22) }]) {
      expect(imzaAlanlariAyniMi(a, { ...a, ...ek })).toBe(false);
    }
  });

  it('kurulum ve parmak izi eşleşmesi', () => {
    expect(kurulumDurumu(temel)).toBe('bilinmiyor');
    const a = uygula(temel, ornekListe());
    expect(parmakIziEslesmesi(a, vektor.parmakIzi)).toBe('eslesiyor');
    expect(parmakIziEslesmesi(a, '0000 0000 0000 0000 0000 0000 0000 0000')).toBe('eslesmiyor');
    expect(parmakIziEslesmesi(a, null)).toBe('bilinmiyor');
    const kurulu_degil = uygula(temel, ornekListe({ kurulum: { durum: 'kurulu_degil' } }));
    expect(parmakIziEslesmesi(kurulu_degil, vektor.parmakIzi)).toBe('bilinmiyor');
  });
});
