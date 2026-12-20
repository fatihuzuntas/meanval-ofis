// Kayıt modu sunumunun şema muafiyetleri: bilinen enum değeri ve alan adı korunur, ad gömülü her şey eşlenir.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as tum from '../src/index.js';
import { sunum } from '../src/index.js';
import { semaKumeleriniTopla } from '../src/semaKumeleri.js';

const kayit = (takmaAdlar: Record<string, string>) => ({ kayitModu: true, takmaAdlar });

describe('şema kümeleri', () => {
  const kok = semaKumeleriniTopla(Object.values(tum));

  it('her kaynak modüldeki enum değeri ve alan adı paket kökünden türetilen kümededir (kayma yok)', async () => {
    const dosyalar = readdirSync(new URL('../src/', import.meta.url)).filter((d) => d.endsWith('.ts'));
    expect(dosyalar.length).toBeGreaterThan(10);
    for (const dosya of dosyalar) {
      const modul: Record<string, unknown> = await import(`../src/${dosya}`);
      const k = semaKumeleriniTopla(Object.values(modul));
      expect([...k.degerler].filter((d) => !kok.degerler.has(d)), dosya).toEqual([]);
      expect([...k.anahtarlar].filter((a) => !kok.anahtarlar.has(a)), dosya).toEqual([]);
    }
  });

  it('bilinen örnekleri içerir', () => {
    for (const d of ['project_domain', 'proje_kurulumu_bekliyor', 'proje', 'demo', 'deploy']) expect(kok.degerler.has(d), d).toBe(true);
    for (const a of ['projeler', 'projeId', 'kaynak', 'kurulum', 'fiil', 'durum']) expect(kok.anahtarlar.has(a), a).toBe(true);
  });
});

describe('sunum şema muafiyetleri', () => {
  it("'proje' klasöründe adı içeren enum değerleri ve alan adları bozulmaz; ada eşit enum takma ada iner", () => {
    const takma = kayit({ proje: 'Proje 1', demo: 'Proje 2', client: 'Proje 3' });
    const veri = {
      projeler: [{ projeId: 'x', kaynak: 'project_domain', kurulum: 'proje_kurulumu_bekliyor', tur: 'proje', saglayici: 'demo', fiil: 'deploy' }],
      ad: 'proje sitesi', not: 'demo ortamı',
    };
    expect(sunum(veri, takma)).toEqual({
      projeler: [{ projeId: 'x', kaynak: 'project_domain', kurulum: 'proje_kurulumu_bekliyor', tur: 'Proje 1', saglayici: 'Proje 2', fiil: 'deploy' }],
      ad: 'Proje 1 sitesi', not: 'Proje 2 ortamı',
    });
  });

  it('bilinen alan adının tamamı gerçek adsa yine eşlenir (ada göre kurulmuş kayıt)', () => {
    expect(sunum({ proje: 1, projeler: { proje: { durum: 'aktif' } } }, kayit({ proje: 'Proje 1' })))
      .toEqual({ 'Proje 1': 1, projeler: { 'Proje 1': { durum: 'aktif' } } });
  });

  // İnceleme bulgusu: biçime bakan muafiyet ve sıkı anahtar sınırı bu girdileri ham bırakıyordu.
  const SOZLUK = {
    selvi: 'Proje 7', yildiz: 'Proje 4', atlas: 'Proje 8', Meanval: 'Kurum 2', ilan: 'Proje 2', ark: 'Kurum 1',
    'selvi.com': 'Proje 7',
  };
  const GERCEK = /selvi|yildiz|atlas|meanval|ilan|ark/i;
  it.each([
    { durum: 'selvi_hazir' }, { tur: 'yikad_api' }, { kod: 'atlas2' }, { type: 'app.selvi.com' },
    { provider: 'meanvalde' }, { saglayici: 'selvihosting' }, { faz: 'ilan_yayinda' }, { asama: 'ark.portal' },
    { a: [{ b: { kod: 'yikad_x' } }] }, { kod: 'selvi_repo_bulunamadi' },
    { selviApp: 1 }, { Meanvalde: 1 }, { yikad2024: 1 }, { YIKADlar: 1 }, { atlasPort: 1 }, { selviweb: 1 },
    { 'apiselvi.com': 1 }, { ilan: 1 }, { projeler: { ark: 1, selvi: 2 } },
  ])('gerçek ad çıktıda yok: %j', (veri) => {
    expect(JSON.stringify(sunum(veri, kayit(SOZLUK)))).not.toMatch(GERCEK);
  });

  // Değerin tamamı bir gerçek ada denkse enum ve alan adı muafiyeti uygulanmaz (kurum kimliği 'meanval' ayrılmış,
  // sözlükte yalnız 'Meanval' adı var; büyük/küçük harf duyarsız eşleşir).
  it.each([
    { ad: 'Meanval', takma: 'Kurum 2', desen: /meanval/i },
    { ad: 'admin', takma: 'Proje 6', desen: /admin/i },
    { ad: 'demo', takma: 'Proje 9', desen: /demo/i },
  ])('ada eşit enum değeri ve alan adı takma ada iner: $ad', ({ ad, takma, desen }) => {
    const kimlik = ad.toLocaleLowerCase('tr');
    for (const veri of [{ kurumId: kimlik }, { tur: kimlik }, { saglayici: kimlik }, { [kimlik]: 1 }, { kurumlar: { [kimlik]: { ad } } }]) {
      const cikti = JSON.stringify(sunum(veri, kayit({ [ad]: takma })));
      expect(cikti, JSON.stringify(veri)).not.toMatch(desen);
      expect(cikti).toContain(takma);
    }
  });
});
