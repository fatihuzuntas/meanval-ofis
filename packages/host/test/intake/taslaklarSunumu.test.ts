// Astra 15/7: `intake.taslaklar` kayıt modunda yapı bilen sunumdan geçer; genel sözlük şema anahtarını
// (`taslaklar`) ve `asama` değerini (`taslak`) bozmaz, etiket çıktıda düşer.
import { describe, expect, it } from 'vitest';
import { IntakeYarimTaslaklarSemasi, SONUC_SOZLESMELERI } from '@ofis/contracts';
import { cikisaHazirla, SUZGEC_HATASI } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';

const SOZLUK = { Taslak: 'Firma A' };
const SONUC = {
  taslaklar: [
    { oturumId: 'otr-1', guncellendi: 10, eksikSayisi: 2, asama: 'taslak', etiket: 'Kanarya Taslak' },
    { oturumId: 'otr-2', guncellendi: 5, eksikSayisi: 0, asama: 'onizleme' },
  ],
};

function hazirla(mod: KayitModu, sonuc: unknown = SONUC): unknown {
  const sunum = SONUC_SOZLESMELERI['intake.taslaklar']?.sunum;
  const y = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result: sonuc }, baslangic: mod.anlik(), sunum }, mod);
  return y.ok ? y.result : y;
}

describe('intake.taslaklar kayıt modu sunumu', () => {
  it('"Taslak → Firma A" eşlemesinde yanıt istemci şemasından geçer; etiket düşer, asama korunur', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    mod.ayarla(true);
    const r = IntakeYarimTaslaklarSemasi.safeParse(hazirla(mod));
    expect(r.success).toBe(true);
    expect(r.data?.taslaklar).toStrictEqual([
      { oturumId: 'otr-1', guncellendi: 10, eksikSayisi: 2, asama: 'taslak' },
      { oturumId: 'otr-2', guncellendi: 5, eksikSayisi: 0, asama: 'onizleme' },
    ]);
    expect(JSON.stringify(r.data)).not.toMatch(/Kanarya|Firma A/);
  });

  it('mod kapalıyken etiket dahil olduğu gibi çıkar', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    expect(hazirla(mod)).toStrictEqual(SONUC);
  });

  it('şemaya uymayan gövde mod açıkken fail-closed', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    mod.ayarla(true);
    expect(hazirla(mod, { taslaklar: [{ oturumId: 'otr-1', asama: 'taslak', ek: 'x' }] }))
      .toMatchObject({ ok: false, hata: SUZGEC_HATASI });
  });
});
