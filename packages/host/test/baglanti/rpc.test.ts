import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { BAGLANTI_METOTLARI, redact, sirKaydet, type BaglantiMetodu } from '@ofis/contracts';
import { baglantiMetotlariKaydet } from '../../src/baglanti/rpc.js';
import type { BaglantiServisi } from '../../src/baglanti/servis.js';
import type { Isleyici, IstekBaglami, MetotSecenekleri } from '../../src/ipc/tipler.js';

const ID = '11111111-1111-4111-8111-111111111111';
const KOD = 'AbCdEfGh_-12';
const BAGLAM = undefined as unknown as IstekBaglami;

function sahteServis(): BaglantiServisi {
  return {
    durum: vi.fn(async () => ({
      telegram: {
        yapilandirma: 'etkin' as const, bot: 'var' as const, botAdi: 'ofis_bot', sohbet: 'var' as const,
        sohbetEtiketi: '••1234', pin: 'yok' as const, dinleme: 'kapali' as const, oturum: 'kapali' as const,
      },
      coolify: [],
    })),
    telegramBotYaz: vi.fn(async () => ({ botAdi: 'ofis_bot' })),
    eslemeBaslat: vi.fn(async () => ({
      eslemeId: ID, kod: KOD, botAdi: 'ofis_bot', derinBaglanti: `https://t.me/ofis_bot?start=${KOD}`, sonGecerlilik: 5,
    })),
    eslemeDurum: vi.fn(() => ({ durum: 'bekliyor' as const, sohbetEtiketi: null })),
    eslemeIptal: vi.fn(async () => undefined),
    pinAyarla: vi.fn(),
    coolifyYaz: vi.fn(async () => ({ surum: '4.0.0' })),
    googleIstemciYaz: vi.fn(),
    sirSil: vi.fn(),
    kapat: vi.fn(async () => undefined),
  };
}

function topla(kayitModu = false) {
  const kayitlar = new Map<BaglantiMetodu, { isleyici: Isleyici; secenekler: MetotSecenekleri | undefined }>();
  const servis = sahteServis();
  let mod = kayitModu;
  baglantiMetotlariKaydet({ metotKaydet: (ad, isleyici, secenekler) => kayitlar.set(ad, { isleyici, secenekler }) },
    servis, () => mod);
  const cagir = async (ad: BaglantiMetodu, p: unknown): Promise<unknown> => kayitlar.get(ad)?.isleyici(p, BAGLAM);
  return { kayitlar, servis, cagir, modAyarla: (v: boolean) => { mod = v; } };
}

const GECERLI: Record<BaglantiMetodu, unknown> = {
  'baglanti.durum': {},
  'baglanti.telegramBotYaz': { token: '123456789:AAbbCCddEEffGGhhIIjjKKllMMnnOOpp_QQ' },
  'baglanti.telegramEslemeBaslat': {},
  'baglanti.telegramEslemeDurum': { eslemeId: ID },
  'baglanti.telegramEslemeIptal': { eslemeId: ID },
  'baglanti.telegramPinAyarla': { pin: '1234' },
  'baglanti.coolifyYaz': { panelId: 'meanval', tur: 'okuma', token: '12|abcdefghij' },
  'baglanti.googleIstemciYaz': { id: '12345678.apps.googleusercontent.com', sir: 'GOCSPX-test12345' },
  'baglanti.sirSil': { hedef: { tur: 'telegram.pin' } },
};

describe('baglantiMetotlariKaydet', () => {
  it('8 metodu yalnız ui rolüyle ve sonuç sözleşmesiyle kaydeder', () => {
    const { kayitlar } = topla();
    expect([...kayitlar.keys()].sort()).toEqual([...BAGLANTI_METOTLARI].sort());
    for (const [ad, { secenekler }] of kayitlar) {
      expect(secenekler?.roller).toEqual(['ui']);
      expect(secenekler?.sonuc?.adIcermez).toBe(['baglanti.telegramEslemeIptal', 'baglanti.telegramPinAyarla',
        'baglanti.sirSil', 'baglanti.googleIstemciYaz'].includes(ad));
    }
  });

  it('her işleyicinin dönüşü kendi sonuç şemasından geçer', async () => {
    const { kayitlar, cagir } = topla();
    for (const ad of BAGLANTI_METOTLARI) {
      const sonuc = await cagir(ad, GECERLI[ad]);
      expect(kayitlar.get(ad)?.secenekler?.sonuc?.sema.safeParse(sonuc).success, ad).toBe(true);
    }
  });

  it('kayıt modunda hepsi reddeder ve servis çağrılmaz', async () => {
    const { cagir, servis, modAyarla } = topla(true);
    for (const ad of BAGLANTI_METOTLARI) {
      await expect(cagir(ad, GECERLI[ad])).rejects.toMatchObject({ kod: 'kayit_modu' });
    }
    for (const fn of Object.values(servis)) expect(fn).not.toHaveBeenCalled();
    modAyarla(false);
    await expect(cagir('baglanti.durum', {})).resolves.toBeDefined();
  });

  it('geçersiz param gecersiz_istek, mesaj girdiyi yansıtmaz', async () => {
    const { cagir, servis } = topla();
    const kotu = '123456789:AAbbCCddEEffGGhhIIjjKKllMMnnOOpp_QQ\nadd-generic-password';
    const h = await cagir('baglanti.telegramBotYaz', { token: kotu }).catch((e: unknown) => e);
    expect(h).toMatchObject({ kod: 'gecersiz_istek' });
    expect((h as Error).message).not.toContain('AAbb');
    await expect(cagir('baglanti.telegramPinAyarla', { pin: '12' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(cagir('baglanti.durum', { fazla: 1 })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(cagir('baglanti.sirSil', { hedef: { tur: 'google' } })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(cagir('baglanti.coolifyYaz', { panelId: 'a', tur: 'okuma', token: '-w x' }))
      .rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(cagir('baglanti.telegramEslemeDurum', { eslemeId: 'x' })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    expect(servis.telegramBotYaz).not.toHaveBeenCalled();
    expect(servis.pinAyarla).not.toHaveBeenCalled();
  });
});

describe('redact ile uyum', () => {
  it('eşleme kodu ve derin bağlantı çıkış hattında bozulmaz', () => {
    for (let i = 0; i < 50; i++) {
      const kod = randomBytes(9).toString('base64url');
      const baglanti = `https://t.me/ofis_test_bot?start=${kod}`;
      expect(redact(kod)).toBe(kod);
      expect(redact(baglanti)).toBe(baglanti);
    }
  });

  it('sirKaydet sonrası bot token içeren metin maskelenir', () => {
    const token = `987654321:${randomBytes(27).toString('base64url')}`;
    sirKaydet(token);
    expect(redact(`hata: ${token} sonu`)).not.toContain(token);
  });
});
