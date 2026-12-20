// Boşta ortam jestleri ve saate bağlı akşam (#3): jest yalnız oturarak ve seyrek; anlam taşıyan hiçbir şeyi
// (ekran, nokta, balon, çalışan sayısı, kare isteği) değiştirmez; bayrak kapalıyken poz bugünküyle aynı.
import { InstancedMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { useSahneDeposu } from '../../src/renderer/sahne/depo.js';
import { saattenAksam } from '../../src/renderer/sahne/mantik/isik.js';
import {
  JEST_ARALIK_EN_AZ, JEST_ARALIK_EN_COK, JEST_SURE_EN_AZ, JEST_SURE_EN_COK, ortamJesti, ortamPozu,
} from '../../src/renderer/sahne/mantik/ortam.js';

const IDLER = ['seo-geo', 'genel-mudur', 'asistan', 'a-1', 'yerel-017'];
const ADIM = 0.05;

/** [başlangıç, bitiş] jest pencereleri (sn), 0..ust taramasıyla. */
function pencereler(id: string, ust: number): Array<[number, number]> {
  const p: Array<[number, number]> = [];
  let bas: number | null = null;
  for (let i = 0; i * ADIM <= ust; i++) {
    const t = i * ADIM;
    const var_ = ortamJesti(id, t) !== null;
    if (var_ && bas === null) bas = t;
    if (!var_ && bas !== null) {
      p.push([bas, t]);
      bas = null;
    }
  }
  return p;
}

function matrisler(d: SahneDenetcisi): number[] {
  const m: number[] = [];
  d.nesneler.karakterler.grup.traverse((o) => {
    if (o instanceof InstancedMesh) m.push(...o.instanceMatrix.array);
  });
  return m;
}

describe('ortam jesti (saf)', () => {
  it('karakter başına 40–90 sn\'de bir 3–4 sn pencere; deterministik', () => {
    for (const id of IDLER) {
      const p = pencereler(id, 400);
      expect(p.length).toBeGreaterThanOrEqual(4);
      for (const [b, s] of p.slice(1, -1)) {
        expect(s - b).toBeGreaterThanOrEqual(JEST_SURE_EN_AZ - ADIM);
        expect(s - b).toBeLessThanOrEqual(JEST_SURE_EN_COK + ADIM);
      }
      // İlk pencere taramanın başında kesilebilir: aralık ikinciden sayılır.
      for (let i = 2; i < p.length; i++) {
        const ara = (p[i]?.[0] ?? 0) - (p[i - 1]?.[0] ?? 0);
        expect(ara).toBeGreaterThanOrEqual(JEST_ARALIK_EN_AZ - ADIM);
        expect(ara).toBeLessThanOrEqual(JEST_ARALIK_EN_COK + ADIM);
      }
      expect(ortamJesti(id, 123.4)).toEqual(ortamJesti(id, 123.4));
    }
  });

  it('karakterler senkron değil ve üç jest de görülür', () => {
    const ilkler = new Set(IDLER.map((id) => pencereler(id, 100)[0]?.[0]));
    expect(ilkler.size).toBeGreaterThan(1);
    const turler = new Set<string>();
    for (const id of IDLER) for (let t = 0; t < 2000; t += 0.5) turler.add(ortamJesti(id, t)?.jest ?? '');
    expect([...turler].filter(Boolean).sort()).toEqual(['bakis', 'omuz', 'yudum']);
  });

  it('yalnız oturarak: kalça, bacak, oturma ve kutu geçersiz kılınmaz; açılar sonlu', () => {
    for (const id of IDLER) {
      for (let t = 0; t < 300; t += 0.25) {
        const ek = ortamPozu(id, t);
        if (ek === null) continue;
        for (const k of ['oturuyor', 'kalcaY', 'bacakSol', 'bacakSag', 'kutu', 'nefes'] as const) expect(ek[k]).toBeUndefined();
        for (const v of Object.values(ek)) expect(Number.isFinite(v)).toBe(true);
      }
    }
  });
});

describe('ortam jesti (denetçi)', () => {
  it('tümü boşta ofiste: adim() false (nefes tiki), ekran los, nokta gri, balon yok, çalışan aynı', () => {
    const d = new SahneDenetcisi({ kayitModu: false });
    d.ortamJestleri = true;
    const once = d.ozet().calisan;
    let aktifSay = 0;
    for (let i = 0; i < 300; i++) if (d.adim(200)) aktifSay++;
    expect(aktifSay).toBe(0);
    expect(d.ozet().calisan).toBe(once);
    const bostaMasada = d.karakterDurumlari().filter((k) => k.gosterim.durum === 'bosta' && k.gosterim.konum === 'masa');
    expect(bostaMasada.length).toBeGreaterThan(0);
    for (const k of bostaMasada) {
      expect(k.gosterim.ekran).toBe('los');
      expect(k.gosterim.nokta).toBe('gri');
      expect(k.gosterim.balon).toBeNull();
      expect(k.yolda).toBe(false);
    }
  });

  it('jest penceresi dışında matrisler bayraksız denetçiyle bayt-bayt aynı; pencerede farklı', () => {
    const kapali = new SahneDenetcisi({ kayitModu: false });
    const acik = new SahneDenetcisi({ kayitModu: false });
    acik.ortamJestleri = true;
    const idler = acik.karakterDurumlari()
      .filter((k) => k.gosterim.durum === 'bosta' && k.gosterim.konum === 'masa' && k.gosterim.balon === null).map((k) => k.id);
    let saniye = 0;
    let fark = 0;
    let ayni = 0;
    for (let i = 0; i < 300; i++) {
      kapali.adim(200);
      acik.adim(200);
      saniye += 0.2;
      const jestVar = idler.some((id) => ortamJesti(id, saniye) !== null);
      const esit = matrisler(acik).join() === matrisler(kapali).join();
      if (!jestVar) {
        expect(esit).toBe(true);
        ayni++;
      } else if (!esit) fark++;
    }
    expect(fark).toBeGreaterThan(0);
    expect(ayni).toBeGreaterThan(0);
  });
});

describe('saate bağlı akşam', () => {
  it('18:30–07:00 akşam', () => {
    const s = (h: number, m: number) => saattenAksam(new Date(2026, 10, 23, h, m));
    expect(s(18, 29)).toBe(false);
    expect(s(18, 30)).toBe(true);
    expect(s(23, 59)).toBe(true);
    expect(s(0, 0)).toBe(true);
    expect(s(6, 59)).toBe(true);
    expect(s(7, 0)).toBe(false);
    expect(s(12, 0)).toBe(false);
  });

  it('otomatik akşam elle değiştirilince artık uygulanmaz', () => {
    useSahneDeposu.setState({ aksam: false, aksamElle: false });
    useSahneDeposu.getState().aksamOtomatik(new Date(2026, 10, 23, 21, 0));
    expect(useSahneDeposu.getState().aksam).toBe(true);
    useSahneDeposu.getState().aksamOtomatik(new Date(2026, 10, 23, 9, 0));
    expect(useSahneDeposu.getState().aksam).toBe(false);
    useSahneDeposu.getState().aksamDegistir();
    expect(useSahneDeposu.getState().aksamElle).toBe(true);
    useSahneDeposu.getState().aksamOtomatik(new Date(2026, 10, 23, 9, 0));
    expect(useSahneDeposu.getState().aksam).toBe(true);
    useSahneDeposu.setState({ aksam: false, aksamElle: false });
  });
});
