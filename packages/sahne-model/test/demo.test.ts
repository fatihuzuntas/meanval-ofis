import { readFileSync } from 'node:fs';
import { kosuOlayTuruMu } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { DemoBetigiHatasi, demoBetigiCoz, demoSahnesiKur } from '../src/index.js';
import type { DemoSahnesi, ZamanliEfekt } from '../src/index.js';

const BETIK = readFileSync(new URL('../../../fixtures/demo/tanitim.jsonl', import.meta.url), 'utf8');

interface Iz {
  readonly saat: number;
  readonly id: string;
  readonly durum: string;
  readonly balon: string | null;
  readonly konum: string;
}

/** Betiği gerçek zamanlı 100 ms adımlarla sonuna kadar oynatır; her görünüm değişimini kaydeder. */
function oynat(s: DemoSahnesi, kuyrukMs = 8000): { iz: Iz[]; efektler: ZamanliEfekt[] } {
  const iz: Iz[] = [];
  const efektler: ZamanliEfekt[] = [];
  const son = new Map<string, string>();
  const kaydet = () => {
    for (const [id, g] of s.yonetmen.goruntu()) {
      const anahtar = `${g.durum}|${g.balon ?? ''}|${g.konum}`;
      if (son.get(id) !== anahtar) {
        son.set(id, anahtar);
        iz.push({ saat: s.yonetmen.saat, id, durum: g.durum, balon: g.balon, konum: g.konum });
      }
    }
    efektler.push(...s.yonetmen.efektleriAl());
  };
  kaydet();
  let adim = 0;
  while (!s.oynatici.bitti && adim++ < 10_000) {
    s.oynatici.ilerlet(100);
    kaydet();
  }
  for (let t = 0; t < kuyrukMs; t += 100 * s.yonetmen.hizCarpani) {
    s.oynatici.ilerlet(100);
    kaydet();
  }
  return { iz, efektler };
}

const gorundu = (iz: Iz[], id: string, durum: string, balon?: string) =>
  iz.some((x) => x.id === id && x.durum === durum && (balon === undefined || x.balon === balon));

describe('demo betiği (§12.10) — 0 token', () => {
  const satirlar = demoBetigiCoz(BETIK);

  it('yalnız demo sağlayıcısı, usage yok, artan zaman', () => {
    expect(satirlar.length).toBeGreaterThan(10);
    for (const s of satirlar) {
      expect(s.olay.type).not.toBe('usage');
      if (kosuOlayTuruMu(s.olay.type) && 'provider' in s.olay) expect(s.olay.provider).toBe('demo');
    }
  });

  it('yönetmende baştan sona oynar (x8)', () => {
    const s = demoSahnesiKur(BETIK, { hizCarpani: 8 });
    const { iz, efektler } = oynat(s);
    expect(s.oynatici.bitti).toBe(true);
    expect(s.yonetmen.saat).toBeGreaterThanOrEqual(s.oynatici.sureMs);

    // 2. GM kalkar ve Büyüme odasına yürür.
    expect(gorundu(iz, 'genel-mudur', 'dagitim', 'Yeni iş geldi!')).toBe(true);
    expect(efektler.some((e) => e.efekt.tur === 'yuru' && e.efekt.karakterId === 'genel-mudur')).toBe(true);
    // 3. SEO/GEO Denetçisi: internette arıyor → Rapor hazır.
    expect(gorundu(iz, 'seo-geo', 'ariyor', 'internette arıyor')).toBe(true);
    expect(gorundu(iz, 'seo-geo', 'bitti', 'Rapor hazır')).toBe(true);
    // 4. Devir ve ışık izi; sorumlu okur, yazar, derler.
    expect(gorundu(iz, 'seo-geo', 'devir')).toBe(true);
    expect(efektler.some((e) => e.efekt.tur === 'isik-izi' && e.efekt.hedef === 'acmeSite')).toBe(true);
    expect(gorundu(iz, 'acmeSite', 'okuyor', 'CLAUDE.md okuyor')).toBe(true);
    expect(gorundu(iz, 'acmeSite', 'yaziyor', 'dosya yazıyor')).toBe(true);
    expect(gorundu(iz, 'acmeSite', 'komut', 'pnpm build çalıştırıyor')).toBe(true);
    // 5. Onay bekliyor → Rapor hazır.
    expect(gorundu(iz, 'acmeSite', 'onay_bekliyor', 'Onay bekliyor: git push')).toBe(true);
    expect(gorundu(iz, 'acmeSite', 'bitti', 'Rapor hazır')).toBe(true);
    // 6. Salondan ana ofise yürüyüş; geçici pod kurulur.
    expect(gorundu(iz, 'kampanya-sistemi', 'tasiniyor', 'Ana ofise dönüyorum!')).toBe(true);
    expect(s.yonetmen.karakter('kampanya-sistemi')).toMatchObject({ durum: 'bosta', konum: 'masa' });
    expect(efektler.some((e) => e.efekt.tur === 'pod-kur' && e.efekt.projeId === 'kuzey-insaat')).toBe(true);
    // 7. Arşivdeki proje çalışır: port hapı.
    expect(efektler.some((e) => e.efekt.tur === 'uygulama' && e.efekt.projeId === 'birlift' && e.efekt.port === 4310)).toBe(true);
    expect(s.model.proje('birlift')).toMatchObject({ yasam: 'arsiv', uygulamaPort: 4310 });

    // Sıra: GM dağıtımı SEO işinden, SEO bitişi devirden, devir yazımdan önce.
    const ilk = (id: string, durum: string) => iz.find((x) => x.id === id && x.durum === durum)?.saat ?? Infinity;
    expect(ilk('genel-mudur', 'dagitim')).toBeLessThan(ilk('seo-geo', 'ariyor'));
    expect(ilk('seo-geo', 'bitti')).toBeLessThan(ilk('seo-geo', 'devir'));
    expect(ilk('seo-geo', 'devir')).toBeLessThan(ilk('acmeSite', 'yaziyor'));
    // Herkes sonunda dinlenmede.
    for (const [, g] of s.yonetmen.goruntu()) expect(['bosta', 'salonda']).toContain(g.durum);
  });

  it('x1 ve x8 aynı sahne sırasını üretir', () => {
    const sira = (carpan: number) => oynat(demoSahnesiKur(BETIK, { hizCarpani: carpan })).iz
      .filter((x) => x.balon !== null).map((x) => `${x.id}:${x.durum}`);
    expect(sira(1)).toEqual(sira(8));
  });

  it('kayıt modunda balonlar görev, dosya ve komut adı taşımaz', () => {
    const { iz } = oynat(demoSahnesiKur(BETIK, { hizCarpani: 8, kayitModu: true }));
    const balonlar = iz.flatMap((x) => (x.balon === null ? [] : [x.balon]));
    expect(balonlar).toContain('komut çalıştırıyor');
    for (const b of balonlar) expect(b).not.toMatch(/Aşama|Katalog|pnpm|sss\.md|SEO denetimi/);
  });

  it('geçersiz betikler reddedilir', () => {
    const satir = (olay: object, t = 0) => JSON.stringify({ t, olay });
    const kosu = { ts: 0, accountId: 'a', runId: 'r', seq: 0 };
    expect(() => demoBetigiCoz(satir({ ...kosu, type: 'started', provider: 'claude' }))).toThrow(DemoBetigiHatasi);
    expect(() => demoBetigiCoz(satir({ ...kosu, type: 'usage', provider: 'demo', in: 0, out: 0 }))).toThrow(/token/);
    expect(() => demoBetigiCoz(`${satir({ type: 'gorev.olustu', ts: 0 }, 2)}\n${satir({ type: 'gorev.olustu', ts: 0 }, 1)}`)).toThrow(/artan/);
    expect(() => demoBetigiCoz('{bozuk')).toThrow(/JSON/);
    expect(() => demoBetigiCoz(satir({ type: 'bilinmeyen', ts: 0 }))).toThrow(/sözleşme/);
  });
});
