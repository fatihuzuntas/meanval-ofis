import { expect, it } from 'vitest';
import { GUN_MS, yasamEsikleri, yasamOnerisi, type EtkinlikOzeti, type KuralGirdisi } from '../../src/yasam/kurallar.js';

const simdi = Date.UTC(2026, 10, 22);
const eski = (gun: number) => simdi - gun * GUN_MS;
const etk = (gun: number, ek: Partial<EtkinlikOzeti> = {}): EtkinlikOzeti =>
  ({ sonEtkinlik: eski(gun), kaynak: 'commit', sonKod: eski(gun), belirsiz: false, ...ek });
const temel: KuralGirdisi = {
  durum: 'aktif', geciciBitis: null, onceGeciciydi: false, simdi, esikler: yasamEsikleri(undefined),
  etkinlik: etk(14),
};

it('varsayılan eşikler 14/90/3; YAML ezer', () => {
  expect(yasamEsikleri(undefined)).toMatchObject({ salon: 14, arsiv: 90, cagir: 3 });
  expect(yasamEsikleri({ salonaOner: { etkinlikYokGun: 30 } }).salon).toBe(30);
  expect(yasamOnerisi({ ...temel, esikler: yasamEsikleri({ salonaOner: { etkinlikYokGun: 30 } }) })).toBeNull();
});

it('aktif 14–89 gün salona, ≥90 gün doğrudan arşive (salon da seçilebilir)', () => {
  expect(yasamOnerisi(temel)).toEqual({ kural: 'salona', hedefler: ['beklemede'] });
  expect(yasamOnerisi({ ...temel, etkinlik: etk(13) })).toBeNull();
  expect(yasamOnerisi({ ...temel, etkinlik: etk(89) })).toEqual({ kural: 'salona', hedefler: ['beklemede'] });
  expect(yasamOnerisi({ ...temel, etkinlik: etk(90) })).toEqual({ kural: 'arsive', hedefler: ['arsiv', 'beklemede'] });
  expect(yasamOnerisi({ ...temel, durum: 'beklemede', etkinlik: etk(90) })).toEqual({ kural: 'arsive', hedefler: ['arsiv'] });
  expect(yasamOnerisi({ ...temel, durum: 'beklemede', etkinlik: etk(89) })).toBeNull();
});

it('durum geçişi hareketsizlik yaşını sıfırlamaz', () => {
  // Salona alınan 150 günlük proje beklemeden arşive önerilir.
  expect(yasamOnerisi({ ...temel, durum: 'beklemede', sonGecis: eski(1), etkinlik: etk(150) }))
    .toEqual({ kural: 'arsive', hedefler: ['arsiv'] });
  // Elle yeniden etkinleştirilen proje salon eşiği kadar rahat bırakılır, sonra yaş eskisi gibi sayılır.
  expect(yasamOnerisi({ ...temel, sonGecis: eski(1), etkinlik: etk(150) })).toBeNull();
  expect(yasamOnerisi({ ...temel, sonGecis: eski(14), etkinlik: etk(150) })?.kural).toBe('arsive');
});

it('canlı uygulama en çok salona; belirsiz eşleme ya da bilinmeyen kod geçmişi arşivi bekletir', () => {
  const yasli = { ...temel, etkinlik: etk(200) };
  expect(yasamOnerisi({ ...yasli, canli: true })).toEqual({ kural: 'salona', hedefler: ['beklemede'] });
  expect(yasamOnerisi({ ...yasli, canliBelirsiz: true })?.kural).toBe('salona');
  expect(yasamOnerisi({ ...yasli, etkinlik: etk(200, { belirsiz: true, sonKod: null, kaynak: 'gorev' }) })?.kural).toBe('salona');
  expect(yasamOnerisi({ ...yasli, canli: false })?.kural).toBe('arsive');
  expect(yasamOnerisi({ ...yasli, durum: 'beklemede', canli: true })).toBeNull();
  expect(yasamOnerisi({ ...temel, etkinlik: { sonEtkinlik: null, kaynak: null, sonKod: null, belirsiz: true } })).toBeNull();
  expect(yasamOnerisi({ ...temel, etkinlik: null })).toBeNull();
});

it('açık görev taşıma önerisini bekletir, geri çağırmayı bekletmez', () => {
  expect(yasamOnerisi({ ...temel, etkinlik: etk(200), acikGorev: true })).toBeNull();
  expect(yasamOnerisi({ ...temel, durum: 'arsiv', etkinlik: etk(1), acikGorev: true })?.kural).toBe('cagir');
});

it('geri çağırmayı yalnız yeni commit/push tetikler ve önceki geçici durum hedefi değiştirir', () => {
  expect(yasamOnerisi({ ...temel, durum: 'arsiv', onceGeciciydi: true, etkinlik: etk(3) }))
    .toEqual({ kural: 'cagir', hedefler: ['gecici'] });
  expect(yasamOnerisi({ ...temel, durum: 'beklemede', etkinlik: etk(2, { kaynak: 'push' }) }))
    .toEqual({ kural: 'cagir', hedefler: ['aktif'] });
  expect(yasamOnerisi({ ...temel, durum: 'arsiv',
    etkinlik: { sonEtkinlik: eski(1), kaynak: 'gorev', sonKod: null, belirsiz: false } })).toBeNull();
  expect(yasamOnerisi({ ...temel, durum: 'arsiv', sonGecis: simdi, etkinlik: etk(1) })).toBeNull();
});

it('geçici bitişi bağımsızdır ve eşikler yapılandırılabilir', () => {
  expect(yasamOnerisi({ ...temel, durum: 'gecici', geciciBitis: simdi, etkinlik: null }))
    .toEqual({ kural: 'gecici_bitti', hedefler: ['beklemede', 'aktif'] });
  expect(yasamOnerisi({ ...temel, durum: 'gecici', geciciBitis: simdi, etkinlik: etk(20) }))
    .toEqual({ kural: 'gecici_bitti', hedefler: ['arsiv', 'beklemede', 'aktif'] });
  expect(yasamOnerisi({ ...temel, durum: 'gecici', geciciBitis: null,
    esikler: yasamEsikleri({ geciciVarsayilanGun: 25 }) })).toBeNull();
});

it.each([
  ['canlı', { canli: true }],
  ['belirsiz eşleme', { canliBelirsiz: true }],
  ['belirsiz kod geçmişi', { etkinlik: etk(20, { belirsiz: true }) }],
] as const)('süresi dolan geçici projede %s arşiv hedefini kaldırır', (_ad, ek) => {
  const girdi: KuralGirdisi = { ...temel, durum: 'gecici', geciciBitis: eski(1), etkinlik: etk(20), ...ek };
  expect(yasamOnerisi(girdi)).toEqual({ kural: 'gecici_bitti', hedefler: ['beklemede', 'aktif'] });
  expect(yasamOnerisi({ ...girdi, acikGorev: true })).toBeNull();
});
