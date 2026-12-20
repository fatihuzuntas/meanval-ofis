// Dalga 14 (Fable 1, 2, 3, 4a ve ayraç notları; canlı A, D, E): bütün örnekler son sağlayıcı isteminde denenir.
import { describe, expect, it } from 'vitest';
import type { IntakeTaslagi } from '@ofis/contracts';
import { TUTAR_GIZLI, tutarMaskele } from '../../src/intake/finans.js';
import { istemUret, type IntakeMesaji } from '../../src/intake/talimat.js';
import { bosTaslak } from '../../src/intake/taslak.js';
import { SIMDI } from './yardimci.js';

const G = TUTAR_GIZLI;

/** Fiyatı formdan dolu taslak: "zayıf token" bayrağı yalnız önceki mesaja bağlı kalır. */
function taslakKur(fiyatDolu: boolean, ek: Record<string, string> = {}): IntakeTaslagi {
  const t = structuredClone(bosTaslak()) as unknown as Record<string, unknown>;
  if (fiyatDolu) t['fiyat'] = { deger: { tutarKurus: 1, paraBirimi: 'TRY' }, kaynak: 'kullanici', durum: 'dolu' };
  for (const [ad, deger] of Object.entries(ek)) t[ad] = { deger, kaynak: 'kullanici', durum: 'dolu' };
  return t as unknown as IntakeTaslagi;
}

const sonMesajBolumu = (istem: string) => {
  const m = /Yeni kullanıcı mesajı:\n<<<\n([\s\S]*)\n>>>$/u.exec(istem);
  expect(m).not.toBeNull();
  return m?.[1];
};

function taslakJson(istem: string): Record<string, { deger?: unknown }> {
  const p = istem.split('\n\n').find((s) => s.startsWith('Taslağın şimdiki hâli (JSON):\n'));
  return JSON.parse(String(p).slice('Taslağın şimdiki hâli (JSON):\n'.length)) as Record<string, { deger?: unknown }>;
}

/** Bayraksız (fiyat dolu, önceki mesaj yok) da maskelenmesi gerekenler: [metin, beklenen]. */
const MASKELI: readonly (readonly [string, string])[] = [
  // Fable 1: çarpan + serbest ek
  ['elli binle anlaştık', `${G} anlaştık`],
  ['Adam elli binmiş dedi', `Adam ${G} dedi`],
  ['iki milyonmuş', G],
  ['elli bindir', G],
  ['elli binim var', `${G} var`],
  ['Bütçesi elli binmiş', `Bütçesi ${G}`],
  ['ellibinle anlaştık', `${G} anlaştık`],
  // Fable 2: genişleyen sayı sözcüğü bağlamı
  ['Teklif elli', `Teklif ${G}`],
  ['Fatura kırk kesilecek', `Fatura ${G} kesilecek`],
  ['avans yirmi', `avans ${G}`],
  ['Elliye anlaştık, yarısı baştan', `${G} anlaştık, yarısı baştan`],
  // Fable 4a: art arda cümle sınırı
  ['Fiyat?\nKırk', `Fiyat?\n${G}`],
  ['Fiyat?! Kırk', `Fiyat?! ${G}`],
  ['Fiyat nedir?? Elli', `Fiyat nedir?? ${G}`],
  // Kapsam dışı not: zayıf token ayraçları
  ['elli.bin', `${G}.${G}`],
  ['elli_bin', `${G}_${G}`],
  ['elli—bin', `${G}—${G}`],
  ['elli\nbin', `${G}\n${G}`],
  ['elli küsur bin', `${G} küsur ${G}`],
  // Canlı A: sayı sözcüğüne bitişik para birimi
  ['Fiyat ellibinTL', `Fiyat ${G}`],
  ['ellibinlira', G],
  ['ellibindolar', G],
  ['ellibinUSD', G],
  ['yüzbinTL', G],
  ['kırkbeşTL', G],
  ['binTL', G],
  ['dörtyüzbinTL', G],
  ['Fiyat ellibinliraya anlaştık', `Fiyat ${G} anlaştık`],
  ['kırk beşTL', G],
  // Canlı D: dar kenarlar
  ['yarım milyon', G],
  ['çeyrek milyon', G],
  ['Fiyat otuzlarda', `Fiyat ${G}`],
  ['Fiyat sıfır', `Fiyat ${G}`],
  ['XLV bin', G],
];

describe('Fable 1, 2, 4a, ayraçlar, canlı A ve D: son sağlayıcı isteminde maskeli', () => {
  it.each(MASKELI)('"%s" son mesajda ve geçmişte maskelenir', (ifade, beklenen) => {
    const istem = istemUret(taslakKur(true), [{ rol: 'kullanici', metin: ifade }], ifade, SIMDI);
    expect(sonMesajBolumu(istem)).toBe(beklenen);
    expect(istem).toContain(`[Kullanıcı] ${beklenen}`);
  });

  it('serbest ekli çarpan, Roma rakamı ve yeni morfemler sayı bağlamı yoksa korunur', () => {
    for (const m of ['bir bina yapılacak', 'binaya tabela', 'milyoner müşteri', 'ata binmiş', 'yarım saat sürer',
      'çeyrek final', 'Fiyat dahil mi', 'dil seçimi', 'Mix ve Civic', 'yüzme havuzu', 'onlarda sorun yok']) {
      expect(tutarMaskele(m)).toBe(m);
    }
  });
});

describe('Fable 2: zayıf token bayrağı (fiyat dolu değil ya da önceki mesaj finans)', () => {
  const calisan = (metin: string): IntakeMesaji => ({ rol: 'calisan', metin, guvenli: true });

  it('fiyat dolu değilken tek başına "elli" maskelenir', () => {
    expect(sonMesajBolumu(istemUret(taslakKur(false), [], 'elli', SIMDI))).toBe(G);
  });

  it('fiyat doluyken önceki çalışan mesajı finans sorusuysa yanıt maskelenir', () => {
    const gecmis = [calisan('Domain/hosting/bakım tutarı proje fiyatına dahil mi, ayrı mı?')];
    expect(sonMesajBolumu(istemUret(taslakKur(true), gecmis, 'elli', SIMDI))).toBe(G);
    expect(sonMesajBolumu(istemUret(taslakKur(true), gecmis, 'Elliye anlaştık', SIMDI))).toBe(`${G} anlaştık`);
  });

  it('finans sorusuna verilen eski yanıt sonraki turların geçmişinde de maskeli kalır', () => {
    const gecmis: IntakeMesaji[] = [calisan('Fiyat ve para birimi nedir?'), { rol: 'kullanici', metin: 'elli' }, calisan('E-posta adresi nedir?')];
    const istem = istemUret(taslakKur(true), gecmis, 'ali@firma.com', SIMDI);
    expect(istem).toContain(`[Kullanıcı] ${G}\n`);
    expect(istem).not.toMatch(/elli/iu);
  });

  it('fiyat dolu ve önceki mesaj finans değilse "bir" korunur', () => {
    const gecmis = [calisan('E-posta adresi nedir?')];
    expect(sonMesajBolumu(istemUret(taslakKur(true), gecmis, 'bir web sitesi istiyor', SIMDI))).toBe('bir web sitesi istiyor');
  });
});

describe('Fable 3 ve canlı E: koruma kararında dar para listesi, rakamlı alan adı korunur', () => {
  const KORUNAN = [
    'Ali Yılmaz, ali2024@firma.com, 0532 123 45 67, kurumsal site + hosting',
    'site24.com',
    "Hosting 15 Mart 2027'de bitiyor",
    'Hosting 1 yıl sonra bitiyor',
    'Alan adı kanarya6.example.com olsun',
    'Bakım 6 ay sürecek, domain yenileme 15 Aralık',
  ];
  it.each(KORUNAN)('"%s" son istemde değişmeden gider', (ifade) => {
    expect(sonMesajBolumu(istemUret(taslakKur(true), [], ifade, SIMDI))).toBe(ifade);
  });

  it('rakamlı alan adı taslak JSON\'unda maskelenmez', () => {
    const istem = istemUret(taslakKur(true, { aciklama: 'kanarya6.example.com sitesi' }), [], 'tamam', SIMDI);
    expect(taslakJson(istem)['aciklama']?.deger).toBe('kanarya6.example.com sitesi');
  });

  it('dar listede finans sözü varsa e-posta, telefon ve tarih maskelenir', () => {
    for (const m of ['Fiyat için ali2024@firma.com', 'Ödeme 0532 123 45 67 numarasından', 'Taksit 15 Mart 2027', 'peşin 1/2']) {
      expect(tutarMaskele(m)).not.toMatch(/\d/u);
    }
  });

  it('etiketi tamamen rakam ya da rakam + para/çarpan olan alan adı maskelenir', () => {
    for (const m of ['Anlaştık 15.000tl.kalanı', 'Site işi 45bin.yarısı', 'Toplam 45k.sonra', '2024.com', 'tl50.com']) {
      expect(tutarMaskele(m)).not.toMatch(/\d/u);
    }
  });
});
