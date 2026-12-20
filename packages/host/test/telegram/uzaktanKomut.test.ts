// M13 `/çalıştır` host kuralları (plan §21.4): yalnız envanterdeki proje + uzaktan açık mevcut profil;
// dış eylem/kurulum/klon/önkoşul masaüstü kartında kalır. `/durum` şablonu ad/sır taşımaz.
import { OfisYamlSemasi, type CalistirProfili, type SimdiDurumSonucu } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { disEylemliKomutMu, uzaktanKomutlarKur } from '../../src/baslat/uzaktanKomut.js';
import type { CalistirServisi } from '../../src/calistir/servis.js';
import { CalistirHatasi } from '../../src/calistir/yonetici.js';
import { durumMetniOlustur } from '../../src/telegram/durumSablonu.js';

type YamlProfil = { komut: string; uzaktanGuvenli?: boolean };

/** `web` projesinin YAML'daki `dev` profili (yoksa yalnız algılanan profil vardır). */
function veriKur(yamlProfil: YamlProfil | null = { komut: 'pnpm dev', uzaktanGuvenli: true }) {
  return OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    projeler: {
      web: { kurum: 'meanval', yol: '/sahte/web', ...(yamlProfil === null ? {} : { calistir: [{ id: 'dev', ad: 'Geliştirme', ...yamlProfil }] }) },
      api: { kurum: 'meanval', yol: '/sahte/api' },
    },
    telegram: { etkin: true, gelenKomutlar: true, uzaktanCalistir: { web: 'dev' } },
  });
}

function profil(komut: string, kaynak: CalistirProfili['kaynak'] = 'elle'): CalistirProfili {
  return { id: 'dev', ad: 'Geliştirme', komut, kaynak, tur: kaynak === 'elle' ? 'elle' : 'betik' };
}

type Hazirlik = Awaited<ReturnType<CalistirServisi['uzaktanHazirlik']>>;

function hazir(komut: string, betikler: Record<string, string> | null = { dev: 'vite' }, kaynak: CalistirProfili['kaynak'] = 'elle'): Hazirlik {
  return { durum: 'hazir', profil: profil(komut, kaynak), betikler, plan: { kok: '/sahte/web', cwd: '.', komut, betikOzeti: 'o' } };
}

function kur(hazirlik: Hazirlik, veri = veriKur(hazirlik.profil === undefined ? undefined : { komut: hazirlik.profil.komut, uzaktanGuvenli: true })) {
  const olaylar: Record<string, unknown>[] = [];
  const u = uzaktanKomutlarKur(() => veri, { yaz: (o) => { olaylar.push(o as Record<string, unknown>); return 1; } }, () => undefined, () => 5);
  const baslat = vi.fn<CalistirServisi['baslat']>(async () => ({}) as never);
  const uzaktanHazirlik = vi.fn(async () => hazirlik);
  u.bagla({ simdi: { durum: () => { throw new Error('kullanılmaz'); } }, calistir: { uzaktanHazirlik, baslat } });
  return { u, baslat, uzaktanHazirlik, olaylar };
}

describe('M13 uzaktan /çalıştır', () => {
  it('Object.prototype adları proje ya da profil sayılmaz (Fable F7)', async () => {
    const { u, baslat, uzaktanHazirlik, olaylar } = kur(hazir('pnpm dev'));
    for (const ad of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(await u.kaynak.calistir(ad)).toBe('bilinmeyen_proje');
    }
    const veri = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
      projeler: { constructor: { kurum: 'meanval', yol: '/sahte/c' }, web: { kurum: 'meanval', yol: '/sahte/web' } },
      telegram: { etkin: true, gelenKomutlar: true, uzaktanCalistir: { web: 'dev' } },
    });
    const ikinci = kur(hazir('pnpm dev'), veri);
    expect(await ikinci.u.kaynak.calistir('constructor')).toBe('uzaktan_kapali');
    expect(baslat).not.toHaveBeenCalled();
    expect(uzaktanHazirlik).not.toHaveBeenCalled();
    expect(ikinci.uzaktanHazirlik).not.toHaveBeenCalled();
    expect(olaylar).toEqual([]);
  });


  it('envanterde olmayan ve uzaktan açılmamış proje başlatılmaz', async () => {
    const { u, baslat } = kur(hazir('pnpm dev'));
    expect(await u.kaynak.calistir('yok')).toBe('bilinmeyen_proje');
    expect(await u.kaynak.calistir('api')).toBe('uzaktan_kapali');
    expect(baslat).not.toHaveBeenCalled();
  });

  it('dış eylem içeren profil uzaktanGuvenli olsa da masaüstü kartında kalır (beyaz liste ikinci hat)', async () => {
    for (const komut of ['pnpm build && git push origin main', 'npm run deploy', 'curl -X POST https://x', 'ssh sunucu up']) {
      const { u, baslat, olaylar } = kur(hazir(komut, null));
      expect(await u.kaynak.calistir('web')).toBe('masaustu_karti');
      expect(baslat).not.toHaveBeenCalled();
      expect(olaylar[0]).toMatchObject({ type: 'telegram.komut', neden: 'dis_eylem', durum: 'masaustu_karti' });
    }
    expect(disEylemliKomutMu('pnpm dev --port {PORT}', { dev: 'vite' })).toBe(false);
    // Betik gövdesi bilinmiyorsa (package.json yok) doğrulanamaz → kapalı-güvenli.
    expect(disEylemliKomutMu('pnpm dev')).toBe(true);
  });

  it('bulgu 1: uzaktanGuvenli işaretsiz YAML profili beyaz listeye uysa da masaüstü onayına düşer', async () => {
    for (const yamlProfil of [{ komut: 'pnpm dev' }, { komut: 'pnpm dev', uzaktanGuvenli: false }]) {
      const { u, baslat, olaylar } = kur(hazir('pnpm dev'), veriKur(yamlProfil));
      expect(await u.kaynak.calistir('web')).toBe('masaustu_karti');
      expect(baslat).not.toHaveBeenCalled();
      expect(olaylar[0]).toMatchObject({ type: 'telegram.komut', neden: 'onay_gerekli', durum: 'masaustu_karti' });
    }
  });

  it('bulgu 1: YAML\'da olmayan (algılanan) profil uzaktan başlatılmaz', async () => {
    const { u, baslat, olaylar } = kur(hazir('pnpm dev', { dev: 'vite' }, 'otomatik'), veriKur(null));
    expect(await u.kaynak.calistir('web')).toBe('masaustu_karti');
    expect(baslat).not.toHaveBeenCalled();
    expect(olaylar[0]).toMatchObject({ neden: 'onay_gerekli' });
  });

  it('klon/kurulum/önkoşul gereken profil yürütülmez, kart açılır', async () => {
    for (const durum of ['yerelde_degil', 'kurulum_gerekli', 'onkosul'] as const) {
      const { u, baslat, olaylar } = kur({ durum });
      expect(await u.kaynak.calistir('web')).toBe('masaustu_karti');
      expect(baslat).not.toHaveBeenCalled();
      expect(olaylar[0]).toMatchObject({ neden: durum });
    }
  });

  it('uzaktanGuvenli + beyaz liste: doğrulanan sabit planla başlar; zaten çalışıyorsa ayrı yanıt', async () => {
    const a = kur(hazir('pnpm dev'));
    expect(await a.u.kaynak.calistir('web')).toBe('baslatildi');
    expect(a.baslat).toHaveBeenCalledExactlyOnceWith('web', 'dev', expect.objectContaining({
      plan: { kok: '/sahte/web', cwd: '.', komut: 'pnpm dev', betikOzeti: 'o' } }));
    const b = kur(hazir('pnpm dev'));
    b.baslat.mockRejectedValueOnce(new CalistirHatasi('zaten_calisiyor', 'x'));
    expect(await b.u.kaynak.calistir('web')).toBe('zaten_calisiyor');
  });

  it('bulgu 2: kuyrukta plan değişti hatası masaüstü kartına döner', async () => {
    const { u, baslat, olaylar } = kur(hazir('pnpm dev'));
    baslat.mockRejectedValueOnce(new CalistirHatasi('plan_degisti', 'x'));
    expect(await u.kaynak.calistir('web')).toBe('masaustu_karti');
    expect(olaylar[0]).toMatchObject({ neden: 'plan_degisti', durum: 'masaustu_karti' });
  });

  it('bulgu 2: kuyruk içi yetki denetimi YAML\'ı yeniden okur', async () => {
    let veri = veriKur();
    const olaylar: unknown[] = [];
    const u = uzaktanKomutlarKur(() => veri, { yaz: (o) => { olaylar.push(o); return 1; } }, () => undefined);
    const yetkiler: boolean[] = [];
    const baslat = vi.fn(async (_p: string, _f: string, d?: { yetkiVar: () => boolean }) => {
      yetkiler.push(d?.yetkiVar() ?? true);
      veri = { ...veri, telegram: { ...veri.telegram, etkin: true, uzaktanCalistir: {} } };
      yetkiler.push(d?.yetkiVar() ?? true);
      veri = veriKur({ komut: 'pnpm dev' });
      yetkiler.push(d?.yetkiVar() ?? true);
      veri = veriKur({ komut: 'pnpm dev --host', uzaktanGuvenli: true });
      yetkiler.push(d?.yetkiVar() ?? true);
      return {} as never;
    });
    u.bagla({ simdi: { durum: () => { throw new Error('kullanılmaz'); } }, calistir: { uzaktanHazirlik: async () => hazir('pnpm dev'), baslat } });
    await u.kaynak.calistir('web');
    expect(yetkiler).toEqual([true, false, false, false]);
  });
});

describe('M13 /durum şablonu', () => {
  it('yalnız sayılar ve sabit metin taşır', () => {
    const d = {
      observedAt: Date.parse('2026-11-22T09:05:00'), eventCursor: 1, bekleyenOnay: 2, kurumKullanimi: [], quotas: [],
      employees: [{ durum: 'onay_bekliyor', stale: false, projeId: 'GIZLI-PROJE' }],
      applications: [{ source: 'proc', durum: 'saglikli', stale: true, projeId: 'GIZLI-PROJE' }],
      sessions: [{ kapsam: 'dis', durum: 'acik', stale: false, cwd: '/Users/ornek/GIZLI' }],
      deployments: [{ durum: 'incelendi', stale: false, panelId: 'GIZLI-PANEL', uygulamalar: [
        { ad: 'GIZLI-APP', saglik: 'sagliksiz', sonDeploy: { deploymentStatus: 'in_progress' } }] }],
    } as unknown as SimdiDurumSonucu;
    const metin = durumMetniOlustur(d);
    expect(metin).toContain('Çalışan: 1 (onay bekleyen 1, limitte 0)');
    expect(metin).toContain('süren deploy 1, sağlıksız 1');
    expect(metin).toContain('Bekleyen onay: 2');
    expect(metin).toContain('bazı gözlemler eski');
    expect(metin).not.toMatch(/GIZLI/);
  });
});
