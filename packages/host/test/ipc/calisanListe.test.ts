import { describe, expect, it } from 'vitest';
import type { CalisanListeSonucu, KayitliOlay, OfisYaml } from '@ofis/contracts';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { OpakAdlar } from '../../src/cikis/opakAd.js';
import { sozlukOlustur } from '../../src/cikis/sozluk.js';
import { calisanListeMetoduKaydet, calisanListesiOlustur, type OpakKimlik } from '../../src/ipc/calisanListe.js';
import type { IpcSunucusu } from '../../src/ipc/sunucu.js';

const opakKimlik = (): OpakKimlik => {
  const o = new OpakAdlar();
  return (tur, gercek) => o.opak(tur, gercek);
};

const ORNEK_YAML: OfisYaml = {
  surum: 4,
  ofis: { ad: 'Meanval Ofis', takmaAd: 'Ofis' },
  kurumlar: {
    meanval: { ad: 'Meanval', takmaAd: 'Kurum 1' },
    kisisel: { ad: 'Kişisel' },
  },
  odalar: [{ id: 'oda-1', ad: 'Ana Oda', kurum: 'meanval' }],
  hesaplar: [
    { id: 'claude-ana', saglayici: 'claude', etiket: 'Kullanıcı Claude', home: 'varsayilan' },
    { id: 'codex-1', saglayici: 'codex', home: 'varsayilan' },
  ],
  calisanlar: [
    { id: 'genel-mudur', oda: 'oda-1', rol: 'Genel Müdür', tur: 'yonetim', saglayici: 'claude', hesap: 'claude-ana' },
    { id: 'editor', oda: 'oda-1', rol: 'Editör', tur: 'rol', saglayici: 'codex', hesap: 'codex-1' },
  ],
  projeler: {
    'gizli-musteri': {
      kurum: 'meanval',
      ad: 'Gizli Müşteri Sitesi',
      takmaAd: 'Proje 1',
      sorumlu: { saglayici: 'claude', hesap: 'claude-ana' },
    },
    'sorumlusuz': { kurum: 'meanval', ad: 'Sorumlusuz' },
  },
};

describe('calisan.liste', () => {
  it('normal modda rol çalışanlarını, proje sorumlularını ve hesapları döndürür', () => {
    const s = calisanListesiOlustur(ORNEK_YAML, null);
    expect(s.hesaplar).toEqual([
      { id: 'claude-ana', takmaAd: 'Kullanıcı Claude', saglayici: 'claude' },
      { id: 'codex-1', takmaAd: 'codex-1', saglayici: 'codex' },
    ]);
    expect(s.calisanlar).toEqual([
      { id: 'genel-mudur', takmaAd: 'Genel Müdür', saglayici: 'claude', hesapId: 'claude-ana', tur: 'yonetim' },
      { id: 'editor', takmaAd: 'Editör', saglayici: 'codex', hesapId: 'codex-1', tur: 'rol' },
      { id: 'gizli-musteri', takmaAd: 'Gizli Müşteri Sitesi', saglayici: 'claude', hesapId: 'claude-ana', tur: 'proje' },
    ]);
  });

  it('kayıt modunda gerçek kimlik, proje adı ve hesap etiketi süzülür', () => {
    const s = calisanListesiOlustur(ORNEK_YAML, opakKimlik());
    const json = JSON.stringify(s);
    for (const yasak of ['Kullanıcı', 'claude-ana', 'gizli-musteri', 'Gizli Müşteri', 'genel-mudur', 'Editör']) {
      expect(json).not.toContain(yasak);
    }
    expect(s.hesaplar).toEqual([
      { id: 'hesap-1', takmaAd: 'Hesap 1', saglayici: 'claude' },
      { id: 'hesap-2', takmaAd: 'Hesap 2', saglayici: 'codex' },
    ]);
    expect(s.calisanlar).toEqual([
      { id: 'calisan-1', takmaAd: 'Çalışan 1', saglayici: 'claude', hesapId: 'hesap-1', tur: 'yonetim' },
      { id: 'calisan-2', takmaAd: 'Çalışan 2', saglayici: 'codex', hesapId: 'hesap-2', tur: 'rol' },
      { id: 'calisan-3', takmaAd: 'Proje 1', saglayici: 'claude', hesapId: 'hesap-1', tur: 'proje' },
    ]);
  });

  it('kayıt modunda kişisel kanat çalışanları ve kişisel proje sorumlusu dışlanır (kusur 32)', () => {
    const yaml: OfisYaml = {
      ...ORNEK_YAML,
      odalar: [...ORNEK_YAML.odalar ?? [], { id: 'ev', ad: 'Ev', kurum: 'kisisel' }],
      calisanlar: [...ORNEK_YAML.calisanlar ?? [],
        { id: 'ilac-asistani', oda: 'ev', rol: 'İlaç Asistanı', saglayici: 'claude', hesap: 'claude-ana' }],
      projeler: { ...ORNEK_YAML.projeler, saglik: { kurum: 'kisisel', ad: 'Sağlık', sorumlu: { saglayici: 'claude', hesap: 'claude-ana' } } },
    };
    expect(calisanListesiOlustur(yaml, null).calisanlar.map((c) => c.id)).toContain('ilac-asistani');
    const s = calisanListesiOlustur(yaml, opakKimlik());
    expect(s.calisanlar.map((c) => c.id)).toEqual(['calisan-1', 'calisan-2', 'calisan-3']);
    expect(JSON.stringify(s)).not.toMatch(/ilac|Sağlık|saglik/);
  });

  it('finans profili listede taşınır (Composer terminal yerine SDK seçer)', () => {
    const veri: OfisYaml = {
      ...ORNEK_YAML,
      calisanlar: [{ id: 'finansci', oda: 'oda-1', rol: 'Finans', saglayici: 'claude', hesap: 'claude-ana', mcpProfili: 'finans' }],
    };
    expect(calisanListesiOlustur(veri, null).calisanlar[0]).toMatchObject({ id: 'finansci', mcpProfili: 'finans' });
  });

  it('yapılandırma yoksa boş listeler döner', () => {
    expect(calisanListesiOlustur(null, null)).toEqual({ calisanlar: [], hesaplar: [] });
  });

  it('saklanmış model listesi yalnız Claude hesabında döner; başka sağlayıcıdaki eski satır gösterilmez', () => {
    const m = [{ deger: 'opus', ad: 'Opus' }];
    const s = calisanListesiOlustur(ORNEK_YAML, null, () => m);
    expect(s.hesaplar.find((h) => h.id === 'claude-ana')?.modeller).toEqual(m);
    expect(s.hesaplar.find((h) => h.id === 'codex-1')).not.toHaveProperty('modeller');
  });
});

describe('calisan.liste ↔ olay kimlikleri (F6)', () => {
  /** Metodu gerçek kayıt fonksiyonuyla kurar; yalnız `metotKaydet` ve `kayitModu` kullanılır. */
  function listeIsleyici(mod: KayitModu): () => CalisanListeSonucu {
    let isleyici: ((p: unknown) => unknown) | undefined;
    const sunucu = { kayitModu: mod, metotKaydet: (_ad: string, fn: (p: unknown) => unknown) => void (isleyici = fn) };
    calisanListeMetoduKaydet(sunucu as unknown as IpcSunucusu, () => ORNEK_YAML);
    return () => isleyici?.({}) as CalisanListeSonucu;
  }

  function olayKimligi(mod: KayitModu, calisanId: string): unknown {
    const olay = { id: 1, type: 'gorev.basladi', ts: 1, calisanId, durum: 'calisiyor' } as unknown as KayitliOlay;
    const cikan: Readonly<Record<string, unknown>> | undefined = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, mod)?.olay;
    return cikan?.['calisanId'];
  }

  it('kayıt modunda proje sorumlusu ve rol çalışanı olaylardaki takma kimlikle aynı kimliği alır', () => {
    const mod = new KayitModu({ takmaAdlar: () => sozlukOlustur(ORNEK_YAML) });
    mod.ayarla(true);
    const liste = listeIsleyici(mod)();
    const kimlik = (tur: string): string | undefined => liste.calisanlar.find((c) => c.tur === tur)?.id;
    // Proje kimliği sözlük anahtarı: olay ve sahne `tamTakma ?? opak` ile "Proje 1" verir; liste de aynısını vermeli.
    expect(olayKimligi(mod, 'gizli-musteri')).toBe('Proje 1');
    expect(kimlik('proje')).toBe(olayKimligi(mod, 'gizli-musteri'));
    expect(kimlik('rol')).toBe(olayKimligi(mod, 'editor'));
    expect(kimlik('yonetim')).toBe(olayKimligi(mod, 'genel-mudur'));
    expect(JSON.stringify(liste)).not.toMatch(/gizli-musteri|Gizli Müşteri|editor|genel-mudur|claude-ana|kullanıcı/);
  });

  it('mod kapalıyken gerçek kimlikler döner', () => {
    const mod = new KayitModu({ takmaAdlar: () => sozlukOlustur(ORNEK_YAML) });
    expect(listeIsleyici(mod)().calisanlar.map((c) => c.id)).toEqual(['genel-mudur', 'editor', 'gizli-musteri']);
  });
});
