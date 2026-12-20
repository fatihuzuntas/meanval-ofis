// Kayıt modu sahne süzgeci: sözlük dışı serbest ad/kimlik nötr takma ad alır (bulgu 1), mod geçişinde
// normal modda hazırlanmış sahne gövdesi çıkıştan geçmez (bulgu 2). Doğrudan cikisaHazirla hattında sınanır.
import { describe, expect, it } from 'vitest';
import { SahneYerlesimSonucuSemasi, SONUC_SOZLESMELERI, type KayitliOlay, type SahneYerlesimSonucu } from '@ofis/contracts';
import { cikisaHazirla, SUZGEC_HATASI } from '../src/cikis/cikis.js';
import { KayitModu } from '../src/cikis/kayitModu.js';
import { parametreleriCoz } from '../src/cikis/tersEsleme.js';

const SOZLUK = { Meanval: 'Kurum 1', meanval: 'Kurum 1', 'meanval-site': 'Proje 1' };
const GIZLI = ['Kullanıcı', 'Ornekad', 'kullanici', 'ornekad', 'gizli-musteri', 'gh-name', 'portal', 'Meanval Ofisi'];
const UZAK = 'gh-name:gizli-musteri/portal';

const SONUC: SahneYerlesimSonucu = {
  girdi: {
    kurumlar: [{ id: 'meanval', ad: 'Meanval', prestijli: true }],
    odalar: [
      { id: 'kullanici-odasi', ad: 'Deniz Örnek' },
      { id: 'meanval-ofisi', ad: 'Meanval Ofisi', kurum: 'meanval' },
    ],
    calisanlar: [
      { id: 'kullanici-ornekad', oda: 'kullanici-odasi', tur: 'yonetim' },
      { id: 'ekip-ornekad', oda: 'meanval-ofisi', tur: 'rol' },
    ],
    projeler: [
      { id: 'meanval-site', kurum: 'meanval', durum: 'aktif', oda: 'meanval-ofisi' },
      { id: UZAK, kurum: 'meanval', durum: 'beklemede', uzak: true },
    ],
  },
  kayitModu: true,
  calisiyor: ['kullanici-ornekad'],
  observedAt: 1,
};

function hazirla(mod: KayitModu, sonuc: unknown = SONUC): unknown {
  const sunum = SONUC_SOZLESMELERI['sahne.yerlesim']?.sunum;
  return cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result: sonuc }, baslangic: mod.anlik(), sunum }, mod);
}

function acikMod(): KayitModu {
  const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
  mod.ayarla(true);
  return mod;
}

function sahne(y: unknown): SahneYerlesimSonucu {
  expect(y).toMatchObject({ ok: true });
  return SahneYerlesimSonucuSemasi.parse((y as { result: unknown }).result);
}

describe('bulgu 1: sözlük dışı ad ve kimlikler', () => {
  it('serbest oda adı, çalışan kimliği ve uzak depo kimliği gerçek adı taşımaz', () => {
    const metin = JSON.stringify(sahne(hazirla(acikMod())));
    for (const g of GIZLI) expect(metin).not.toContain(g);
  });

  it('sözlükteki tam eşleşmeler takma adını korur', () => {
    const s = sahne(hazirla(acikMod()));
    expect(s.girdi.kurumlar[0]).toMatchObject({ id: 'Kurum 1', ad: 'Kurum 1', prestijli: true });
    expect(s.girdi.projeler[0]).toMatchObject({ id: 'Proje 1', kurum: 'Kurum 1', durum: 'aktif' });
  });

  it('referans bütünlüğü: oda, kurum ve çalışan referansları takma kimliklere çözülür', () => {
    const s = sahne(hazirla(acikMod()));
    const odalar = new Set(s.girdi.odalar.map((o) => o.id));
    const kurumlar = new Set(s.girdi.kurumlar.map((k) => k.id));
    const calisanlar = new Set(s.girdi.calisanlar.map((c) => c.id));
    expect(odalar.size).toBe(2);
    expect(calisanlar.size).toBe(2);
    for (const c of s.girdi.calisanlar) expect(odalar.has(c.oda)).toBe(true);
    for (const o of s.girdi.odalar) if (o.kurum !== undefined) expect(kurumlar.has(o.kurum)).toBe(true);
    for (const p of s.girdi.projeler) {
      expect(kurumlar.has(p.kurum)).toBe(true);
      if (p.oda !== undefined) expect(odalar.has(p.oda)).toBe(true);
    }
    expect(s.calisiyor).toHaveLength(1);
    expect(s.girdi.calisanlar.find((c) => c.tur === 'yonetim')?.id).toBe(s.calisiyor[0]);
    // Yapı ve enum değerleri korunur.
    expect(s.girdi.calisanlar.map((c) => c.tur)).toStrictEqual(['yonetim', 'rol']);
    expect(s.girdi.projeler[1]).toMatchObject({ durum: 'beklemede', uzak: true });
  });

  it('deterministik: aynı girdi her çağrıda aynı takma adı alır', () => {
    const mod = acikMod();
    const ilk = sahne(hazirla(mod));
    expect(sahne(hazirla(mod))).toStrictEqual(ilk);
  });

  it('canlı olaydaki çalışan ve proje kimliği sahnedeki takma adla aynıdır', () => {
    const mod = acikMod();
    const s = sahne(hazirla(mod));
    const olay = { id: 9, type: 'intake.teslim', ts: 1, calisanId: 'ekip-ornekad', hedefCalisanId: 'kullanici-ornekad', projeId: UZAK } as KayitliOlay;
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, mod);
    expect(c).not.toBeNull();
    const metin = JSON.stringify(c);
    for (const g of GIZLI) expect(metin).not.toContain(g);
    expect(c?.olay).toMatchObject({
      calisanId: s.girdi.calisanlar[1]?.id, hedefCalisanId: s.calisiyor[0], projeId: s.girdi.projeler[1]?.id,
    });
  });

  it('sahnedeki uzak proje takma adı proje.durumDegistir isteğinde gerçek kimliğe çözülür', () => {
    const mod = acikMod();
    const takma = sahne(hazirla(mod)).girdi.projeler[1]?.id;
    expect(parametreleriCoz('proje.durumDegistir', { projeId: takma, durum: 'aktif' }, mod)).toStrictEqual({ projeId: UZAK, durum: 'aktif' });
  });
});

describe('bulgu 2: mod geçişinde eski sahne gövdesi', () => {
  it('normal modda hazırlanmış sahne, kayıt modu açıldıktan sonra çıkıştan geçmez', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    const baslangic = mod.anlik();
    const eski = {
      ...SONUC, kayitModu: false,
      girdi: {
        ...SONUC.girdi,
        kurumlar: [{ id: 'meanval', ad: 'Meanval', amblem: 'ark' }],
        odalar: [...SONUC.girdi.odalar, { id: 'kariyer', ad: 'Kariyer: İş Bulma & CV', kurum: 'kisisel' }],
      },
    };
    mod.ayarla(true);
    const sunum = SONUC_SOZLESMELERI['sahne.yerlesim']?.sunum;
    const y = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result: eski }, baslangic, sunum }, mod);
    expect(y).toStrictEqual({ id: 'r', ok: false, hata: SUZGEC_HATASI, modRev: baslangic.rev });
    expect(JSON.stringify(y)).not.toMatch(/ark|Kariyer|amblem/);
  });

  it('mod kapalıyken normal sahne olduğu gibi çıkar', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    const normal = { ...SONUC, kayitModu: false };
    expect(hazirla(mod, normal)).toMatchObject({ ok: true, result: normal });
  });
});
