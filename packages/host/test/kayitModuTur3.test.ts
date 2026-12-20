// 3. tur regresyonları (birim): kayıt modu görünümü, kalıcı yazım yeniden denemesi, sözlük.
import { describe, expect, it } from 'vitest';
import { OfisYamlSemasi, type KayitliOlay } from '@ofis/contracts';
import { cikisaHazirla } from '../src/cikis/cikis.js';
import { KayitModu, type ModAnligi, type ModDeposu } from '../src/cikis/kayitModu.js';
import { sozlukKaynagi, sozlukOlustur } from '../src/cikis/sozluk.js';

const SOZLUK = { Selvi: 'Proje-A' };

function acikMod(): KayitModu {
  const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
  mod.ayarla(true);
  return mod;
}

describe('kayıt modu görünümü (bulgu cikis.ts:96, olaylar.ts:43)', () => {
  it('ofis olayı izin listesiyle kurulur: rapor/serbest metin/nesne düşer, kimlik takma ada döner', () => {
    const olay = {
      id: 9, type: 'gorev.bitti', ts: 1, gorevId: 'Selvi-g1', durum: 'tamam',
      rapor: 'Yıldız Yapı için teklif hazır: 45.000 TL', ozet: 'gizli-ozet', ek: { musteri: 'gizli-nesne' },
    } as unknown as KayitliOlay;
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, acikMod());
    expect(c).not.toBeNull();
    const metin = JSON.stringify(c);
    expect(metin).not.toMatch(/Yıldız|45\.000|gizli/);
    expect(c?.olay).toEqual({ id: 9, type: 'gorev.bitti', ts: 1, gorevId: 'Proje-A-g1', durum: 'tamam' });
    // Mod kapalıyken olay aynen gider.
    const kapali = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, new KayitModu({ takmaAdlar: () => SOZLUK }));
    expect(JSON.stringify(kapali)).toContain('Yıldız Yapı');
  });

  it('done.reddedilenler kayıt modunda boş diziye iner; çerçeve düşmez, kapalıyken korunur', () => {
    const olay = {
      id: 3, type: 'done', provider: 'agy', accountId: 'h', runId: 'r', seq: 4, ts: 1,
      rapor: 'gizli', reddedilenler: ['git push Selvi-gizli'],
    } as KayitliOlay;
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, acikMod());
    expect(c?.olay).toMatchObject({ type: 'done', rapor: '', reddedilenler: [] });
    const kapali = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, new KayitModu());
    expect(kapali?.olay).toMatchObject({ reddedilenler: ['git push Selvi-gizli'] });
  });

  it('done.soru (seçenekli soru) kayıt modunda düşer, kapalıyken korunur', () => {
    const soru = { sorular: [{ soru: 'Yıldız Yapı sözleşmesi?', coklu: false, secenekler: [{ etiket: 'Evet' }] }] };
    const olay = { id: 4, type: 'done', provider: 'claude', accountId: 'h', runId: 'r', seq: 5, ts: 1, rapor: 'x', soru } as KayitliOlay;
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, acikMod());
    expect(c?.olay).not.toHaveProperty('soru');
    expect(JSON.stringify(c)).not.toContain('Yıldız');
    expect(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, new KayitModu())?.olay).toMatchObject({ soru });
  });

  it('bilgi olayı kayıt modunda metni boşaltır ve yapilacaklar alanını düşürür; token sayıları kalır', () => {
    const sikistirma = {
      id: 5, type: 'bilgi', provider: 'claude', accountId: 'h', runId: 'r', seq: 6, ts: 1,
      tur: 'sikistirma', metin: 'Bağlam özetlendi (elle)', onceToken: 703, sonraToken: 764,
    } as KayitliOlay;
    const s = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: sikistirma }, acikMod());
    expect(s?.olay).toMatchObject({ type: 'bilgi', tur: 'sikistirma', metin: '', onceToken: 703, sonraToken: 764 });
    expect(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: sikistirma }, new KayitModu())?.olay)
      .toMatchObject({ type: 'bilgi', tur: 'sikistirma', metin: 'Bağlam özetlendi (elle)', onceToken: 703, sonraToken: 764 });

    const mcp = {
      id: 7, type: 'bilgi', provider: 'claude', accountId: 'h', runId: 'r', seq: 8, ts: 1,
      tur: 'mcp', metin: 'MCP bağlanamadı: Selvi-mcp (failed)',
    } as KayitliOlay;
    expect(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: mcp }, acikMod())?.olay)
      .toMatchObject({ type: 'bilgi', tur: 'mcp', metin: '' });

    const yapilacaklar = {
      id: 6, type: 'bilgi', provider: 'claude', accountId: 'h', runId: 'r', seq: 7, ts: 1,
      tur: 'yapilacaklar', metin: 'Yapılacaklar güncellendi',
      yapilacaklar: [{ metin: 'Yıldız Yapı faturasını kontrol et', durum: 'suruyor' }],
    } as KayitliOlay;
    const y = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: yapilacaklar }, acikMod());
    expect(y?.olay).toMatchObject({ type: 'bilgi', tur: 'yapilacaklar', metin: '' });
    expect(y?.olay).not.toHaveProperty('yapilacaklar');
    expect(JSON.stringify(y)).not.toContain('Yıldız');
    expect(cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: yapilacaklar }, new KayitModu())?.olay)
      .toMatchObject({ metin: 'Yapılacaklar güncellendi', yapilacaklar: [{ metin: 'Yıldız Yapı faturasını kontrol et', durum: 'suruyor' }] });
  });
});

describe('kalıcı yazım başarısızlığı (bulgu kayitModu.ts:81/:83)', () => {
  function depo(): ModDeposu & { kayit: ModAnligi | null; bozuk: boolean; yazim: number } {
    return {
      kayit: { rev: 0, acik: false },
      bozuk: false,
      yazim: 0,
      oku() {
        return this.kayit;
      },
      yaz(d) {
        this.yazim += 1;
        if (this.bozuk) throw new Error('disk dolu');
        this.kayit = d;
      },
    };
  }

  it('açma yazılamazsa hata; aynı istek tekrarlanınca kalıcı kayıt yazılmadan başarı dönmez', () => {
    const d = depo();
    const mod = new KayitModu({ depo: d });
    d.bozuk = true;
    expect(() => mod.ayarla(true)).toThrow(/disk dolu/);
    expect(mod.acik).toBe(true); // bellekte açık (fail-closed)
    expect(mod.kaliciBekliyor).toBe(true);
    expect(() => mod.ayarla(true)).toThrow(/disk dolu/);
    d.bozuk = false;
    expect(mod.ayarla(true)).toEqual({ rev: 2, acik: true });
    expect(d.kayit).toEqual({ rev: 2, acik: true });
    expect(mod.kaliciBekliyor).toBe(false);
    // K1: yeniden başlayan host kayıtta açık olsa da kapalı başlar.
    expect(new KayitModu({ depo: d }).acik).toBe(false);
  });

  it('kapanışta bekleyen yazım yeniden denenir (kaliciYazimiDene)', () => {
    const d = depo();
    const mod = new KayitModu({ depo: d });
    d.bozuk = true;
    expect(() => mod.ayarla(true)).toThrow();
    expect(mod.kaliciYazimiDene()).toBe(false);
    d.bozuk = false;
    expect(mod.kaliciYazimiDene()).toBe(true);
    expect(d.kayit).toEqual({ rev: 2, acik: true });
  });

  it('degisince: mod geçişi ve sözlük bağlanması dinleyiciye bildirilir', () => {
    const mod = new KayitModu();
    let n = 0;
    const birak = mod.degisince(() => (n += 1));
    mod.ayarla(true);
    mod.ayarla(true); // değişmedi
    mod.sozlukBagla(() => ({}));
    birak();
    mod.ayarla(false);
    expect(n).toBe(2);
  });
});

describe('kayıt modu sözlüğü (bulgu main.ts:106/:98)', () => {
  const veri = OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis' },
    kurumlar: {
      meanval: { ad: 'Meanval', takmaAd: 'Kurum A' },
      kisisel: { ad: 'Kişisel' },
      yildiz: { ad: 'YİLDİZ' },
    },
    projeler: {
      selvi: {
        kurum: 'meanval', ad: 'Selvi', yol: '/Users/x/Projelerim/Selvi-web', takmaAd: 'Proje-A',
        canli: { url: 'https://selvi.org.tr', coolify: { panel: 'ark', uygulama: 'selvi-app' } },
      },
      lig: { kurum: 'yildiz' },
    },
    ortamlar: { coolify: [{ id: 'ark', kurum: 'meanval', url: 'https://panel.ark.org.tr', sir: 'coolify-ark' }] },
  });

  it('proje kimliği, görünen ad, klasör, alan adı ve Coolify uygulaması takma ada eşlenir', () => {
    const s = sozlukOlustur(veri);
    for (const ad of ['selvi', 'Selvi', 'Selvi-web', 'selvi.org.tr', 'selvi-app']) expect(s[ad], ad).toBe('Proje-A');
    expect(s['Meanval Ofis']).toBe('Stüdyo Ofis');
    expect(s['YİLDİZ']).toBe('Kurum 2');
    expect(s['yildiz']).toBe('Kurum 2');
    expect(s['lig']).toBe('Proje 1');
    expect(s['panel.ark.org.tr']).toBe('Panel 1');
    // Ayrılmış kurum kimliği sıradan sözcük olarak eşlenmez; yalnız adı.
    expect(s['kisisel']).toBeUndefined();
    expect(Object.values(s)).not.toContain('Selvi');
  });

  it('kaynak: yapılandırma yoksa fırlatır (fail-closed), aynı nesnede önbellekli', () => {
    let etkin: typeof veri | null = null;
    const kaynak = sozlukKaynagi(() => etkin);
    expect(() => kaynak()).toThrow(/yapılandırma yok/);
    etkin = veri;
    expect(kaynak()).toBe(kaynak());
  });
});
