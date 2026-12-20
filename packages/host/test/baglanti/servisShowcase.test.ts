import { describe, expect, it } from 'vitest';
import { BaglantiDurumSonucuSemasi, type OfisYaml } from '@ofis/contracts';
import { baglantiServisiKur, type BaglantiKurulumu } from '../../src/baglanti/servis.js';
import { BellekSirYazici } from '../../src/baglanti/sirYazici.js';
import { SHOWCASE_OKUMA_ANAHTARI, SHOWCASE_YAZMA_ANAHTARI } from '../../src/showcase/anahtar.js';
import { SahteTelegramAg, sahteCoolify } from './sahteAg.js';

const GIZLI = 'gizli-anahtar-degeri-123';

function kur(yaml: unknown, ek: Partial<BaglantiKurulumu> = {}) {
  const tg = new SahteTelegramAg();
  const yazici = new BellekSirYazici();
  const cool = sahteCoolify({ panelId: 'meanval', token: '12|CoolifyToken0123456789' });
  return baglantiServisiKur({
    etkin: () => yaml as OfisYaml | null, sirOku: () => null, sirYazici: yazici, ag: tg.ag,
    coolifySarmalKur: () => cool.ag, durumDeposu: () => ({ sonUpdateIdOku: () => undefined, sonUpdateIdYaz: () => undefined }),
    veriDizini: '/tmp/ofis-yok', pinOzetle: () => 's1.x', ...ek,
  });
}
const crm = { crm: { url: 'https://crm.ornek.test' } };

describe('baglantiServisi showcase durumu', () => {
  it('okuyucu yoksa showcase alanı eklenmez', async () => {
    const s = await kur(crm).durum();
    expect('showcase' in s).toBe(false);
    expect(BaglantiDurumSonucuSemasi.safeParse(s).success).toBe(true);
  });
  it('hedef ve iki anahtar var', async () => {
    const s = await kur(crm, { showcaseAnahtarOku: () => GIZLI }).durum();
    expect(s.showcase).toEqual({ hedef: 'var', okuma: 'var', yazma: 'var', defter: 'var' });
    expect(JSON.stringify(s)).not.toContain(GIZLI);
    expect(BaglantiDurumSonucuSemasi.safeParse(s).success).toBe(true);
  });
  it('geliştirme host’u ekrana `gelistirme` bildirir; üretimde alan yok', async () => {
    const dev = await kur(crm, { showcaseAnahtarOku: () => null, showcaseGelistirme: true }).durum();
    expect(dev.showcase).toMatchObject({ defter: 'yok', gelistirme: true });
    expect(BaglantiDurumSonucuSemasi.safeParse(dev).success).toBe(true);
    const uretim = await kur(crm, { showcaseAnahtarOku: () => null, showcaseGelistirme: false }).durum();
    expect(uretim.showcase !== undefined && 'gelistirme' in uretim.showcase).toBe(false);
  });
  it('yalnız okuma anahtarı', async () => {
    const s = await kur(crm, {
      showcaseAnahtarOku: async (ad) => (ad === SHOWCASE_OKUMA_ANAHTARI ? GIZLI : ad === SHOWCASE_YAZMA_ANAHTARI ? '  ' : null),
    }).durum();
    expect(s.showcase).toEqual({ hedef: 'var', okuma: 'var', yazma: 'yok', defter: 'yok' });
    expect(BaglantiDurumSonucuSemasi.safeParse(s).success).toBe(true);
  });
  it('crm bloğu yoksa hedef yok', async () => {
    const s = await kur({}, { showcaseAnahtarOku: () => GIZLI }).durum();
    expect(s.showcase).toEqual({ hedef: 'yok', okuma: 'var', yazma: 'var', defter: 'var' });
    expect(BaglantiDurumSonucuSemasi.safeParse(s).success).toBe(true);
  });
  it('okuyucu istisna atarsa okunamadi döner ve reddetmez', async () => {
    const s = await kur(crm, { showcaseAnahtarOku: () => { throw new Error(GIZLI); } }).durum();
    expect(s.showcase).toEqual({ hedef: 'var', okuma: 'okunamadi', yazma: 'okunamadi', defter: 'okunamadi' });
    expect(JSON.stringify(s)).not.toContain(GIZLI);
    expect(BaglantiDurumSonucuSemasi.safeParse(s).success).toBe(true);
  });
});
