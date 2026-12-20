import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TerminalHedef } from '@ofis/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { TerminalGecmisi, hedefKimligi, ofisOturumlari, type TerminalGecmisiSecenekleri } from '../../src/terminal/gecmis.js';
import {
  GecmisOkunamadiHatasi, cocukKaynagi, cocukOrtami, type DisOturumKaydi, type GecmisKaynagi,
} from '../../src/terminal/listeCocugu.js';

const U = (n: number): string => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;
const GH = `ghp_${'a'.repeat(36)}`;

// Sahte SDK: hesabı CLAUDE_CONFIG_DIR'den (yoksa HOME/varsayilan) seçer, son çağrının seçeneklerini ve
// ortam anahtarlarını o dizine yazar.
const SAHTE_SDK = `
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const kok = () => process.env.CLAUDE_CONFIG_DIR ?? join(process.env.HOME, 'varsayilan');
const kaydet = (ad, o) => writeFileSync(join(kok(), ad), JSON.stringify({ o, ortam: Object.keys(process.env).sort() }));
const oku = () => JSON.parse(readFileSync(join(kok(), 'oturumlar.json'), 'utf8'));
export async function listSessions(o) {
  kaydet('son-liste.json', o);
  if (kok().endsWith('yavas')) await new Promise((r) => setTimeout(r, 60000));
  return oku().slice(0, o.limit);
}
export async function getSessionInfo(id, o) {
  kaydet('son-bilgi.json', o);
  return oku().find((s) => s.sessionId === id);
}
`;

let gecici: string;
let sdkYolu: string;
const hesap = (ad: string): string => join(gecici, ad);

async function hesapKur(ad: string, oturumlar: unknown[]): Promise<void> {
  await mkdir(hesap(ad), { recursive: true });
  await writeFile(join(hesap(ad), 'oturumlar.json'), JSON.stringify(oturumlar));
}

const sdkOturumu = (n: number, ek: Record<string, unknown> = {}): Record<string, unknown> => ({
  sessionId: U(n), summary: `özet ${n}`, firstPrompt: `GİZLİ-İSTEM-${n}`, lastModified: 1000 + n,
  cwd: '/proje', gitBranch: 'main', fileSize: 10, ...ek,
});

beforeAll(async () => {
  gecici = await mkdtemp(join(tmpdir(), 'ofis-gecmis-'));
  sdkYolu = join(gecici, 'sahte-sdk.mjs');
  await writeFile(sdkYolu, SAHTE_SDK);
  await hesapKur('hesapA', [sdkOturumu(1), sdkOturumu(2, { customTitle: `Başlık ${GH} ${'x'.repeat(400)}` })]);
  await hesapKur('hesapB', [sdkOturumu(7)]);
  await hesapKur('varsayilan', [sdkOturumu(9)]);
  await hesapKur('yavas', [sdkOturumu(3)]);
  await hesapKur('bozuk', [{ sessionId: U(4), summary: 'x', lastModified: 'dün' }]);
});

afterAll(async () => {
  await rm(gecici, { recursive: true, force: true });
});

const kaynakOrtam = (): NodeJS.ProcessEnv => ({
  HOME: gecici, PATH: process.env['PATH'], CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CONFIG_DIR: '/baska', GIZLI: 'x',
});

describe('cocukOrtami', () => {
  it('yalnız beyaz listeyi ve hesap dizinini geçirir; varsayılan hesapta CLAUDE_CONFIG_DIR silinir', () => {
    expect(cocukOrtami(kaynakOrtam(), '/h/a')).toEqual({ HOME: gecici, PATH: process.env['PATH'], CLAUDE_CONFIG_DIR: '/h/a' });
    expect(cocukOrtami(kaynakOrtam(), undefined)).toEqual({ HOME: gecici, PATH: process.env['PATH'] });
  });
});

describe('cocukKaynagi (gerçek çocuk süreç, sahte SDK)', () => {
  const kaynak = (zamanAsimiMs?: number): GecmisKaynagi =>
    cocukKaynagi({ sdkYolu, kaynakOrtam: kaynakOrtam(), ...(zamanAsimiMs === undefined ? {} : { zamanAsimiMs }) });

  it('iki hesap paralel sorgulanınca birbirinin geçmişini görmez', async () => {
    const k = kaynak();
    const [a, b, a2, v] = await Promise.all([
      k.listele('/proje', 10, hesap('hesapA')), k.listele('/proje', 10, hesap('hesapB')),
      k.listele('/proje', 10, hesap('hesapA')), k.listele('/proje', 10, undefined),
    ]);
    expect(a.map((o) => o.sessionId)).toEqual([U(1), U(2)]);
    expect(a2.map((o) => o.sessionId)).toEqual([U(1), U(2)]);
    expect(b.map((o) => o.sessionId)).toEqual([U(7)]);
    expect(v.map((o) => o.sessionId)).toEqual([U(9)]);
  });

  it('includeProgrammatic:false verir, ortam mirası taşımaz, firstPrompt dönmez, başlığı redakte edip kırpar', async () => {
    const sonuc = await kaynak().listele('/proje', 5, hesap('hesapA'));
    const kayit = JSON.parse(await readFile(join(hesap('hesapA'), 'son-liste.json'), 'utf8')) as {
      o: Record<string, unknown>; ortam: string[];
    };
    expect(kayit.o).toEqual({ dir: '/proje', limit: 5, includeProgrammatic: false, includeWorktrees: false });
    expect(kayit.ortam).not.toContain('CLAUDE_CODE_ENTRYPOINT');
    expect(kayit.ortam).not.toContain('GIZLI');
    expect(JSON.stringify(sonuc)).not.toContain('GİZLİ-İSTEM');
    expect(Object.keys(sonuc[0] ?? {}).sort()).toEqual(['baslik', 'cwd', 'gitBranch', 'lastModified', 'sessionId']);
    expect(sonuc[0]?.baslik).toBe('özet 1');
    const ikinci = sonuc[1];
    expect(ikinci?.baslik.length).toBe(200);
    expect(ikinci?.baslik).not.toContain(GH);
    expect(ikinci?.baslik).toContain('[GİZLİ:github]');
  });

  it('getSessionInfo aynı hesap dizininde arar; başka hesabın oturumu bulunmaz', async () => {
    const k = kaynak();
    expect((await k.bilgi('/proje', U(7), hesap('hesapB')))?.sessionId).toBe(U(7));
    expect(await k.bilgi('/proje', U(7), hesap('hesapA'))).toBeNull();
    const kayit = JSON.parse(await readFile(join(hesap('hesapB'), 'son-bilgi.json'), 'utf8')) as { o: unknown };
    expect(kayit.o).toEqual({ dir: '/proje' });
  });

  it('zaman aşımında çocuğu öldürür ve sabit hata verir', async () => {
    await expect(kaynak(300).listele('/proje', 5, hesap('yavas'))).rejects.toThrow(GecmisOkunamadiHatasi);
  });

  it('SDK beklenmeyen biçim dönerse listeyi reddeder', async () => {
    await expect(kaynak().listele('/proje', 5, hesap('bozuk'))).rejects.toThrow('Geçmiş yanıtı geçersiz');
  });

  it('SDK yüklenemezse ayrıntı sızdırmadan hata verir', async () => {
    const k = cocukKaynagi({ sdkYolu: join(gecici, 'yok.mjs'), kaynakOrtam: kaynakOrtam() });
    await expect(k.listele('/proje', 5, hesap('hesapA'))).rejects.toThrow('Geçmiş okunamadı');
  });
});

describe('TerminalGecmisi', () => {
  let db: Db;
  let depo: TerminalDepo;
  let kok: string;
  let mod: { acik: boolean; rev: number };
  const proje: TerminalHedef = { tur: 'proje', projeId: 'ai-ofis', ad: 'AI Ofis' };

  beforeEach(async () => {
    db = dbAc(':memory:');
    migrationUygula(db);
    depo = new TerminalDepo(db);
    kok = await mkdtemp(join(tmpdir(), 'ofis-kok-'));
    mod = { acik: false, rev: 0 };
  });
  afterEach(async () => {
    db.kapat();
    await rm(kok, { recursive: true, force: true });
  });

  const dis = (n: number, ek: Partial<DisOturumKaydi> = {}): DisOturumKaydi => ({
    sessionId: U(n), baslik: `b${n}`, lastModified: 100 + n, cwd: kok, gitBranch: 'main', ...ek,
  });
  const sahteKaynak = (liste: DisOturumKaydi[]): GecmisKaynagi & { listele: ReturnType<typeof vi.fn>; bilgi: ReturnType<typeof vi.fn> } => ({
    listele: vi.fn(async () => liste),
    bilgi: vi.fn(async (_d: string, id: string) => liste.find((o) => o.sessionId === id) ?? null),
  });
  const gecmis = (kaynak: GecmisKaynagi, ek: Partial<TerminalGecmisiSecenekleri> = {}): TerminalGecmisi => new TerminalGecmisi({
    depo, kayitModu: mod, kaynak,
    kokCoz: () => kok,
    hesapDizini: (id) => {
      if (id === 'yok') throw new Error('Hesap yapılandırmada yok');
      return id === 'ana' ? undefined : `/hesaplar/${id}`;
    },
    ...ek,
  });
  const ofisEkle = (n: number, ek: Partial<Parameters<TerminalDepo['ekle']>[0]> = {}): void => {
    depo.ekle({
      termId: U(500 + n), sessionId: U(n), ...hedefKimligi(proje), hesapId: 'ana', hassasiyet: 'is', baslangic: n,
      durum: 'bitti', ...ek,
    });
  };
  const kodu = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
    } catch (e) {
      return e instanceof IpcHatasi ? e.kod : `beklenmeyen:${String(e)}`;
    }
    return 'hata yok';
  };

  it('kayıt modunda sorgu hiç başlamaz', async () => {
    const k = sahteKaynak([dis(1)]);
    mod.acik = true;
    expect(await kodu(gecmis(k).disGecmis(proje, 'ana'))).toBe('kayit_modu');
    expect(k.listele).not.toHaveBeenCalled();
  });

  it('uçuşta mod revizyonu değişirse sonuç atılır', async () => {
    const k = sahteKaynak([]);
    k.listele.mockImplementation(async () => {
      mod.rev += 1;
      return [dis(1)];
    });
    expect(await kodu(gecmis(k).disGecmis(proje, 'ana'))).toBe('kayit_modu');
    k.listele.mockImplementation(async () => {
      mod.acik = true;
      return [dis(1)];
    });
    expect(await kodu(gecmis(k).disGecmis(proje, 'ana'))).toBe('kayit_modu');
  });

  it('geçersiz sınırda varsayılanı kullanır', async () => {
    const k = sahteKaynak([dis(1)]);
    expect(await gecmis(k).disGecmis(proje, 'ana', Number.NaN)).toHaveLength(1);
    expect(k.listele).toHaveBeenCalledWith(kok, 30, undefined);
  });

  it('ofisin kendi oturumlarını ve tekrarları çıkarır, başka klasörün oturumunu almaz, sözleşme biçiminde döner', async () => {
    ofisEkle(2, { hesapId: 'ikinci' });
    const k = sahteKaynak([
      dis(1), dis(1), dis(2), dis(3, { cwd: '/baska/klasor' }), dis(4, { cwd: undefined }),
      dis(5, { cwd: await realpath(kok), gitBranch: undefined }), { ...dis(6), sessionId: 'uuid-degil' },
    ]);
    const sonuc = await gecmis(k).disGecmis(proje, 'ikinci', 10);
    expect(sonuc).toEqual([
      { sessionId: U(1), baslik: 'b1', sonDegisim: 101, gitDali: 'main' },
      { sessionId: U(5), baslik: 'b5', sonDegisim: 105 },
    ]);
    // SDK'ya seçilen hesabın dizini gider; bu hesabın tek ofis kaydı sınıra eklenir.
    expect(k.listele).toHaveBeenCalledWith(kok, 11, '/hesaplar/ikinci');
  });

  it('başka hesabın ofis satırı bu hesabın dış oturumunu gizlemez (guvenlik-5)', async () => {
    ofisEkle(1);
    const k = sahteKaynak([dis(1), dis(2)]);
    expect((await gecmis(k).disGecmis(proje, 'ikinci')).map((o) => o.sessionId)).toEqual([U(1), U(2)]);
    expect((await gecmis(k).disGecmis(proje, 'ana')).map((o) => o.sessionId)).toEqual([U(2)]);
  });

  it('oturumDogrula: aynı hesap ve klasörde true; başka hesap, klasör, UUID dışı ve hata false', async () => {
    const k = sahteKaynak([dis(1), dis(3, { cwd: '/baska' })]);
    const g = gecmis(k);
    expect(await g.oturumDogrula(U(1), proje, 'ikinci')).toBe(true);
    expect(k.bilgi).toHaveBeenCalledWith(kok, U(1), '/hesaplar/ikinci');
    expect(await g.oturumDogrula(U(2), proje, 'ikinci')).toBe(false);
    expect(await g.oturumDogrula(U(3), proje, 'ikinci')).toBe(false);
    expect(await g.oturumDogrula(U(1), proje, 'yok')).toBe(false);
    const sayi = k.bilgi.mock.calls.length;
    expect(await g.oturumDogrula('uuid-degil', proje, 'ikinci')).toBe(false);
    expect(k.bilgi.mock.calls.length).toBe(sayi);
    k.bilgi.mockRejectedValueOnce(new Error('çocuk düştü'));
    expect(await g.oturumDogrula(U(1), proje, 'ikinci')).toBe(false);
    expect(await gecmis(k, { kokCoz: () => { throw new Error('kök dışı'); } }).oturumDogrula(U(1), proje, 'ikinci')).toBe(false);
    // Kayıt modu ve canlılık sorulmaz: kimlik o an terminalde açıktır.
    mod.acik = true;
    expect(await gecmis(k, { canliMi: () => true }).oturumDogrula(U(1), proje, 'ikinci')).toBe(true);
  });

  it('sınırı uygular ve ofis oturum sayısını SDK sınırına ekler', async () => {
    ofisEkle(8);
    const k = sahteKaynak([dis(1), dis(2), dis(3)]);
    expect(await gecmis(k).disGecmis(proje, 'ana', 2)).toHaveLength(2);
    expect(k.listele).toHaveBeenCalledWith(kok, 3, undefined);
  });

  it('bilinmeyen hesap ve çözülemeyen hedef kodlu hatadır', async () => {
    const k = sahteKaynak([]);
    expect(await kodu(gecmis(k).disGecmis(proje, 'yok'))).toBe('hesap_gecersiz');
    const kokYok = gecmis(k, { kokCoz: () => { throw new Error('kök dışı'); } });
    expect(await kodu(kokYok.disGecmis(proje, 'ana'))).toBe('hedef_gecersiz');
    expect(k.listele).not.toHaveBeenCalled();
  });

  it('surdurDogrula: aynı hesapta ve klasörde bulunan oturumu onaylar', async () => {
    const k = sahteKaynak([dis(1)]);
    expect(await gecmis(k).surdurDogrula(U(1), proje, 'ikinci')).toEqual({ sessionId: U(1), kok, hesapDizini: '/hesaplar/ikinci' });
    expect(k.bilgi).toHaveBeenCalledWith(kok, U(1), '/hesaplar/ikinci');
  });

  it('surdurDogrula: UUID olmayan kimlik çocuğa hiç gitmez', async () => {
    const k = sahteKaynak([dis(1)]);
    expect(await kodu(gecmis(k).surdurDogrula('../../etc/passwd', proje, 'ana'))).toBe('hesap_gecersiz');
    expect(k.bilgi).not.toHaveBeenCalled();
  });

  it('surdurDogrula: hesapta yoksa hesap_gecersiz, klasör eşleşmezse hedef_gecersiz', async () => {
    const k = sahteKaynak([dis(3, { cwd: '/baska' }), dis(4, { cwd: undefined })]);
    expect(await kodu(gecmis(k).surdurDogrula(U(1), proje, 'ana'))).toBe('hesap_gecersiz');
    expect(await kodu(gecmis(k).surdurDogrula(U(3), proje, 'ana'))).toBe('hedef_gecersiz');
    expect(await kodu(gecmis(k).surdurDogrula(U(4), proje, 'ana'))).toBe('hedef_gecersiz');
  });

  it('surdurDogrula: canlı terminal varsa oturum_mesgul (DB ya da bellek)', async () => {
    const k = sahteKaynak([dis(1), dis(2)]);
    ofisEkle(1, { durum: 'canli' });
    expect(await kodu(gecmis(k).surdurDogrula(U(1), proje, 'ana'))).toBe('oturum_mesgul');
    expect(await kodu(gecmis(k, { canliMi: (id) => id === U(2) }).surdurDogrula(U(2), proje, 'ana'))).toBe('oturum_mesgul');
    expect(k.bilgi).not.toHaveBeenCalled();
  });

  it('surdurDogrula: ofis kaydı başka hesap ya da hedefe aitse reddeder', async () => {
    const k = sahteKaynak([dis(1)]);
    ofisEkle(1);
    expect(await kodu(gecmis(k).surdurDogrula(U(1), proje, 'ikinci'))).toBe('hesap_gecersiz');
    expect(await kodu(gecmis(k).surdurDogrula(U(1), { tur: 'kisisel', konu: 'saglik' }, 'ana'))).toBe('hedef_gecersiz');
    expect(await gecmis(k).surdurDogrula(U(1), proje, 'ana')).toMatchObject({ sessionId: U(1) });
  });
});

describe('ofisOturumlari', () => {
  it('yalnız kimlik, hedef, hesap ve zaman döner; hedef ve hesap süzülür', () => {
    const db = dbAc(':memory:');
    migrationUygula(db);
    const depo = new TerminalDepo(db);
    depo.ekle({ termId: U(1), sessionId: U(11), hedefTur: 'proje', hedefId: 'ai-ofis', hesapId: 'ana', hassasiyet: 'is', baslangic: 5 });
    const saglik = hedefKimligi({ tur: 'kisisel', konu: 'saglik' });
    depo.ekle({ termId: U(2), sessionId: U(12), ...saglik, hesapId: 'ana', hassasiyet: 'ozel', baslangic: 6 });
    depo.ekle({ termId: U(3), sessionId: U(13), hedefTur: 'proje', hedefId: 'ai-ofis', hesapId: 'ikinci', hassasiyet: 'is', baslangic: 7 });
    // Kişisel konu adı DB'ye yazılmaz: opak `k_` + 16 hex; ad diskteki klasör eşlemesinden gelir.
    expect(saglik.hedefId).toMatch(/^k_[0-9a-f]{16}$/);
    expect(JSON.stringify(db.all('SELECT * FROM terminal_oturumu'))).not.toContain('saglik');
    const konuAdi = (id: string): string | undefined => (id === saglik.hedefId ? 'saglik' : undefined);
    expect(ofisOturumlari(depo, { hesapId: 'ana' }).map((o) => o.termId)).toEqual([U(1)]);
    expect(ofisOturumlari(depo, { hesapId: 'ana' }, (id) => (id === 'ai-ofis' ? 'AI Ofis' : undefined), konuAdi)).toEqual([
      {
        termId: U(2), sessionId: U(12), hedef: { tur: 'kisisel', konu: 'saglik' }, hesapId: 'ana',
        durum: 'canli', baslangic: 6, sonEtkinlik: 6,
      },
      {
        termId: U(1), sessionId: U(11), hedef: { tur: 'proje', projeId: 'ai-ofis', ad: 'AI Ofis' }, hesapId: 'ana',
        durum: 'canli', baslangic: 5, sonEtkinlik: 5,
      },
    ]);
    expect(ofisOturumlari(depo, { hedef: { tur: 'proje', projeId: 'ai-ofis', ad: 'x' } }).map((o) => o.termId)).toEqual([U(3), U(1)]);
    db.kapat();
  });
});

// Gerçek SDK ile duman (ağ ve token yok); kullanıcının oturum dizinine bağlı olduğu için isteğe bağlı.
describe.skipIf(process.env['OFIS_DUMAN_GECMIS'] !== '1')('gerçek SDK dumanı', () => {
  it('bu repo dizininde içerik yazdırmadan sayı ve alan adları', async () => {
    const dizin = process.env['OFIS_DUMAN_DIZIN'] ?? fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
    expect(existsSync(dizin)).toBe(true);
    const liste = await cocukKaynagi().listele(dizin, 20, undefined);
    expect(liste.length).toBeGreaterThan(0);
    for (const o of liste) {
      expect(Object.keys(o).every((a) => ['sessionId', 'baslik', 'lastModified', 'gitBranch', 'cwd'].includes(a))).toBe(true);
    }
  });
});
