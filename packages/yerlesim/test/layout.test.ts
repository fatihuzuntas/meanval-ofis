import { describe, expect, it } from 'vitest';
import {
  GENISLETME_UST, GM_ID, PATRON_ODA_GENISLIK, PATRON_ODA_ID, PRESTIJ_ODA_GENISLIK, TOPLANTI_ODA_ID, envanterdenUzakProjeler, layout,
  odaGenisligi, onerilenOfis, sentetikOdaId,
} from '../src/index.js';
import type { LayoutGirdisi, ProjeGirdisi, Yerlesim } from '../src/index.js';
import { sahteEnvanter } from './yardimci/envanter.js';

function tamGirdi(ek: ProjeGirdisi[] = []): LayoutGirdisi {
  const g = onerilenOfis();
  return { ...g, projeler: [...g.projeler, ...ek, ...envanterdenUzakProjeler(sahteEnvanter())] };
}

function kur(g: LayoutGirdisi, kayitModu = false): Yerlesim {
  return layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu });
}

/** Snapshot'ı okunur tutmak için kısa izdüşüm; 400 satır sınırı için dört dosyaya bölünür. */
function izdusum(y: Yerlesim) {
  const { dekorlar, ...yanBina } = y.yanBina;
  return {
    ana: {
      binalar: y.binalar,
      kanatlar: y.kanatlar.map((k) => ({ id: k.id, satir: k.satir, taraf: k.taraf, koridorZ: k.koridorZ, sinir: k.sinir, odalar: k.odaIdleri.join(','), oturan: k.oturanSayisi, nesne: k.nesneler.length, prestijli: k.prestijli, amblem: k.amblem })),
      odalar: y.odalar.map((o) => `${o.id} ${o.taraf} [${o.sinir.x0},${o.sinir.z0} → ${o.sinir.x1},${o.sinir.z1}] ${o.oturanlar.join(',')}${o.patron ? ' patron' : ''}${o.prestijli ? ' prestijli' : ''}${o.ortakProje ? ' ortak' : ''}`),
      kapilar: y.kapilar.map((k) => `${k.id} (${k.x},${k.z}) ${k.eksen}`),
      tabelalar: y.tabelalar,
      navGraph: { dugum: y.navGraph.dugumler.length, kenar: y.navGraph.kenarlar.length },
      sinirlar: y.sinirlar,
      uyarilar: y.uyarilar,
    },
    ortakAlan: { ...yanBina, podlar: yanBina.podlar.map((p) => `${p.id} ${p.renk ?? '-'}`) },
    dekorlar,
    yerler: y.yerler.map((r) => `${r.id} ${r.tur} (${r.x},${r.z}) ${r.sahip ?? '-'}${r.uzak ? ' uzak' : ''}`),
  };
}

describe('layout — yerel tohum (30 proje) + 120 envanter + beş kurum', () => {
  const y = kur(tamGirdi());

  it('snapshot (ana bina, ortak alan, dekor, yerler: ayrı dosyalar)', async () => {
    const p = izdusum(y);
    await expect(p.ana).toMatchFileSnapshot('./__snapshots__/layout-ana.snap');
    await expect(p.ortakAlan).toMatchFileSnapshot('./__snapshots__/layout-ortak-alan.snap');
    await expect(p.dekorlar).toMatchFileSnapshot('./__snapshots__/layout-dekor.snap');
    await expect(p.yerler).toMatchFileSnapshot('./__snapshots__/layout-yerler.snap');
  });

  it('deterministik', () => {
    expect(kur(tamGirdi())).toEqual(y);
  });

  it('karakter yerleri: 19 rol + 11 aktif masada, 5 pod (+3 hazır), 10 kanepe; arşivde karakter yok', () => {
    const say = (tur: string, sahipli = true) => y.yerler.filter((r) => r.tur === tur && (!sahipli || r.sahip !== null)).length;
    expect(say('koltuk')).toBe(30);
    expect(say('pod-koltuk', false)).toBe(8);
    expect(say('pod-koltuk')).toBe(5);
    expect(say('kanepe')).toBe(10);
    expect(say('kanepe', false)).toBe(12); // ceil(10/3) × 3
    expect(y.yerler.filter((r) => r.tur === 'raf-kutu' && r.sahip !== null)).toHaveLength(0);
    const karakterler = y.yerler.filter((r) => r.sahip !== null).map((r) => r.sahip);
    expect(new Set(karakterler).size).toBe(45); // 49 kimlik − 4 arşiv sorumlusu
    expect(karakterler).toContain(GM_ID);
  });

  it('uzak kayıtlar: aktif/beklemede kartlıkta, arşiv rafta; haric ve yerel eşleşenler sahne dışı', () => {
    const kartlar = y.yerler.filter((r) => r.tur === 'kart');
    expect(kartlar).toHaveLength(18);
    expect(kartlar.every((r) => r.uzak && r.sahip === null)).toBe(true);
    expect(y.yerler.filter((r) => r.tur === 'raf-kutu')).toHaveLength(69);
    const haric = sahteEnvanter().filter((s) => s.effectiveState === 'haric').map((s) => s.id);
    const yereller = sahteEnvanter().filter((s) => s.projeId !== null).map((s) => s.id);
    for (const id of [...haric, ...yereller]) expect(y.yerler.some((r) => r.projeId === id)).toBe(false);
    const salon = y.yanBina.bolgeler.find((b) => b.id === 'salon');
    expect(salon?.sayac).toEqual({ yerel: 10, uzak: 18 });
    expect(y.yanBina.bolgeler.find((b) => b.id === 'arsiv')?.sayac).toEqual({ yerel: 4, uzak: 65 });
    // 69 kutu → 4 dolu ünite; raf sırası tam satıra (k=2 → 3 ünite/satır) boş ünitelerle tamamlanır.
    expect(y.yanBina.rafUniteleri.map((r) => r.dolu)).toEqual([20, 20, 20, 9, 0, 0]);
  });

  it('kanatlar: patron süiti (Kişisel), çekirdek, galeri (dört temsil), kurumların diğer dizileri', () => {
    expect(y.kanatlar.map((k) => `${k.id}@${k.satir}${k.taraf === null ? '' : k.taraf[0]}`)).toEqual([
      'kisisel@0', 'cekirdek@0k', 'cekirdek:2@0g', 'meanval@1k', 'ark@1k', 'selvi@1g', 'atlas@1g',
      'cekirdek:3@2k', 'meanval:2@2k', 'meanval:3@2g', 'ark:2@2g',
    ]);
    expect(y.odalar.find((o) => o.id === 'yonetim')).toMatchObject({ gm: true, kanatId: 'cekirdek', taraf: 'kuzey' });
    expect(y.odalar.find((o) => o.id === 'yonetim-finans')?.kanatId).toBe('meanval:2');
    expect(y.odalar.find((o) => o.id === sentetikOdaId('selvi'))).toMatchObject({ sentetik: true, oturanlar: ['Selvi'] });
    expect(y.odalar.find((o) => o.id === 'ark-ofis')?.oturanlar).toEqual(['ark-sso', 'ark-web']);
    // Kanat sınırı: cephe şeridi + koridorun o yarısı; süit iki cephe.
    for (const k of y.kanatlar) {
      expect(k.sinir.z1 - k.sinir.z0, k.id).toBeCloseTo(k.taraf === null ? 13.2 : 6.6, 6);
      for (const id of k.odaIdleri) {
        const o = y.odalar.find((d) => d.id === id);
        expect(o && o.sinir.x0 >= k.sinir.x0 - 1e-6 && o.sinir.x1 <= k.sinir.x1 + 1e-6 && (k.taraf === null || o.taraf === k.taraf), id).toBe(true);
      }
    }
  });

  it('oturansız oda yalnız patron, toplantı ve temsil; genişlik doğal..1,6× (GM sabit); derinlik 5 m', () => {
    for (const o of y.odalar) {
      if (!o.patron && !o.prestijli && o.id !== TOPLANTI_ODA_ID) expect(o.oturanlar.length, o.id).toBeGreaterThan(0);
      const w = o.sinir.x1 - o.sinir.x0;
      const dogal = Math.max(odaGenisligi(o.oturanlar.length), o.patron ? PATRON_ODA_GENISLIK : o.prestijli ? PRESTIJ_ODA_GENISLIK : 0);
      expect(w, o.id).toBeGreaterThanOrEqual(dogal - 1e-6);
      if (o.kurumId !== 'kisisel') expect(w, o.id).toBeLessThanOrEqual(GENISLETME_UST * dogal + 0.02);
      if (o.gm) expect(w).toBeCloseTo(dogal);
      expect(o.sinir.z1 - o.sinir.z0).toBeCloseTo(5);
    }
    expect(odaGenisligi(1)).toBe(4.8);
    expect(odaGenisligi(7)).toBeCloseTo(8.4);
  });

  it('tek bina: ortak alanlar (Geçici Ofis, Salon, Arşiv, kahve) dış duvarın içinde; kareye yakın', () => {
    const { ana, yan } = y.sinirlar;
    expect(y.binalar).toEqual([{ id: 'ana', sinir: ana }]);
    expect(yan).toMatchObject({ x1: ana.x1, z0: ana.z0, z1: ana.z1 });
    expect(yan.x0).toBeGreaterThan(ana.x0);
    const icinde = (x: number, z: number) => x >= ana.x0 && x <= ana.x1 && z >= ana.z0 && z <= ana.z1;
    for (const b of y.yanBina.bolgeler) {
      expect(icinde(b.sinir.x0, b.sinir.z0) && icinde(b.sinir.x1, b.sinir.z1), b.id).toBe(true);
      expect(b.sinir.x0).toBeGreaterThanOrEqual(yan.x0);
    }
    expect(icinde(y.yanBina.kahveKosesi.x, y.yanBina.kahveKosesi.z)).toBe(true);
    for (const o of y.odalar) expect(icinde(o.sinir.x0, o.sinir.z0) && icinde(o.sinir.x1, o.sinir.z1), o.id).toBe(true);
    const oran = (ana.x1 - ana.x0) / (ana.z1 - ana.z0);
    expect(oran).toBeGreaterThanOrEqual(0.85);
    expect(oran).toBeLessThanOrEqual(1.18);
  });

  it('satırlar: patron odası kuzeybatı köşesinde, GM hemen doğusunda; galeri satır 1; koridorlar 13,2 m arayla', () => {
    expect(y.odalar.find((o) => o.patron)?.sinir).toEqual({ x0: 2.4, z0: -6.6, x1: 13, z1: -1.6 });
    expect(y.odalar.find((o) => o.id === 'yonetim')?.sinir).toEqual({ x0: 13, z0: -6.6, x1: 17.8, z1: -1.6 });
    expect(y.kanatlar.map((k) => k.satir)).toEqual([0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]);
    for (const k of y.kanatlar) expect(k.koridorZ).toBeCloseTo(k.satir * 13.2);
    expect(y.tabelalar.filter((t) => t.tur === 'ofis')).toEqual([{ id: 'tabela:ofis', tur: 'ofis', kanatId: 'cekirdek', x: 13, z: 0 }]);
    expect(new Set(y.tabelalar.map((t) => t.id)).size).toBe(y.tabelalar.length);
  });
});

describe('layout — kanat kuralları', () => {
  const kisiselAktif: ProjeGirdisi = { id: 'ev-notlari', kurum: 'kisisel', durum: 'aktif' };
  const kisiselSalon: ProjeGirdisi = { id: 'ev-butcesi', kurum: 'kisisel', durum: 'beklemede' };

  it('Kişisel kanat oturan varsa çizilir ve yalnız nötr nesneler taşır', () => {
    const y = kur(tamGirdi([kisiselAktif, kisiselSalon]));
    const k = y.kanatlar.find((d) => d.id === 'kisisel');
    expect(k?.nesneler.map((n) => n.tur)).toEqual(['takvim', 'pano', 'posta-kutusu', 'zil']);
    expect(y.tabelalar.some((t) => t.kanatId === 'kisisel')).toBe(true);
  });

  it('kayıt modunda Kişisel kanadın düğüm, oda, yer ve tabela sayısı 0; ortak alandaki Kişisel proje kalır', () => {
    const y = kur(tamGirdi([kisiselAktif, kisiselSalon]), true);
    expect(y.kanatlar.filter((k) => k.id === 'kisisel')).toHaveLength(0);
    expect(y.odalar.filter((o) => o.kanatId === 'kisisel' || o.kurumId === 'kisisel')).toHaveLength(0);
    expect(y.yerler.filter((r) => r.kanatId === 'kisisel' || r.sahip === 'ev-notlari')).toHaveLength(0);
    expect(y.navGraph.dugumler.filter((d) => d.kanatId === 'kisisel' || d.id.includes('kisisel'))).toHaveLength(0);
    expect(y.tabelalar.filter((t) => t.kanatId === 'kisisel')).toHaveLength(0);
    expect(y.yerler.find((r) => r.sahip === 'ev-butcesi')?.bolge).toBe('salon');
  });

  it('yalnız salon/arşiv projesi olan kurumun kanadı çizilmez (prestijsiz düzen); arşivli kurum sahneden düşer', () => {
    const g = onerilenOfis();
    const projeler = g.projeler.map((p) => (p.kurum === 'selvi' ? { ...p, durum: 'beklemede' as const } : p));
    const kurumlar = g.kurumlar.map((k) => ({ ...k, prestijli: false, arsiv: k.id === 'atlas' ? true : k.arsiv }));
    const y = layout(kurumlar, g.odalar, g.calisanlar, projeler);
    const sahipler = (z: Yerlesim) => [...new Set(z.kanatlar.map((k) => k.id.split(':')[0]))];
    expect(sahipler(y)).toEqual(['kisisel', 'cekirdek', 'meanval', 'ark']);
    // Prestijli kurumun kanadı (temsil odası) aktif projesi olmasa da kalır.
    const prestijli = layout(kurumlar.map((k) => ({ ...k, prestijli: k.id !== 'kisisel' })), g.odalar, g.calisanlar, projeler);
    expect(sahipler(prestijli).sort()).toEqual(['ark', 'cekirdek', 'kisisel', 'meanval', 'selvi']);
    expect(prestijli.odalar.find((o) => o.id === sentetikOdaId('selvi'))).toMatchObject({ prestijli: true, oturanlar: [] });
    expect(y.yerler.some((r) => r.projeId === 'atlas')).toBe(false);
    expect(y.yerler.find((r) => r.sahip === 'Selvi')?.bolge).toBe('salon');
    expect(y.uyarilar).toContain('Proje "atlas" arşivli ya da tanımsız kurumda; sahneye alınmadı');
  });

  it('başka kanattaki odayı isteyen proje kendi kanadına alınır; boş geçici ofis zemin işaretiyle kalır', () => {
    const g = onerilenOfis();
    const projeler = g.projeler
      .filter((p) => p.durum !== 'gecici')
      .map((p) => (p.id === 'Selvi' ? { ...p, oda: 'beyin' } : p));
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, projeler);
    expect(y.yerler.find((r) => r.sahip === 'Selvi')?.kanatId).toBe('selvi');
    expect(y.uyarilar.some((u) => u.includes('"Selvi"'))).toBe(true);
    const gecici = y.yanBina.bolgeler.find((b) => b.id === 'gecici');
    expect(gecici).toMatchObject({ bos: true, sayac: { yerel: 0, uzak: 0 } });
    expect(y.yanBina.podlar).toHaveLength(0);
  });

  it('boş girdi: çökmez; yalnız patron süiti (patron + Toplantı Odası) + ortak alan bloğu (3 hazır Yeni İş podu)', () => {
    const y = layout([{ id: 'meanval', ad: 'M' }, { id: 'kisisel', ad: 'K' }], [], [], []);
    expect(y.kanatlar.map((k) => k.id)).toEqual(['patron-suiti']);
    expect(y.odalar.map((o) => o.id)).toEqual([PATRON_ODA_ID, TOPLANTI_ODA_ID]);
    expect(y.yerler.filter((r) => r.tur !== 'okuma').map((r) => r.tur)).toEqual([
      'pod-koltuk', 'pod-misafir', 'pod-koltuk', 'pod-misafir', 'pod-koltuk', 'pod-misafir',
    ]);
    expect(y.yanBina.hazirPodlar).toHaveLength(3);
    expect(y.sinirlar.yan.x0).toBeGreaterThanOrEqual(PATRON_ODA_GENISLIK);
    expect(y.sinirlar.ana).toMatchObject({ x0: 0, x1: y.sinirlar.yan.x1 });
  });
});
