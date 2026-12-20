// M7 eksikleri (İş Kabul teslimi, dış CLI ziyaretçisi) ve M4 kabul 4 (İş Kabul → pod/masa, resim önizlemesi).
import { readFileSync } from 'node:fs';
import type { Olay } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import {
  SABIT_BALON, SahneModeli, SahneYonetmeni, ZIYARETCI_IDLERI, Ziyaretciler, demoSahnesiKur,
} from '../src/index.js';
import type { KarakterIstegi, ModelCiktisi, ZamanliEfekt } from '../src/index.js';

const ofis = (type: string, yuk: Record<string, unknown>): Olay => ({ type, ts: 0, ...yuk } as Olay);
const kosu = { provider: 'demo', accountId: 'demo', seq: 0, ts: 0 } as const;

function modelKur(): SahneModeli {
  return new SahneModeli({
    gmId: 'gm', calisanlar: ['is-kabul', 'gorsel'],
    projeler: [{ id: 'site', durum: 'aktif' }, { id: 'pod-p', durum: 'gecici' }, { id: 'kutu-p', durum: 'arsiv' }],
  });
}

const karakterler = (c: ModelCiktisi[]): KarakterIstegi[] => c.filter((x): x is KarakterIstegi => x.tur === 'karakter');

describe('intake.teslim (M7): İş Kabul dosyayla sorumluya yürür', () => {
  it('kaynak dosya taşıyarak gidip döner, hedefte teslim kapısı ve "yeni dosya" balonu', () => {
    const m = modelKur();
    const c = m.uygula(ofis('intake.teslim', { calisanId: 'is-kabul', hedefCalisanId: 'pod-p', projeId: 'pod-p' }));
    const [kaynak, hedef] = karakterler(c);
    expect(kaynak?.karakterId).toBe('is-kabul');
    expect(kaynak?.gosterim.durum).toBe('dosya_teslim');
    expect(kaynak?.gosterim.poz).toBe('kutu-tasir');
    expect(kaynak?.yuruyus).toEqual({ tur: 'teslim', calisanId: 'pod-p' });
    expect(kaynak?.donus).toBe(true);
    expect(kaynak?.sonra?.konum).toBe('masa');
    expect(c).toContainEqual({ tur: 'teslim', gmId: 'is-kabul', hedefId: 'pod-p' });
    expect(hedef?.karakterId).toBe('pod-p');
    expect(hedef?.gosterim.balon).toBe(SABIT_BALON.dosyaGeldi);
  });

  it('hedef bilinmiyorsa proje sorumlusu; ikisi de yoksa ya da kaynak yoksa çıktı yok', () => {
    const m = modelKur();
    const c = m.uygula(ofis('intake.teslim', { calisanId: 'is-kabul', hedefCalisanId: 'yok', projeId: 'site' }));
    expect(karakterler(c)[0]?.yuruyus).toEqual({ tur: 'teslim', calisanId: 'site' });
    expect(m.uygula(ofis('intake.teslim', { calisanId: 'is-kabul', hedefCalisanId: 'yok', projeId: 'yok' }))).toEqual([]);
    expect(m.uygula(ofis('intake.teslim', { calisanId: 'yok', projeId: 'site' }))).toEqual([]);
  });

  it('arşivdeki (çizilmeyen) hedefe balon eklenmez; koşan hedefin görüntüsü bozulmaz', () => {
    const m = modelKur();
    expect(karakterler(m.uygula(ofis('intake.teslim', { calisanId: 'is-kabul', projeId: 'kutu-p' })))).toHaveLength(1);
    m.uygula(ofis('adim.basladi', { gorevId: 'g', runId: 'r1', calisanId: 'site' }));
    m.uygula({ ...kosu, runId: 'r1', type: 'started' });
    expect(karakterler(m.uygula(ofis('intake.teslim', { calisanId: 'is-kabul', projeId: 'site' })))).toHaveLength(1);
  });

  it('yönetmen: hedefin balonu İş Kabul varana dek bekler; DB yazımını değil yalnız görüntüyü geciktirir', () => {
    const m = modelKur();
    const y = new SahneYonetmeni(m, { yurumeSuresi: () => 3000 });
    y.gonder(ofis('intake.teslim', { calisanId: 'is-kabul', projeId: 'site' }));
    expect(y.karakter('is-kabul')?.durum).toBe('dosya_teslim');
    expect(y.karakter('site')?.balon).toBeNull();
    const efekt = y.efektleriAl().find((e) => e.efekt.tur === 'yuru');
    expect(efekt?.efekt).toMatchObject({ karakterId: 'is-kabul', sureMs: 6000, donus: true });
    y.ilerletSahne(2900);
    expect(y.karakter('site')?.balon).toBeNull();
    y.gmVardi('site');
    expect(y.karakter('site')?.balon).toBe(SABIT_BALON.dosyaGeldi);
    y.ilerletSahne(3200);
    expect(y.karakter('is-kabul')?.konum).toBe('masa');
  });
});

describe('ziyaretci.geldi|gitti (M7): girişte kimliksiz dış CLI', () => {
  it('boş yuva çizilmez; gelen girişte ayakta terminalde görünür, giden kaybolur', () => {
    const m = modelKur();
    const y = new SahneYonetmeni(m);
    const [z1, z2] = ZIYARETCI_IDLERI;
    if (z1 === undefined || z2 === undefined) throw new Error('yuva yok');
    expect(y.karakter(z1)?.konum).toBe('gizli');
    y.gonder(ofis('ziyaretci.geldi', { saglayici: 'codex' }));
    y.gonder(ofis('ziyaretci.geldi', { saglayici: 'claude', projeId: 'site' }));
    expect(y.karakter(z1)).toMatchObject({ konum: 'giris', poz: 'ayakta-klavye', durum: 'komut', balon: 'Dış CLI · Codex' });
    expect(m.ziyaretci(z2)).toEqual({ saglayici: 'claude', projeId: 'site' });
    y.ilerletSahne(3000);
    y.gonder(ofis('ziyaretci.gitti', { saglayici: 'codex' }));
    expect(y.karakter(z1)?.konum).toBe('gizli');
    expect(m.ziyaretci(z1)).toBeUndefined();
    expect(y.karakter(z2)?.konum).toBe('giris');
  });

  it('bilinmeyen sağlayıcı yok sayılır; yük kimlik/argv taşısa da modelde tutulmaz', () => {
    const m = modelKur();
    expect(m.uygula(ofis('ziyaretci.geldi', { saglayici: 'cursor' }))).toEqual([]);
    m.uygula(ofis('ziyaretci.geldi', { saglayici: 'agy', pid: 4242, argv: ['agy', '--gizli'] }));
    expect(m.ziyaretci(ZIYARETCI_IDLERI[0] ?? '')).toEqual({ saglayici: 'agy', projeId: null });
  });

  it('yuvalar dolunca taşan sırada bekler; yuva boşalınca yerleşir, sıradaki giderse görünür yuva değişmez', () => {
    const z = new Ziyaretciler();
    for (const s of ['claude', 'codex', 'agy'] as const) z.geldi({ saglayici: s, projeId: null });
    expect(z.geldi({ saglayici: 'claude', projeId: 'p' })).toBeNull();
    expect(z.geldi({ saglayici: 'codex', projeId: 'q' })).toBeNull();
    expect(z.sayi).toBe(5);
    expect(z.gitti({ saglayici: 'codex', projeId: 'q' })).toBeNull();
    const s = z.gitti({ saglayici: 'agy', projeId: null });
    expect(s).toEqual({ yuva: ZIYARETCI_IDLERI[2], yeni: { saglayici: 'claude', projeId: 'p' } });
    expect(z.sayi).toBe(3);
  });
});

describe('artifact.created (M4 kabul 4): resim çıktısı önizlemesi', () => {
  it('bitmiş koşunun resim artefaktı üreten karaktere bağlanır; resim dışı tür yok sayılır', () => {
    const m = modelKur();
    m.uygula(ofis('adim.basladi', { gorevId: 'g', runId: 'r9', calisanId: 'gorsel' }));
    m.uygula({ ...kosu, runId: 'r9', type: 'done', rapor: 'tamam' });
    const c = m.uygula(ofis('artifact.created', { artifactId: 'a1', runId: 'r9', kind: 'image', mime: 'image/png', size: 10 }));
    expect(c).toContainEqual({ tur: 'efekt', efekt: { tur: 'artefakt', karakterId: 'gorsel', artifactId: 'a1', kind: 'image' } });
    expect(karakterler(c)[0]?.gosterim.balon).toBe(SABIT_BALON.resimHazir);
    expect(m.uygula(ofis('artifact.created', { artifactId: 'a2', runId: 'r9', kind: 'document' }))).toEqual([]);
    expect(m.uygula(ofis('artifact.created', { artifactId: 'a3', runId: 'bilinmez', kind: 'image' }))).toEqual([]);
  });
});

describe('demo akışı: İş Kabul → pod ve masa, resim önizlemesi (0 token)', () => {
  const BETIK = [
    { t: 0, olay: { type: 'intake.teslim', ts: 0, calisanId: 'is-kabul', hedefCalisanId: 'bulut-anaokulu', projeId: 'bulut-anaokulu' } },
    { t: 1, olay: { type: 'intake.teslim', ts: 1000, calisanId: 'is-kabul', hedefCalisanId: 'acmeSite', projeId: 'acmeSite' } },
    { t: 2, olay: { type: 'adim.basladi', ts: 2000, gorevId: 'g', adimId: 'a', runId: 'demo-r', calisanId: 'gorsel-uretici', ozet: 'Afiş' } },
    { t: 2, olay: { ...kosu, runId: 'demo-r', type: 'started', ts: 2000 } },
    { t: 4, olay: { ...kosu, runId: 'demo-r', type: 'done', ts: 4000, seq: 1, rapor: 'Afiş hazır' } },
    { t: 4.5, olay: { type: 'artifact.created', ts: 4500, artifactId: 'demo-resim', runId: 'demo-r', kind: 'image', mime: 'image/png', size: 2048 } },
    { t: 5, olay: { type: 'ziyaretci.geldi', ts: 5000, saglayici: 'claude' } },
  ].map((s) => JSON.stringify(s)).join('\n');

  it('teslim yürüyüşü pod ve masa hedefine navGraph süresiyle, artefakt efekti ve ziyaretçi', () => {
    const s = demoSahnesiKur(BETIK, { hizCarpani: 8 });
    const efektler: ZamanliEfekt[] = [];
    const durumlar = new Set<string>();
    for (let i = 0; i < 400; i++) {
      s.oynatici.ilerlet(100);
      efektler.push(...s.yonetmen.efektleriAl());
      durumlar.add(`${s.yonetmen.karakter('is-kabul')?.durum}`);
    }
    const yuru = efektler.flatMap((e) => (e.efekt.tur === 'yuru' && e.efekt.karakterId === 'is-kabul' ? [e.efekt] : []));
    // İkinci teslim birinci sürerken gelir: birleşir, ama en az bir yürüyüş podda başlar.
    expect(yuru.length).toBeGreaterThanOrEqual(1);
    expect(yuru[0]?.hedef).toEqual({ tur: 'teslim', calisanId: 'bulut-anaokulu' });
    expect(yuru.every((w) => w.sureMs > 0 && w.donus)).toBe(true);
    expect(durumlar.has('dosya_teslim')).toBe(true);
    expect(efektler.some((e) => e.efekt.tur === 'artefakt' && e.efekt.karakterId === 'gorsel-uretici')).toBe(true);
    expect(s.yonetmen.karakter(ZIYARETCI_IDLERI[0] ?? '')?.konum).toBe('giris');
    expect(s.yonetmen.karakter('is-kabul')?.konum).toBe('masa');
  });
});

describe('tanıtım betiği (fixtures/demo/tanitim.jsonl): M4 kabul 4 adımları', () => {
  it('İş Kabul poddaki sorumluya yürür ve Kreatif Stüdyo resim önizlemesi çıkar', () => {
    const s = demoSahnesiKur(readFileSync(new URL('../../../fixtures/demo/tanitim.jsonl', import.meta.url), 'utf8'), { hizCarpani: 8 });
    const efektler: ZamanliEfekt[] = [];
    for (let i = 0; i < 1200 && !s.oynatici.bitti; i++) {
      s.oynatici.ilerlet(100);
      efektler.push(...s.yonetmen.efektleriAl());
    }
    const teslim = efektler.find((e) => e.efekt.tur === 'yuru' && e.efekt.karakterId === 'is-kabul');
    expect(teslim?.efekt).toMatchObject({ hedef: { tur: 'teslim' }, donus: true });
    expect(efektler.some((e) => e.efekt.tur === 'artefakt' && e.efekt.karakterId === 'gorsel-uretici')).toBe(true);
  });
});
