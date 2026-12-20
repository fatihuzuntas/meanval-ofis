import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  KABUL_MCP_KIMLIKLERI, YETENEK_SATIR_KIMLIKLERI, YetenekListeSonucuSemasi, YetenekYoklaSonucuSemasi,
  type YetenekSatiri,
} from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { YETENEK_KATALOGU, MCP_KATALOGU } from '../../src/yetenek/katalog.js';
import { YetenekServisi, type YetenekServisSecenekleri } from '../../src/yetenek/index.js';
import { sahteEnvanter, sahteKayit, testDb } from './yardimci.js';

let db: Db;
let zaman = 1_000_000;
beforeEach(() => {
  db = testDb();
  zaman = 1_000_000;
});
afterEach(() => db.kapat());

function servis(kayitlar: ReturnType<typeof sahteKayit>[], ek: Partial<YetenekServisSecenekleri> = {}) {
  const env = sahteEnvanter(kayitlar);
  const yaz = vi.fn();
  const s = new YetenekServisi({ db, envanter: env.fn, saat: () => zaman, yayinci: { yaz }, ...ek });
  return { s, env, yaz };
}
const mcpDurum = (satirlar: YetenekSatiri[], id: string) => satirlar.find((x) => x.id === id);

describe('katalog', () => {
  it('17 kaynak yeteneği ve 5 kabul MCP kimliği (+ coolify) eksiksiz', () => {
    expect(YETENEK_KATALOGU.map((k) => k.id)).toEqual([...YETENEK_SATIR_KIMLIKLERI]);
    expect(YETENEK_KATALOGU).toHaveLength(17);
    expect(MCP_KATALOGU.map((m) => m.id)).toEqual(expect.arrayContaining([...KABUL_MCP_KIMLIKLERI]));
  });
});

describe('M3 kabul 17: probe yoksa hazır yok', () => {
  it('hiç probe yokken HİÇBİR satır hazır değil; görev başlatılamaz', async () => {
    const { s } = servis([]);
    const r = await s.liste();
    expect(YetenekListeSonucuSemasi.parse(r)).toBeTruthy();
    expect(r.satirlar).toHaveLength(17);
    for (const x of [...r.satirlar, ...r.mcp]) {
      expect(x.durum, x.id).not.toBe('hazir');
      if (x.durum !== 'desteklenmiyor') expect(x.durum, x.id).toBe('bilinmiyor');
      expect(x.gorevBaslatilabilir, x.id).toBe(false);
      expect(x.elleDevam, x.id).not.toBeNull();
      for (const h of x.hucreler) expect(h.durum, `${x.id}/${h.saglayici}`).not.toBe('hazir');
    }
    expect(r.sonYoklama).toBeNull();
  });

  it('boş araç listesi: Figma/Stitch/GA4/Sheets/Blender beşi "bağlantı gerekli", görev başlamaz, elle devam yolu var', async () => {
    const { s } = servis([]);
    const y = await s.yokla();
    expect(YetenekYoklaSonucuSemasi.parse(y).promptGonderilmedi).toBe(true);
    const r = await s.liste();
    for (const id of KABUL_MCP_KIMLIKLERI) {
      const x = mcpDurum(r.mcp, id);
      expect(x?.durum, id).toBe('baglanti_gerekli');
      expect(x?.gorevBaslatilabilir).toBe(false);
      expect(x?.elleDevam).toMatch(/\S/);
      const kanitli = x?.hucreler.filter((h) => h.durum === 'baglanti_gerekli') ?? [];
      expect(kanitli.length).toBeGreaterThan(0);
      expect(kanitli[0]?.kanit).toBe('yardim_dokuman');
    }
    for (const id of ['figma_tasarim', 'ga4_analitik', 'blender_3d', 'ui_mockup', 'vektor_svg']) {
      expect(mcpDurum(r.satirlar, id)?.durum, id).toBe('baglanti_gerekli');
    }
    expect((await s.gorevOnKosulu('figma')).izin).toBe(false);
    expect((await s.gorevOnKosulu('figma_tasarim')).elleDevam).toMatch(/Figma/);
  });

  it('probe_siz hazır testi: capability_probe tablosu boşken satır "hazır" olamaz (tablo sayısı 0)', async () => {
    const { s } = servis([sahteKayit('claude', 'figma')]);
    // yokla ÇAĞRILMADI: envanterde araç var ama probe kaydı yok.
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM capability_probe')?.n).toBe(0);
    expect(mcpDurum((await s.liste()).mcp, 'figma')?.durum).toBe('bilinmiyor');
  });

  it('çalışan stdio sunucu + probe → hazır; kanıt yardim_dokuman (denendi değil)', async () => {
    const { s } = servis([sahteKayit('claude', 'figma-mcp'), sahteKayit('codex', 'higgsfield-blender')]);
    await s.yokla();
    const r = await s.liste();
    expect(mcpDurum(r.mcp, 'figma')).toMatchObject({ durum: 'hazir', gorevBaslatilabilir: true, elleDevam: null });
    expect(mcpDurum(r.mcp, 'figma')?.hucreler.find((h) => h.saglayici === 'claude')?.kanit).toBe('yardim_dokuman');
    expect(mcpDurum(r.mcp, 'blender')?.durum).toBe('hazir');
    expect(mcpDurum(r.satirlar, 'blender_3d')?.durum).toBe('hazir');
    expect(mcpDurum(r.satirlar, 'ui_mockup')?.durum).toBe('hazir'); // anyOf: stitch yok ama figma hazır
    expect(mcpDurum(r.mcp, 'stitch')?.durum).toBe('baglanti_gerekli');
  });
});

describe('durum eşlemesi', () => {
  it('anyOf: figma hazırsa ui_mockup hazır', async () => {
    const { s } = servis([sahteKayit('claude', 'figma')]);
    await s.yokla();
    expect(mcpDurum((await s.liste()).satirlar, 'ui_mockup')?.durum).toBe('hazir');
  });

  it('uzak (http) eşleşme kanıtsız: bilinmiyor; devre dışı ve kimlik reddi: bağlantı gerekli', async () => {
    const { s } = servis([
      sahteKayit('claude', 'stitch', { basladi: false, tasiyici: 'http' }),
      sahteKayit('claude', 'sheets', { basladi: false, devreDisi: true }),
      sahteKayit('claude', 'analytics-mcp', { basladi: false, durum: 'rpc-reddi' }),
    ]);
    await s.yokla();
    const r = await s.liste();
    expect(mcpDurum(r.mcp, 'stitch')?.durum).toBe('bilinmiyor');
    expect(mcpDurum(r.mcp, 'sheets')?.durum).toBe('baglanti_gerekli');
    expect(mcpDurum(r.mcp, 'ga4')?.durum).toBe('baglanti_gerekli');
  });

  it('zaman aşımı "bozuk" değil "bilinmiyor" sayılır', async () => {
    const { s } = servis([sahteKayit('claude', 'figma', { basladi: false, durum: 'zaman-asimi' })]);
    await s.yokla();
    expect(mcpDurum((await s.liste()).mcp, 'figma')?.durum).toBe('bilinmiyor');
  });

  it('araç sayısı 0 olan sunucu hazır sayılmaz', async () => {
    const { s } = servis([sahteKayit('claude', 'figma', { toolSayisi: 0 })]);
    await s.yokla();
    expect(mcpDurum((await s.liste()).mcp, 'figma')?.durum).not.toBe('hazir');
  });

  it('TTS doğrudan üretim yok; video kanıtsız "test edilmedi", eklenti görülse de hazır değil', async () => {
    const { s } = servis([], {
      ozellikYoklayici: async (sg) => (sg === 'agy'
        ? { surum: '1', ozellikler: [], denetlenen: ['video_flow'], ayrinti: { video_flow: { durum: 'unknown' } } } : null),
    });
    await s.yokla();
    const r = await s.liste();
    expect(mcpDurum(r.satirlar, 'ses_tts')).toMatchObject({ durum: 'desteklenmiyor', dogrudanUretimYok: true, gorevBaslatilabilir: false });
    expect(mcpDurum(r.satirlar, 'video')).toMatchObject({ durum: 'bilinmiyor', dogrudanUretimYok: false, gorevBaslatilabilir: false });
    expect(mcpDurum(r.satirlar, 'video')?.gerekce).toMatch(/^Test edilmedi/);
  });

  it('kapalı sağlayıcı: hücre ve satır "kapalı"', async () => {
    const { s } = servis([sahteKayit('claude', 'figma')], { kapaliSaglayicilar: () => new Set(['claude']) });
    await s.yokla();
    const r = await s.liste();
    expect(mcpDurum(r.mcp, 'figma')?.durum).toBe('kapali');
    expect(mcpDurum(r.mcp, 'figma')?.gorevBaslatilabilir).toBe(false);
  });

  it('filtre: durum ve sağlayıcı', async () => {
    const { s } = servis([sahteKayit('claude', 'figma')]);
    await s.yokla();
    const hazir = await s.liste({ durum: 'hazir' });
    expect(hazir.mcp.map((x) => x.id)).toEqual(['figma']);
    const codex = await s.liste({ saglayici: 'codex' });
    expect(codex.mcp.map((x) => x.id)).toEqual(expect.arrayContaining(['blender', 'coolify']));
    expect(codex.mcp.map((x) => x.id)).not.toContain('figma');
  });

  it('bilinmeyen yetenek: görev başlatılamaz', async () => {
    const { s } = servis([]);
    expect(await s.gorevOnKosulu('yok_boyle')).toMatchObject({ izin: false });
  });
});

describe('bayatlama ve özellik yoklaması', () => {
  it('MCP eklenince (profil değişince) eski probe bayatlar → bilinmiyor; yeniden yoklayınca hazır', async () => {
    const kayitlar = [sahteKayit('claude', 'figma')];
    const { s } = servis(kayitlar);
    await s.yokla();
    expect((await s.liste()).mcp.find((x) => x.id === 'figma')?.durum).toBe('hazir');
    kayitlar.push(sahteKayit('claude', 'baska-mcp'));
    const r = await s.liste();
    const f = r.mcp.find((x) => x.id === 'figma');
    expect(f?.durum).toBe('bilinmiyor');
    expect(f?.gerekce).toMatch(/değişti/);
    await s.yokla();
    expect((await s.liste()).mcp.find((x) => x.id === 'figma')?.durum).toBe('hazir');
  });

  it('belge kanıtı 48 saat sonra bayatlar', async () => {
    const { s } = servis([sahteKayit('claude', 'figma')]);
    await s.yokla();
    zaman += 49 * 3600 * 1000;
    expect((await s.liste()).mcp.find((x) => x.id === 'figma')?.durum).toBe('bilinmiyor');
  });

  it('sağlayıcı sürümü değişince bayatlar', async () => {
    let surum = '1.0';
    const { s } = servis([sahteKayit('claude', 'figma')], { surumler: () => ({ claude: surum }) });
    await s.yokla();
    expect((await s.liste()).mcp.find((x) => x.id === 'figma')?.durum).toBe('hazir');
    surum = '2.0';
    expect((await s.liste()).mcp.find((x) => x.id === 'figma')?.durum).toBe('bilinmiyor');
  });

  it('özellik yoklayıcı: yerleşik özellik bulunursa hazır, yoksa bağlantı gerekli; null ise probe yazılmaz', async () => {
    const { s } = servis([], {
      ozellikYoklayici: async (sg) => (sg === 'codex' ? { surum: '9.1', ozellikler: ['image_gen'] } : sg === 'agy' ? { surum: '3', ozellikler: [] } : null),
    });
    await s.yokla();
    const r = await s.liste();
    const resim = r.satirlar.find((x) => x.id === 'resim_uret');
    expect(resim?.hucreler.find((h) => h.saglayici === 'codex')?.durum).toBe('hazir');
    expect(resim?.hucreler.find((h) => h.saglayici === 'agy')?.durum).toBe('baglanti_gerekli');
    expect(resim?.hucreler.find((h) => h.saglayici === 'claude')?.durum).toBe('desteklenmiyor');
    expect(resim?.durum).toBe('hazir');
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM capability_probe WHERE provider = 'claude' AND capability_id = 'resim_uret'")?.n).toBe(0);
    // matris tohumu kanıt değildir: web_arama için codex yoklaması özellik içermiyor → hazır değil
    expect(r.satirlar.find((x) => x.id === 'web_arama')?.durum).not.toBe('hazir');
  });

  it("'tahmin' düzeyindeki available hazır yapmaz", async () => {
    const { s } = servis([]);
    s.depo.ekle({
      capabilityId: 'figma', provider: 'claude', accountRef: 'varsayilan', model: null, transport: 'cli',
      providerVersion: null, profileHash: 'x', status: 'available', evidenceLevel: 'tahmin', evidenceRef: null,
      observedAt: zaman, result: {},
    });
    expect((await s.liste()).mcp.find((x) => x.id === 'figma')?.durum).toBe('bilinmiyor');
  });
});

describe('sıfır token ve olaylar', () => {
  it('liste yalnız envanter okur (yokla=false); yokla yoklama ister; CLI başlatılırsa reddedilir', async () => {
    const { s, env } = servis([]);
    await s.liste();
    await s.yokla();
    expect(env.cagrilar).toEqual([false, true]);
    const kotu = new YetenekServisi({
      db, saat: () => zaman,
      envanter: async () => ({ zaman: 1, kayitlar: [], saglayiciCliBaslatildi: 1 }),
    });
    await expect(kotu.yokla()).rejects.toThrow(/sıfır token/);
  });

  it('durum değişince capability.changed yayınlanır; aynı durum tekrarında yayınlanmaz', async () => {
    const { s, yaz } = servis([sahteKayit('claude', 'figma')]);
    const y1 = await s.yokla();
    expect(y1.degisen).toBe(y1.probeSayisi);
    const ilk = yaz.mock.calls.length;
    expect(ilk).toBe(y1.probeSayisi);
    expect(yaz.mock.calls[0]?.[0]).toMatchObject({ type: 'capability.changed' });
    const y2 = await s.yokla();
    expect(y2.degisen).toBe(0);
    expect(yaz.mock.calls.length).toBe(ilk);
  });

  it('gerçek OlayYazici capability.changed olayını kabul eder', async () => {
    const yazici = new OlayYazici(db, { araMs: 5 });
    const s = new YetenekServisi({ db, envanter: sahteEnvanter([]).fn, yayinci: yazici, saat: () => zaman });
    await s.yokla();
    yazici.kapat();
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM event WHERE type = 'capability.changed'")?.n).toBeGreaterThan(0);
  });

  it('liste sonucu sunucu adı, yol ya da sır içermez', async () => {
    const { s } = servis([sahteKayit('claude', 'coolify-musteri-gizli', { sunucuAdi: 'musteri-adi' })]);
    await s.yokla();
    const json = JSON.stringify([await s.liste(), db.all('SELECT * FROM capability_probe')]);
    expect(json).not.toContain('musteri');
    expect(json).not.toContain('gizli');
  });
});
