// Projeli rol rutini: `proje` + `istem` görev başlatmaya taşınır; hedef proje pasifse tetik atlanır.
import { OfisYamlSemasi, type OfisYaml, type Olay } from '@ofis/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { farkSiniflandir } from '../../src/config/onayBandi.js';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { orkestraRutinBaslaticisi, rutinIstemi } from '../../src/rutinler/baslatici.js';
import { PROJE_ARSIVDE, PROJE_BEKLEMEDE, RutinServisi, type RutinBaslatma } from '../../src/rutinler/servis.js';

const DK = 60_000;
const SAAT = 3_600_000;
const GUN0 = Date.parse('2026-11-22T06:00:00Z'); // 09:00 İstanbul
const ISTEM = 'Açık PR’ları gözden geçir.';
const OLCUT = 'Her PR için karar yazılmış olmalı.';

type Rutin = NonNullable<OfisYaml['rutinler']>[number];
type ProjeDurumu = 'aktif' | 'beklemede' | 'arsiv' | undefined;

function rolYaml(durum: ProjeDurumu, ek: Partial<Rutin> = {}): OfisYaml {
  return {
    projeler: { p1: { kurum: 'meanval', ...(durum === undefined ? {} : { durum }) } },
    calisanlar: [{ id: 'yazar', projeler: ['p1'] }],
    rutinler: [{ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'yazar', etkin: true, proje: 'p1', istem: ISTEM, ...ek }],
  } as unknown as OfisYaml;
}
function sorumluYaml(durum: ProjeDurumu): OfisYaml {
  return {
    projeler: { p1: { kurum: 'meanval', sorumlu: { saglayici: 'claude', hesap: 'h' }, ...(durum === undefined ? {} : { durum }) } },
    rutinler: [{ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'p1', etkin: true }],
  } as unknown as OfisYaml;
}

type Olustur = (p: { calisanId: string; prompt: string; projeId?: string }, ek: object) => Promise<{ gorevId: string }>;
const sahteOlustur = () => vi.fn<Olustur>(async () => ({ gorevId: 'g9' }));

let db: Db;
let olaylar: Olay[];
let baslat: ReturnType<typeof vi.fn<(g: RutinBaslatma) => Promise<{ gorevId: string }>>>;
let veri: OfisYaml;
let an = 0;

function kur(): RutinServisi {
  return new RutinServisi({ db, etkin: () => veri, olayYaz: (o) => olaylar.push(o), baslat, saat: () => an });
}
async function tikle(s: RutinServisi, t: number): Promise<void> {
  an = t;
  await s.tik({ simdi: t });
}
async function ilkTetik(s: RutinServisi): Promise<void> {
  await tikle(s, GUN0 - DK);
  await tikle(s, GUN0 + 10_000);
}
function sonuclar(): string[] {
  return db.all<{ outcome: string }>('SELECT outcome FROM routine_fire ORDER BY scheduled_for').map((r) => r.outcome);
}
function nedenler(): unknown[] {
  return olaylar.map((o) => (o as { neden?: string }).neden);
}

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  olaylar = [];
  baslat = vi.fn(async () => ({ gorevId: 'g1' }));
});

describe('projeli rol rutini', () => {
  it('aktif projede proje ve istemle bir kez başlatır', async () => {
    veri = rolYaml('aktif');
    await ilkTetik(kur());
    expect(baslat).toHaveBeenCalledTimes(1);
    expect(baslat).toHaveBeenCalledWith({ rutinId: 'sabah', calisanId: 'yazar', zaman: GUN0, projeId: 'p1', istem: ISTEM });
    expect(sonuclar()).toEqual(['calisti']);
    // Olay yükü istem metni taşımaz.
    expect(JSON.stringify(olaylar)).not.toContain(ISTEM);
  });

  it('orkestra köprüsü projeId ve istemi geçirir, yineDeCalistir vermez', async () => {
    const olustur = sahteOlustur();
    const b = orkestraRutinBaslaticisi({ olustur }, db);
    await b({ rutinId: 'sabah', calisanId: 'yazar', zaman: GUN0, projeId: 'p1', istem: ISTEM });
    const [p, ek] = olustur.mock.calls[0] ?? [];
    expect(p).toMatchObject({ calisanId: 'yazar', projeId: 'p1' });
    expect(p?.prompt).toContain(ISTEM);
    expect(p).not.toHaveProperty('yineDeCalistir');
    expect(ek).not.toHaveProperty('yineDeCalistir');
  });

  it('istemsiz ve projesiz başlatmada sabit şablon ve projeId yok', async () => {
    const olustur = sahteOlustur();
    await orkestraRutinBaslaticisi({ olustur }, db)({ rutinId: 'sabah', calisanId: 'yazar', zaman: GUN0 });
    const p = olustur.mock.calls[0]?.[0];
    expect(p).not.toHaveProperty('projeId');
    expect(p?.prompt).toBe('Rutin görevi "sabah". Çalışma talimatındaki bu rutin işini yap ve kısa bir rapor ver; dış eylem gerekirse onay kartı iste.');
  });

  it('etkin değilken başlatma yok', async () => {
    veri = rolYaml('aktif', { etkin: false });
    const s = kur();
    for (let t = GUN0 - SAAT; t <= GUN0 + 2 * SAAT; t += DK) await tikle(s, t);
    expect(baslat).not.toHaveBeenCalled();
  });
});

describe('kabul ölçütü', () => {
  const sablonsuz = 'Rutin görevi "sabah". Çalışma talimatındaki bu rutin işini yap ve kısa bir rapor ver; dış eylem gerekirse onay kartı iste.';
  const istemli = `Rutin görevi "sabah".\n\n${ISTEM}\n\nKısa bir rapor ver; dış eylem gerekirse onay kartı iste.`;
  const temel = { rutinId: 'sabah', calisanId: 'yazar', zaman: GUN0 };
  const kacKez = (metin: string, aranan: string): number => metin.split(aranan).length - 1;

  it('liste ölçütü taşır; ölçütsüz rutinde alan yok', () => {
    veri = rolYaml('aktif', { kabulOlcutu: OLCUT });
    expect(kur().liste().rutinler[0]?.kabulOlcutu).toBe(OLCUT);
    veri = rolYaml('aktif');
    expect(kur().liste().rutinler[0]).not.toHaveProperty('kabulOlcutu');
  });

  it('ölçütlü rutin başlatmaya kabulOlcutu taşır', async () => {
    veri = rolYaml('aktif', { kabulOlcutu: OLCUT });
    await ilkTetik(kur());
    expect(baslat).toHaveBeenCalledTimes(1);
    expect(baslat.mock.calls[0]?.[0].kabulOlcutu).toBe(OLCUT);
  });

  it('ölçüt istemin sonuna tam bir kez eklenir (istemli ve istemsiz)', () => {
    const ek = `\n\nKabul ölçütü: ${OLCUT}\nRaporda bu ölçütün karşılanıp karşılanmadığını açıkça yaz.`;
    const a = rutinIstemi({ ...temel, istem: ISTEM, kabulOlcutu: OLCUT });
    const b = rutinIstemi({ ...temel, kabulOlcutu: OLCUT });
    expect(a).toBe(istemli + ek);
    expect(b).toBe(sablonsuz + ek);
    expect(kacKez(a, `Kabul ölçütü: ${OLCUT}`)).toBe(1);
    expect(kacKez(b, `Kabul ölçütü: ${OLCUT}`)).toBe(1);
  });

  it('ölçütsüz istem bugünküyle birebir aynı', () => {
    expect(rutinIstemi({ ...temel, istem: ISTEM })).toBe(istemli);
    expect(rutinIstemi(temel)).toBe(sablonsuz);
  });

  it('etkin değilken ölçütlü rutin de başlatılmaz', async () => {
    veri = rolYaml('aktif', { etkin: false, kabulOlcutu: OLCUT });
    const s = kur();
    for (let t = GUN0 - SAAT; t <= GUN0 + 2 * SAAT; t += DK) await tikle(s, t);
    expect(baslat).toHaveBeenCalledTimes(0);
  });
});

describe('pasif hedef proje', () => {
  const durumlar: Array<[string, () => OfisYaml, string]> = [
    ['rol: beklemede', () => rolYaml('beklemede'), PROJE_BEKLEMEDE],
    ['rol: durum yazılmamış', () => rolYaml(undefined), PROJE_BEKLEMEDE],
    ['sorumlu: beklemede', () => sorumluYaml('beklemede'), PROJE_BEKLEMEDE],
    ['sorumlu: durum yazılmamış', () => sorumluYaml(undefined), PROJE_BEKLEMEDE],
    ['rol: arşiv', () => rolYaml('arsiv'), PROJE_ARSIVDE],
    ['sorumlu: arşiv', () => sorumluYaml('arsiv'), PROJE_ARSIVDE],
  ];

  it.each(durumlar)('%s: zamanında tetik atlanır', async (_ad, yap, neden) => {
    veri = yap();
    await ilkTetik(kur());
    expect(baslat).not.toHaveBeenCalled();
    expect(sonuclar()).toEqual(['atlandi']);
    expect(nedenler()).toEqual([neden]);
  });

  it.each(durumlar)("%s: 'calistir' telafisi de atlanır", async (_ad, yap, neden) => {
    const temel = yap();
    veri = { ...temel, rutinler: temel.rutinler?.map((r) => ({ ...r, telafi: 'calistir' as const })) } as OfisYaml;
    await ilkTetik(kur());
    await tikle(kur(), GUN0 + 3 * 24 * SAAT + 20 * DK);
    expect(baslat).not.toHaveBeenCalled();
    expect(sonuclar()).toEqual(['atlandi', 'atlandi']);
    expect(nedenler()).toEqual([neden, neden]);
  });

  it.each(durumlar)("%s: 'sor' telafisi kart açmaz, kaçan slot engel koduyla atlanır", async (_ad, yap, neden) => {
    veri = yap();
    await ilkTetik(kur());
    const s = kur();
    const zaman = GUN0 + 2 * 24 * SAAT;
    await tikle(s, zaman + 20 * DK);
    expect(baslat).not.toHaveBeenCalled();
    expect(sonuclar()).toEqual(['atlandi', 'atlandi']);
    expect(nedenler()).toEqual([neden, neden]);
    expect(s.liste().rutinler[0]?.bekleyenZaman).toBeNull();
  });
});

describe('onay bandı', () => {
  function yapilandirma(rutin: Record<string, unknown>): OfisYaml {
    return OfisYamlSemasi.parse({
      surum: 4,
      ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis', saatDilimi: 'Europe/Istanbul' },
      kurumlar: {
        meanval: { ad: 'Meanval', takmaAd: 'Kurum A', renk: '#2F80ED' },
        kisisel: { ad: 'Kişisel', takmaAd: 'Özel', renk: '#56CCF2' },
      },
      hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }],
      odalar: [{ id: 'beyin', ad: 'Beyin' }],
      projeler: { p1: { kurum: 'meanval', durum: 'aktif' }, p2: { kurum: 'meanval', durum: 'aktif' } },
      calisanlar: [{ id: 'yazar', oda: 'beyin', rol: 'Yazar', projeler: 'tum-aktif', saglayici: 'claude', hesap: 'claude-ana' }],
      rutinler: [{ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'yazar', ...rutin }],
    });
  }

  it('var olan rutinde istem ve proje değişimi onay ister', () => {
    const eski = yapilandirma({ proje: 'p1', istem: 'Eski istem' });
    const yeni = yapilandirma({ proje: 'p2', istem: 'Yeni istem' });
    const { onayGerekli } = farkSiniflandir(eski, yeni);
    const alanlar = onayGerekli.map((d) => String(d.yol[d.yol.length - 1]));
    expect(alanlar).toEqual(expect.arrayContaining(['istem', 'proje']));
  });
});
