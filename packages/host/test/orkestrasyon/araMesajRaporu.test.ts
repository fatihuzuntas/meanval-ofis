// Raporda "Kullanıcının ara mesajı" bölümü ve sır maskeleme (Faz 2, 2.6).
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { raporBolumu, raporEkle, type RaporBolumu } from '../../src/orkestrasyon/rapor.js';
import { geciciDizin, SAHTE_SIR, SIR_DESENI } from './yardimci.js';

let dizin: string;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => { await rm(dizin, { recursive: true, force: true }); });

function tabanBolum(ek: Partial<RaporBolumu> = {}): RaporBolumu {
  return {
    gorevId: 'g-ara-1',
    runId: 'r-ara-1',
    deneme: 1,
    calisanId: 'yazar',
    projeId: 'kukla',
    saglayici: 'claude',
    hesapId: 'claude-ana',
    model: 'sonnet',
    neden: 'tamam',
    baslangic: 1_000,
    bitis: 11_000,
    tokIn: 100,
    tokOut: 50,
    tokCache: null,
    maliyet: 0.0123,
    reddedilenler: [],
    hata: null,
    metin: 'Rapor gövdesi tamamlandı.',
    ...ek,
  };
}

describe('rapor ara mesaj bölümü', () => {
  it('araMesajlar yokken ya da yalnız boşlukken başlık üretmez ve çıktı değişmez', () => {
    const baz = raporBolumu(tabanBolum());
    expect(baz).not.toContain("### Kullanıcının ara mesajı");
    expect(raporBolumu(tabanBolum({ araMesajlar: [] }))).toBe(baz);
    expect(raporBolumu(tabanBolum({ araMesajlar: ['   ', '\n\t '] }))).toBe(baz);
  });

  it('iki mesajda başlığı bir kez yazar, sırayı korur, çok satırlı mesajı > önekiyle biçimlendirir', () => {
    const cikti = raporBolumu(tabanBolum({
      araMesajlar: ['  Önce testleri çalıştır  ', '   ', 'İkinci satır\nDevam satırı'],
    }));
    expect(cikti.match(/### Kullanıcının ara mesajı/g)).toHaveLength(1);
    expect(cikti).toContain(
      "### Kullanıcının ara mesajı\n\n> Önce testleri çalıştır\n\n> İkinci satır\n> Devam satırı",
    );
    expect(cikti.indexOf('> Önce testleri çalıştır')).toBeLessThan(cikti.indexOf('> İkinci satır'));
  });

  it("konumu kullanıcının yanıtından sonra, Değişiklik özeti ve Rapor bölümünden öncedir", () => {
    const cikti = raporBolumu(tabanBolum({
      yanit: '1. seçenekle sürdür',
      araMesajlar: ['Yolda kapsamı daralt'],
      degisiklik: '2 dosya değişti',
    }));
    const yanitYeri = cikti.indexOf("### Kullanıcının yanıtı");
    const araYeri = cikti.indexOf("### Kullanıcının ara mesajı");
    const degisiklikYeri = cikti.indexOf('### Değişiklik özeti');
    const raporYeri = cikti.indexOf('### Rapor');
    expect(yanitYeri).toBeGreaterThan(-1);
    expect(araYeri).toBeGreaterThan(yanitYeri);
    expect(degisiklikYeri).toBeGreaterThan(araYeri);
    expect(raporYeri).toBeGreaterThan(degisiklikYeri);
  });

  it('raporEkle ara mesajdaki sır desenini dosyaya maskeleyerek yazar', async () => {
    const yol = await raporEkle(join(dizin, 'ciktilar'), tabanBolum({
      araMesajlar: [`Bu anahtarı kullanma: ${SAHTE_SIR}`],
    }));
    const icerik = await readFile(yol, 'utf8');
    expect(icerik).toContain("### Kullanıcının ara mesajı");
    expect(icerik).toContain('> Bu anahtarı kullanma:');
    expect(icerik).not.toMatch(SIR_DESENI);
    expect(icerik).not.toContain(SAHTE_SIR);
  });
});
