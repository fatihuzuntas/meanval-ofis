// Astra incelemesi (23 Kas 2026) renderer bulguları: kayıt modunda tur ve kişisel asistan sızıntısı, amblem üreticisi
// iptali ve önbellek sınırı, 100 aktif projeli büyüme senaryosunda üçgen bütçesi.
import type { CameraControlsImpl } from '@react-three/drei/core/CameraControls.js';
import { Texture } from 'three';
import type { Olay } from '@ofis/contracts';
import type { Yerlesim } from '@ofis/yerlesim';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AmblemYoneticisi } from '../../src/renderer/sahne/amblemYonetici.js';
import type { AmblemDokusuUretici } from '../../src/renderer/sahne/amblemYonetici.js';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { useSahneDeposu } from '../../src/renderer/sahne/depo.js';
import { KameraKipleri } from '../../src/renderer/sahne/kameraKipleri.js';
import { sahneOlc } from '../../src/renderer/sahne/kur/olc.js';
import { AMBLEM_UST } from '../../src/renderer/sahne/mantik/amblem.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import { BUTCE } from '../../src/renderer/sahne/mantik/sabitler.js';
import { onekliSenaryo } from './yardimci.js';

const bekle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const KISISEL = ['kisisel-asistan', 'hayat-planlama', 'is-bulma', 'cv-duzenleme'];

function kosuOlayi(type: string, runId: string, ek: Record<string, unknown> = {}): Olay {
  return { type, ts: 1, provider: 'demo', accountId: 'demo', runId, seq: 0, ...ek } as Olay;
}

function plan(d: SahneDenetcisi) {
  const a = d.yerlesim.sinirlar.ana;
  return etiketPlani({
    yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(),
    odakKurum: null, kameraHedef: { x: (a.x0 + a.x1) / 2, z: (a.z0 + a.z1) / 2 }, kameraMesafe: 60, kisaEtiket: false,
  });
}

beforeEach(() => {
  useSahneDeposu.setState({ tur: null, sinema: false });
});

describe('bulgu 3 · kayıt modu değişince tanıtım turu', () => {
  it('tur sürerken kayıt modu açılırsa oyuncu ve görünür kart temizlenir; eski duraklara gidilmez', () => {
    const d = new SahneDenetcisi({ kayitModu: false });
    const c = { setTarget: vi.fn(() => Promise.resolve()), rotate: vi.fn(() => Promise.resolve()) };
    const k = { odakla: vi.fn(), geriDon: vi.fn(), sinemaGir: vi.fn() };
    const kip = new KameraKipleri();
    useSahneDeposu.getState().turBaslat();
    kip.kare(100, d, c as unknown as CameraControlsImpl, k);
    expect(useSahneDeposu.getState().tur).not.toBeNull();
    d.kayitModuAyarla(true);
    const odaklama = k.odakla.mock.calls.length;
    for (let t = 0; t < 120_000; t += 100) kip.kare(100, d, c as unknown as CameraControlsImpl, k);
    expect(kip.turSuruyor).toBe(false);
    expect(useSahneDeposu.getState().tur).toBeNull();
    expect(k.odakla).toHaveBeenCalledTimes(odaklama);
    expect(k.geriDon).toHaveBeenCalledTimes(1);
    d.birak();
  });
});

describe('bulgu 4 · tohum yolunda kişisel asistan', () => {
  it('kayıt modunda iş başlangıcı ve limit olayından sonra kişisel çalışan görünmez, etiket almaz', () => {
      const d = new SahneDenetcisi({ kayitModu: true });
      for (const id of KISISEL) {
        d.olayGonder({ type: 'adim.basladi', ts: 1, gorevId: `g-${id}`, runId: `r-${id}`, calisanId: id } as Olay);
        d.olayGonder(kosuOlayi('started', `r-${id}`));
        d.olayGonder(kosuOlayi('rate_limit', `r-${id}`, { status: 'rejected', resetsAt: 1_900_000_000 }));
      }
      for (let t = 0; t < 40_000; t += 50) d.adim(50);
      for (const id of KISISEL) {
        expect(d.basNoktasi(id), id).toBeUndefined();
        expect(d.karakterDurumlari().some((r) => r.id === id), id).toBe(false);
      }
      for (const e of plan(d)) expect(`${e.ana} ${e.ikinci ?? ''}`).not.toMatch(/Kisisel asistan|Hayat planlama|Is bulma|Cv duzenleme|Kişisel Asistan|Hayat Planlama|İş Bulma|CV Düzenleme/i);
      d.birak();
  });
});

describe('bulgu 9 · amblem üreticisine iptal sinyali', () => {
  it('istek sürerken kayıt moduna geçilirse sinyal iptal edilir; sinyale uyan üretici doku üretmez', async () => {
    const sinyaller: AbortSignal[] = [];
    const uretilen: Texture[] = [];
    const uret: AmblemDokusuUretici = async (anahtarlar, _kayit, sinyal) => {
      if (sinyal) sinyaller.push(sinyal);
      await bekle();
      const m = new Map<string, Texture>();
      for (const a of anahtarlar) {
        if (sinyal?.aborted) break;
        const t = new Texture();
        uretilen.push(t);
        m.set(a, t);
      }
      return m;
    };
    const d = new SahneDenetcisi({ kayitModu: false, amblemDokulari: uret });
    d.kayitModuAyarla(true);
    await bekle();
    await bekle();
    expect(sinyaller).toHaveLength(1);
    expect(sinyaller[0]?.aborted).toBe(true);
    expect(uretilen).toHaveLength(0);
    d.birak();
  });
});

/** Yalnız amblem plakalarının okuduğu alanlarla en küçük yerleşim: tek prestijli oda, verilen amblem. */
function tekPlaka(anahtar: string): Yerlesim {
  return {
    odalar: [{ id: `o-${anahtar}`, prestijli: true, kanatId: `w-${anahtar}`, taraf: 'kuzey', sinir: { x0: 0, z0: 0, x1: 4, z1: 4 } }],
    kanatlar: [{ id: `w-${anahtar}`, amblem: anahtar }],
  } as unknown as Yerlesim;
}

describe('bulgu 14 · amblem önbelleği', () => {
  it('kullanılmayan dokular bırakılır: 12 farklı anahtardan sonra önbellekte yalnız güncel plakanınki kalır', async () => {
    const birakilan = new Set<Texture>();
    const uret: AmblemDokusuUretici = async (anahtarlar) => {
      await bekle();
      return new Map(anahtarlar.map((a) => {
        const t = new Texture();
        t.addEventListener('dispose', () => birakilan.add(t));
        return [a, t] as const;
      }));
    };
    const y = new AmblemYoneticisi({ amblemDokulari: uret });
    for (let i = 0; i < 12; i++) {
      y.guncelle(tekPlaka(`a${i}`), false);
      await bekle();
      await bekle();
    }
    expect(y.dokuSayisi).toBe(1);
    expect(y.dokuSayisi).toBeLessThanOrEqual(AMBLEM_UST);
    expect(birakilan.size).toBe(11);
    y.birak();
  });

  it('geç gelen sonuç artık gerekmiyorsa önbelleğe girmez, bırakılır', async () => {
    const bekleyen: Array<() => void> = [];
    const birakilan = new Set<Texture>();
    const uret: AmblemDokusuUretici = (anahtarlar) => new Promise((coz) => {
      bekleyen.push(() => coz(new Map(anahtarlar.map((a) => {
        const t = new Texture();
        t.addEventListener('dispose', () => birakilan.add(t));
        return [a, t] as const;
      }))));
    });
    const y = new AmblemYoneticisi({ amblemDokulari: uret });
    y.guncelle(tekPlaka('eski'), false);
    y.guncelle(tekPlaka('yeni'), false);
    expect(bekleyen).toHaveLength(2);
    for (const f of bekleyen) f();
    await bekle();
    expect(y.dokuSayisi).toBe(1);
    expect(birakilan.size).toBe(1);
    y.birak();
    expect(birakilan.size).toBe(2);
  });
});

describe('bulgu 11 · büyüme senaryosu bütçesi', () => {
  it('100 aktif projeli önekli senaryo amblemlerle ≤ 80 çizim, ≤ 150 bin üçgen, ≤ 40 etiket', async () => {
    const uret: AmblemDokusuUretici = async (anahtarlar) => new Map(anahtarlar.map((a) => [a, new Texture()] as const));
    const d = new SahneDenetcisi({ kayitModu: false, girdi: () => onekliSenaryo(100), amblemDokulari: uret });
    await bekle();
    d.adim(16);
    const o = sahneOlc(d.kok);
    expect(o.kirilim.get('amblem') ?? 0).toBeGreaterThan(0);
    expect(o.cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(o.ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    expect(plan(d).length).toBeLessThanOrEqual(BUTCE.domEtiket);
    d.birak();
  });
});
