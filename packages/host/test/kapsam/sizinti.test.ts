import { expect, it, vi } from 'vitest';
import { KapsamCikarimi } from '../../src/kapsam/cikarim.js';
import { geriCevir, kimlikMaskele } from '../../src/kimlik/maske.js';
import { sozlukKur } from '../../src/kimlik/sozluk.js';
import { BagDepo } from '../../src/musteri/bagDepo.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { SIMDI, cevap, sahteClaude } from '../intake/yardimci.js';
import { SHOWCASE_URL, dbKur, kesitTuret } from '../musteri/ortak.js';

it('yansıma kimliklerini ve tutarı ilk dış istekten ve yeniden denemeden çıkarır', async () => {
  const ad = 'Işıl Dönence';
  const sirket = 'Rüzgâr Çözümleri AŞ';
  const slug = 'isil-donence';
  const proje = { id: 'mercan24', ad: 'Mercan Portalı' };
  const repo = { fullName: 'ornek-ekip/deniz-koprusu' };
  const fqdn = 'yonetim.donence.test';
  const url = `https://${fqdn}/ozel-sayfa?kaynak=gizli`;
  const eposta = 'destek.ekibi@iletisim.test';
  const telefon = '+90 (532) 123 45 67';
  const tutar = '18.750,50 TL';
  const gizlenenler = [ad, 'ISIL DONENCE', sirket, slug, proje.id, proje.ad, repo.fullName, 'deniz-koprusu', fqdn, url, eposta, telefon, tutar, '18.750,50'];

  const db = dbKur();
  try {
    const depo = new MusteriDepo(db);
    const bagDepo = new BagDepo(db);
    const ham = kesitTuret((k) => {
      const m = k.customers[0];
      if (m !== undefined) Object.assign(m, { name: ad, company: sirket, slug });
    });
    depo.kesitUygula(ShowcaseKesitSemasi.parse(ham), SHOWCASE_URL, SIMDI);
    const musteri = depo.musteriler().find((m) => m.ad === ad);
    if (musteri === undefined) throw new Error('Yansıma test satırı yok');
    bagDepo.ekle({ musteriId: musteri.id, tur: 'fqdn', deger: fqdn, durum: 'onayli', kaynak: 'test' }, SIMDI);
    const sozluk = sozlukKur({
      musteriler: () => depo.musteriler(), baglar: () => bagDepo.hepsi(), projeler: () => [proje], repolar: () => [repo],
    });
    const maskeli = kimlikMaskele(
      `${gizlenenler.slice(0, -1).join('; ')}. Yeni destek sayfası ekleyin.`, sozluk,
    );
    const kanit = 'Yeni destek sayfası ekleyin';
    const { adaptor, query } = sahteClaude(
      cevap({ hataliAlan: gizlenenler }),
      cevap({ kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'basit', kanit }], sorular: ['[MUSTERI_A] sayfayı onaylar mı?'] }),
    );
    const baslat = vi.spyOn(adaptor, 'baslat');
    const cikarim = new KapsamCikarimi({
      adaptor, hesapId: 'is-kabul-hesabi', calisanId: 'intake', cwd: '/tmp',
      kalemler: [{ kod: 'yeni_sayfa', tanim: 'İçerik sayfası ekleme' }],
    });

    const sonuc = await cikarim.cikar({ maskeli, sozluk });
    expect(sonuc).toMatchObject({ tur: 'kapsam', kalemler: [{ kanit }] });
    if (sonuc.tur === 'kapsam') expect(geriCevir(sonuc.sorular[0] ?? '', maskeli.esleme)).toBe(`${ad} sayfayı onaylar mı?`);
    expect(baslat).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledTimes(2);
    for (const [{ prompt, ekTalimat }] of baslat.mock.calls) {
      const istek = `${prompt}\n${ekTalimat ?? ''}`;
      for (const deger of gizlenenler) expect(istek).not.toContain(deger);
      expect(istek).not.toMatch(/\p{N}/u);
      for (const isaret of ['MUSTERI', 'PROJE', 'REPO', 'ALAN', 'URL', 'EPOSTA', 'TELEFON']) {
        expect(prompt).toContain(`[${isaret}_A]`);
      }
      expect(prompt).toContain('[tutar gizli]');
      expect(prompt).not.toContain('hataliAlan');
    }
    for (const [{ prompt, options }] of query.mock.calls) {
      const disIstek = JSON.stringify({ prompt, talimat: options.systemPrompt });
      for (const deger of gizlenenler) expect(disIstek).not.toContain(deger);
    }
  } finally {
    db.kapat();
  }
});
