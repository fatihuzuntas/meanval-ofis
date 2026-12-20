// Masaüstü onay kartı (M13 `/çalıştır`): bekleyen uzaktan çalıştırma istekleri bellekte süreli tutulur;
// onayda sabit plan yeniden doğrulanır ve `calistir.baslat` ile aynı yoldan (masaüstü onaylı) başlatılır.
import { OfisYamlSemasi, UzaktanIstekListeSonucuSemasi, type CalistirProfili } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { uzaktanKomutlarKur } from '../../src/baslat/uzaktanKomut.js';
import type { CalistirServisi } from '../../src/calistir/servis.js';
import type { BaslatmaPlani } from '../../src/calistir/uzaktanGuvenlik.js';
import { CalistirHatasi } from '../../src/calistir/yonetici.js';
import { UzaktanIstekDeposu, uzaktanIstekKarar } from '../../src/telegram/uzaktanIstekler.js';

type Hazirlik = Awaited<ReturnType<CalistirServisi['uzaktanHazirlik']>>;

const PROC = '11111111-1111-4111-8111-111111111111';
const PLAN: BaslatmaPlani = { kok: '/sahte/web', cwd: '.', komut: 'pnpm build && git push', betikOzeti: 'o' };

function profil(komut: string): CalistirProfili {
  return { id: 'dev', ad: 'Geliştirme', komut, kaynak: 'elle', tur: 'elle' };
}

function hazirlik(plan: BaslatmaPlani = PLAN, durum: Hazirlik['durum'] = 'hazir'): Hazirlik {
  return { durum, profil: profil(plan.komut), betikler: {}, plan };
}

function kur(o: { saat?: () => number; yetki?: () => boolean } = {}) {
  const olaylar: Record<string, unknown>[] = [];
  const depo = new UzaktanIstekDeposu({ saat: o.saat ?? (() => 1_000), olayYaz: (x) => { olaylar.push(x as Record<string, unknown>); } });
  const baslat = vi.fn<CalistirServisi['baslat']>(async () => ({ procId: PROC }) as never);
  const uzaktanHazirlik = vi.fn<CalistirServisi['uzaktanHazirlik']>(async () => hazirlik());
  const ekle = (plan: BaslatmaPlani | null = PLAN) =>
    depo.ekle({ projeId: 'web', profilId: 'dev', neden: 'dis_eylem', plan, yetkiVar: o.yetki ?? (() => true) });
  return { depo, olaylar, baslat, uzaktanHazirlik, ekle, calistir: { baslat, uzaktanHazirlik } };
}

describe('UzaktanIstekDeposu', () => {
  it('liste sözleşmeye uyar; plan yalnız cwd + komut taşır (kök yolu çıkmaz)', () => {
    const k = kur();
    const i = k.ekle();
    const l = UzaktanIstekListeSonucuSemasi.parse({ istekler: k.depo.liste() });
    expect(l.istekler).toEqual([{
      istekId: i.istekId, projeId: 'web', profilId: 'dev', neden: 'dis_eylem', ts: 1_000, sonGecerlilik: 1_000 + 600_000,
      guvenlikNedeni: null, plan: { cwd: '.', komut: PLAN.komut, betikler: [], eksik: false }, onaylanabilir: true,
    }]);
    expect(JSON.stringify(l)).not.toContain('/sahte/web');
  });

  it('süresi dolan istek düşer ve suresi_doldu olayı yazılır', () => {
    let simdi = 1_000;
    const k = kur({ saat: () => simdi });
    const i = k.ekle();
    simdi += 600_001;
    expect(k.depo.liste()).toEqual([]);
    expect(k.olaylar).toContainEqual(expect.objectContaining({ type: 'telegram.komut', istekId: i.istekId, durum: 'suresi_doldu' }));
  });

  it('aynı proje/profil için yeni istek eskisinin yerini alır', () => {
    const k = kur();
    const eski = k.ekle();
    const yeni = k.ekle();
    expect(k.depo.liste().map((x) => x.istekId)).toEqual([yeni.istekId]);
    expect(k.depo.liste()[0]?.istekId).not.toBe(eski.istekId);
  });
});

describe('kart ayrıntısı ve tek kart kuralı (Fable F4, F7, F9)', () => {
  it('güvenlik nedeni (en çok 300 karakter) ve çağrılan betik gövdeleri listeye gelir', () => {
    const k = kur();
    const betikler = { predev: 'prisma generate', dev: 'prisma migrate deploy && next dev', build: 'tsc' };
    k.depo.ekle({ projeId: 'web', profilId: 'dev', neden: 'dis_eylem', plan: { ...PLAN, komut: 'pnpm dev' }, yetkiVar: () => true, betikler });
    const [i] = UzaktanIstekListeSonucuSemasi.parse({ istekler: k.depo.liste() }).istekler;
    expect(i?.guvenlikNedeni).toMatch(/prisma/);
    expect(i?.plan?.betikler).toEqual([
      { ad: 'predev', govde: 'prisma generate' }, { ad: 'dev', govde: 'prisma migrate deploy && next dev' },
    ]);

    const uzun = `${'a'.repeat(400)} dev`;
    k.depo.ekle({ projeId: 'web', profilId: 'dev', neden: 'dis_eylem', plan: { ...PLAN, komut: 'pnpm dev' }, yetkiVar: () => true, betikler: { dev: uzun } });
    const [j] = UzaktanIstekListeSonucuSemasi.parse({ istekler: k.depo.liste() }).istekler;
    expect(j?.guvenlikNedeni).toMatch(/^dev: a+…$/);
    expect(j?.guvenlikNedeni?.length).toBe(300);
  });

  it('betik sınırı aşılınca plan eksik, kart onaylanamaz; onay host tarafında da reddedilir (Fable2 bulgu 4)', async () => {
    const k = kur();
    const betikler: Record<string, string> = { kotu: 'vite && ./deploy.sh --prod' };
    for (let n = 0; n < 10; n++) betikler[`a${n}`] = 'vite';
    betikler['dev'] = `pnpm a0 && ${Array.from({ length: 9 }, (_, n) => `pnpm run a${n + 1}`).join(' && ')} && pnpm run kotu`;
    const i = k.depo.ekle({ projeId: 'web', profilId: 'dev', neden: 'dis_eylem', plan: { ...PLAN, komut: 'pnpm dev' }, yetkiVar: () => true, betikler });
    const [l] = UzaktanIstekListeSonucuSemasi.parse({ istekler: k.depo.liste() }).istekler;
    expect(l).toMatchObject({ onaylanabilir: false, plan: { eksik: true } });
    expect(l?.plan?.betikler.map((b) => b.ad)).not.toContain('kotu');
    await expect(uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false))
      .rejects.toMatchObject({ kod: 'uzaktan_plan_yok' });
    expect(k.baslat).not.toHaveBeenCalled();
    expect(k.uzaktanHazirlik).not.toHaveBeenCalled();
    expect(await uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'reddet' }, false)).toMatchObject({ durum: 'reddedildi' });
  });

  it('metin olmayan profil kimliği depoya giremez (liste şeması bozulmaz)', () => {
    const k = kur();
    const bozuk = { projeId: 'web', profilId: Object as unknown as string, neden: 'dis_eylem' as const, plan: PLAN, yetkiVar: () => true };
    expect(() => k.depo.ekle(bozuk)).toThrow(TypeError);
    expect(UzaktanIstekListeSonucuSemasi.safeParse({ istekler: k.depo.liste() }).success).toBe(true);
  });

  it('onay beklerken aynı proje/profil için yeni kart açıldıysa geriKoy eskisini geri koymaz', async () => {
    const k = kur();
    const eski = k.ekle();
    let yeni: ReturnType<typeof k.ekle> | null = null;
    k.uzaktanHazirlik.mockImplementationOnce(async () => {
      yeni = k.ekle();
      return hazirlik(PLAN, 'kurulum_gerekli');
    });
    expect(await uzaktanIstekKarar(k.depo, k.calistir, { istekId: eski.istekId, karar: 'onayla' }, false))
      .toMatchObject({ durum: 'kurulum_gerekli' });
    expect(k.depo.liste().map((x) => x.istekId)).toEqual([yeni!.istekId]);
  });
});

describe('uzaktanIstekKarar', () => {
  it('reddet: istek kapanır, başlatma yok', async () => {
    const k = kur();
    const i = k.ekle();
    expect(await uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'reddet' }, false))
      .toEqual({ istekId: i.istekId, durum: 'reddedildi', procId: null });
    expect(k.baslat).not.toHaveBeenCalled();
    expect(k.depo.liste()).toEqual([]);
    expect(k.olaylar).toContainEqual(expect.objectContaining({ istekId: i.istekId, durum: 'reddedildi' }));
  });

  it('onayla: sabit plan yeniden doğrulanır, baslat masaüstü onaylı sabit planla çağrılır', async () => {
    const k = kur();
    const i = k.ekle();
    expect(await uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false))
      .toEqual({ istekId: i.istekId, durum: 'baslatildi', procId: PROC });
    expect(k.uzaktanHazirlik).toHaveBeenCalledWith('web', 'dev');
    expect(k.baslat).toHaveBeenCalledWith('web', 'dev', expect.objectContaining({ plan: PLAN, masaustuOnayi: true }));
    expect(k.depo.liste()).toEqual([]);
    expect(k.olaylar).toContainEqual(expect.objectContaining({ istekId: i.istekId, durum: 'onaylandi', procId: PROC }));
  });

  it('onaydan önce plan değiştiyse başlatılmaz: calistir_plan_degisti, istek kapanır', async () => {
    const k = kur();
    const i = k.ekle();
    k.uzaktanHazirlik.mockResolvedValueOnce(hazirlik({ ...PLAN, komut: 'pnpm build && git push --force' }));
    await expect(uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false))
      .rejects.toMatchObject({ kod: 'calistir_plan_degisti' });
    expect(k.baslat).not.toHaveBeenCalled();
    expect(k.depo.liste()).toEqual([]);
  });

  it('kuyrukta plan değişirse (baslat plan_degisti) hata koduyla döner', async () => {
    const k = kur();
    const i = k.ekle();
    k.baslat.mockRejectedValueOnce(new CalistirHatasi('plan_degisti', 'x'));
    await expect(uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false))
      .rejects.toMatchObject({ kod: 'calistir_plan_degisti' });
  });

  it('kurulum gerekiyorsa başlatılmaz ve istek açık kalır', async () => {
    const k = kur();
    const i = k.ekle();
    k.uzaktanHazirlik.mockResolvedValueOnce(hazirlik(PLAN, 'kurulum_gerekli'));
    expect(await uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false))
      .toMatchObject({ durum: 'kurulum_gerekli', procId: null });
    expect(k.baslat).not.toHaveBeenCalled();
    expect(k.depo.liste().map((x) => x.istekId)).toEqual([i.istekId]);
  });

  it('planı olmayan istek onaylanamaz, yalnız reddedilir', async () => {
    const k = kur();
    const i = k.ekle(null);
    expect(k.depo.liste()[0]).toMatchObject({ plan: null, onaylanabilir: false });
    await expect(uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false))
      .rejects.toMatchObject({ kod: 'uzaktan_plan_yok' });
    expect(k.depo.liste()).toHaveLength(1);
  });

  it('uzaktan yetki kaldırıldıysa onay yürümez', async () => {
    const k = kur({ yetki: () => false });
    const i = k.ekle();
    await expect(uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false))
      .rejects.toMatchObject({ kod: 'uzaktan_kapali' });
    expect(k.baslat).not.toHaveBeenCalled();
  });

  it('kayıt modunda onay reddedilir (içerik gizli); reddet serbest', async () => {
    const k = kur();
    const i = k.ekle();
    await expect(uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, true))
      .rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(await uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'reddet' }, true)).toMatchObject({ durum: 'reddedildi' });
  });

  it('tek kullanımlık: eşzamanlı iki onaydan yalnız biri başlatır; süresi dolan bilinmez', async () => {
    let simdi = 1_000;
    const k = kur({ saat: () => simdi });
    const i = k.ekle();
    const [a, b] = await Promise.allSettled([
      uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false),
      uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false),
    ]);
    expect(a.status).toBe('fulfilled');
    expect(b).toMatchObject({ status: 'rejected', reason: { kod: 'uzaktan_istek_yok' } });
    expect(k.baslat).toHaveBeenCalledTimes(1);
    const j = k.ekle();
    simdi += 600_001;
    await expect(uzaktanIstekKarar(k.depo, k.calistir, { istekId: j.istekId, karar: 'onayla' }, false))
      .rejects.toMatchObject({ kod: 'uzaktan_istek_yok' });
  });

  it('zaten çalışıyorsa istek kapanır ve durum döner', async () => {
    const k = kur();
    const i = k.ekle();
    k.baslat.mockRejectedValueOnce(new CalistirHatasi('zaten_calisiyor', 'x'));
    expect(await uzaktanIstekKarar(k.depo, k.calistir, { istekId: i.istekId, karar: 'onayla' }, false))
      .toMatchObject({ durum: 'zaten_calisiyor' });
    expect(k.depo.liste()).toEqual([]);
  });
});

describe('/çalıştır kartı depoya düşer', () => {
  function veri() {
    return OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
      projeler: { web: { kurum: 'meanval', yol: '/sahte/web', calistir: [{ id: 'dev', ad: 'Geliştirme', komut: PLAN.komut, uzaktanGuvenli: true }] } },
      telegram: { etkin: true, gelenKomutlar: true, uzaktanCalistir: { web: 'dev' } },
    });
  }

  it('dış eylemli profil: istek sabit planla açılır, olay istekId taşır, yetki ofis.yaml eşlemesine bağlı', async () => {
    let v: ReturnType<typeof veri> | null = veri();
    const olaylar: Record<string, unknown>[] = [];
    const u = uzaktanKomutlarKur(() => v, { yaz: (o) => { olaylar.push(o as Record<string, unknown>); return 1; } }, () => undefined, () => 5);
    const depo = new UzaktanIstekDeposu({ saat: () => 5 });
    const baslat = vi.fn<CalistirServisi['baslat']>(async () => ({ procId: PROC }) as never);
    const uzaktanHazirlik = vi.fn<CalistirServisi['uzaktanHazirlik']>(async () => hazirlik());
    u.bagla({ simdi: { durum: () => { throw new Error('kullanılmaz'); } }, calistir: { uzaktanHazirlik, baslat, uzaktanIstekler: depo } });
    expect(await u.kaynak.calistir('web')).toBe('masaustu_karti');
    const [istek] = depo.liste();
    expect(istek).toMatchObject({ projeId: 'web', profilId: 'dev', neden: 'dis_eylem', plan: { komut: PLAN.komut }, onaylanabilir: true });
    expect(istek?.guvenlikNedeni).toBe('pnpm build: run olmadan izinli değil');
    expect(olaylar[0]).toMatchObject({ type: 'telegram.komut', durum: 'masaustu_karti', istekId: istek?.istekId });
    v = null;
    await expect(uzaktanIstekKarar(depo, { uzaktanHazirlik, baslat }, { istekId: istek?.istekId ?? '', karar: 'onayla' }, false))
      .rejects.toMatchObject({ kod: 'uzaktan_kapali' });
  });

  it('kuyrukta plan değişince kart güncel planla açılır', async () => {
    const olaylar: Record<string, unknown>[] = [];
    const v = veri();
    const yaml = OfisYamlSemasi.parse({ ...v, projeler: { web: { ...v.projeler?.['web'], calistir: [{ id: 'dev', ad: 'Geliştirme', komut: 'pnpm dev', uzaktanGuvenli: true }] } } });
    const u2 = uzaktanKomutlarKur(() => yaml, { yaz: (o) => { olaylar.push(o as Record<string, unknown>); return 1; } }, () => undefined);
    const depo = new UzaktanIstekDeposu();
    const guvenli: BaslatmaPlani = { ...PLAN, komut: 'pnpm dev' };
    const yeni: BaslatmaPlani = { ...PLAN, komut: 'pnpm dev', betikOzeti: 'yeni' };
    const uzaktanHazirlik = vi.fn<CalistirServisi['uzaktanHazirlik']>()
      .mockResolvedValueOnce({ durum: 'hazir', profil: profil('pnpm dev'), betikler: { dev: 'vite' }, plan: guvenli })
      .mockResolvedValueOnce({ durum: 'hazir', profil: profil('pnpm dev'), betikler: { dev: 'vite build' }, plan: yeni });
    const baslat = vi.fn<CalistirServisi['baslat']>(async () => { throw new CalistirHatasi('plan_degisti', 'x'); });
    u2.bagla({ simdi: { durum: () => { throw new Error('kullanılmaz'); } }, calistir: { uzaktanHazirlik, baslat, uzaktanIstekler: depo } });
    expect(await u2.kaynak.calistir('web')).toBe('masaustu_karti');
    expect(depo.liste()[0]).toMatchObject({ neden: 'plan_degisti', plan: { komut: 'pnpm dev' } });
    // Onayda karşılaştırılan sabit plan kuyruk sonrası güncel plandır (betik özeti 'yeni').
    uzaktanHazirlik.mockResolvedValueOnce({ durum: 'hazir', profil: profil('pnpm dev'), betikler: { dev: 'vite build' }, plan: yeni });
    baslat.mockResolvedValueOnce({ procId: PROC } as never);
    expect(await uzaktanIstekKarar(depo, { uzaktanHazirlik, baslat }, { istekId: depo.liste()[0]?.istekId ?? '', karar: 'onayla' }, false))
      .toMatchObject({ durum: 'baslatildi' });
    expect(baslat).toHaveBeenLastCalledWith('web', 'dev', expect.objectContaining({ plan: yeni, masaustuOnayi: true }));
  });
});
