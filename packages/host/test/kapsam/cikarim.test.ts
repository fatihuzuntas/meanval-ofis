import { describe, expect, it, vi } from 'vitest';
import { KapsamCikarimi } from '../../src/kapsam/cikarim.js';
import { kimlikMaskele } from '../../src/kimlik/maske.js';
import { sozlukKur } from '../../src/kimlik/sozluk.js';
import { LIMIT, cevap, sahteClaude } from '../intake/yardimci.js';

const cwd = '/tmp';
const kalemler = [{ kod: 'yeni_sayfa', tanim: 'Yeni bir içerik sayfası' }] as const;
const kanit = 'Destek sayfası ekleyin';
const gecerliYanit = { kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'basit', kanit }] };
const sozluk = sozlukKur({
  musteriler: () => [{ ad: 'Kuzey Atlas' }], baglar: () => [], projeler: () => [], repolar: () => [],
});
const girdi = (metin = kanit) => ({ maskeli: kimlikMaskele(metin, sozluk), sozluk });

function cikarimi(...siralar: (readonly unknown[])[]) {
  const { adaptor, query } = sahteClaude(...siralar);
  const baslat = vi.spyOn(adaptor, 'baslat');
  const cikarim = new KapsamCikarimi({ adaptor, hesapId: 'sabit-hesap', calisanId: 'intake', cwd, kalemler });
  return { cikarim, baslat, query };
}

describe('KapsamCikarimi', () => {
  it('sabit hesapla araçsız Haiku koşusunu tek tur ve zaman sınırıyla açar', async () => {
    const { cikarim, baslat, query } = cikarimi(cevap(gecerliYanit));
    expect(await cikarim.cikar(girdi())).toEqual({ tur: 'kapsam', ...gecerliYanit, sorular: [], atilanAdet: 0 });
    expect(baslat.mock.calls[0]?.[0]).toMatchObject({
      hesapId: 'sabit-hesap', calisanId: 'intake', cwd, erisim: 'aracsiz', kalkan: false, ekDizinler: [],
      model: 'haiku', effort: 'low', tavan: { maxTurns: 1, zamanAsimiDk: 2 },
    });
    expect(query.mock.calls[0]?.[0].options).toMatchObject({
      tools: [], settingSources: [], strictMcpConfig: true, persistSession: false, maxTurns: 1,
    });
    expect(query.mock.calls[0]?.[0].prompt).toContain('yeni_sayfa — Yeni bir içerik sayfası');
  });

  it('geçersiz zarfı bir kez yeniden ister ve çitli geçerli yanıtı okur', async () => {
    const citli = (yanit: unknown) => cevap(`\`\`\`json\n${JSON.stringify(yanit)}\n\`\`\``);
    const { cikarim, baslat } = cikarimi(citli([gecerliYanit]), citli(gecerliYanit));
    expect(await cikarim.cikar(girdi())).toMatchObject({ tur: 'kapsam', ...gecerliYanit });
    expect(baslat).toHaveBeenCalledTimes(2);
    expect(baslat.mock.calls[1]?.[0]).toMatchObject({ hesapId: 'sabit-hesap', prompt: expect.stringContaining('Önceki çıktın geçersizdi') });
  });

  it('geçersiz tekrar, kota ve adaptör hatasında sabit form nedenini döndürür', async () => {
    const gecersiz = cikarimi(cevap('bozuk'), cevap({}));
    expect(await gecersiz.cikarim.cikar(girdi())).toEqual({ tur: 'form', neden: 'gecersiz' });
    expect(gecersiz.baslat).toHaveBeenCalledTimes(2);

    const limitli = cikarimi(LIMIT);
    expect(await limitli.cikarim.cikar(girdi())).toEqual({ tur: 'form', neden: 'limit' });
    expect(limitli.baslat).toHaveBeenCalledTimes(1);

    const hatali = cikarimi();
    hatali.baslat.mockImplementation(() => { throw new Error('Hassas sağlayıcı ayrıntısı'); });
    expect(await hatali.cikarim.cikar(girdi())).toEqual({ tur: 'form', neden: 'hata' });
    expect(hatali.baslat).toHaveBeenCalledTimes(1);
  });

  it('sağlayıcı yoksa, talep boşsa veya istem sızdırıyorsa model çağrısı yapmaz', async () => {
    const saglayicisiz = new KapsamCikarimi({ cwd, kalemler });
    expect(await saglayicisiz.cikar(girdi())).toEqual({ tur: 'form', neden: 'saglayici_yok' });

    const { cikarim, baslat } = cikarimi();
    expect(await cikarim.cikar(girdi(' \n'))).toEqual({ tur: 'form', neden: 'bos' });
    // Tarih maskede gizlenir (talep forma düşmez); maskesiz rakam son kapıda durur.
    expect(girdi('2026-11-25 tarihinde yayımlayın').maskeli.metin).toBe('[tutar gizli]-[tutar gizli]-[tutar gizli] tarihinde yayımlayın');
    expect(await cikarim.cikar({ maskeli: { metin: '2026-11-25 tarihinde', esleme: new Map() }, sozluk }))
      .toEqual({ tur: 'form', neden: 'sizinti' });
    expect(await cikarim.cikar({ maskeli: { metin: 'Kuzey Atlas', esleme: new Map() }, sozluk }))
      .toEqual({ tur: 'form', neden: 'sizinti' });

    const sizintiliTanim = new KapsamCikarimi({
      adaptor: { baslat }, hesapId: 'hesap', calisanId: 'intake', cwd,
      kalemler: [{ kod: 'yeni_sayfa', tanim: '900 TL' }],
    });
    expect(await sizintiliTanim.cikar(girdi())).toEqual({ tur: 'form', neden: 'sizinti' });
    expect(baslat).not.toHaveBeenCalled();
  });

  it('iskeletteki genel sözcük adlı proje serbest metni kapatmaz; sözlük yalnız talepte aranır', async () => {
    const genel = sozlukKur({ musteriler: () => [], baglar: () => [], projeler: () => [{ id: 'icerik' }], repolar: () => [] });
    const { cikarim, baslat } = cikarimi(cevap(gecerliYanit));
    expect(await cikarim.cikar({ maskeli: kimlikMaskele(kanit, genel), sozluk: genel })).toMatchObject({ tur: 'kapsam' });
    expect(baslat).toHaveBeenCalledTimes(1);
  });

  it('seçili müşterinin sıkı terimi maskeden kaçan yazımda modele gitmez', async () => {
    // Sözlükte olmayan (ör. eşitlenmemiş) müşteri: maske kaçırır, sıkı denetim durdurur.
    const bos = new Map();
    const { cikarim, baslat } = cikarimi(cevap(gecerliYanit));
    for (const metin of ['kuzeyatlas nokta com nokta tr sitesine form', 'kuzey . atlas sitesine', 'KUZEY_ATLAS paneli']) {
      expect(await cikarim.cikar({ maskeli: kimlikMaskele(metin, bos), sozluk: bos, siki: ['kuzeyatlas'] }))
        .toEqual({ tur: 'form', neden: 'sizinti' });
    }
    expect(baslat).not.toHaveBeenCalled();
  });

  it('boş model kapsamını forma yollar, yalnız soru varsa onu döndürür', async () => {
    const bos = cikarimi(cevap({ kalemler: [] }));
    expect(await bos.cikarim.cikar(girdi())).toEqual({ tur: 'form', neden: 'bos' });
    expect(bos.baslat).toHaveBeenCalledTimes(1);

    const yalnizSoru = cikarimi(cevap({ kalemler: [], sorular: ['Hangi şablon kullanılmalı?'] }));
    expect(await yalnizSoru.cikarim.cikar(girdi())).toEqual({
      tur: 'kapsam', kalemler: [], sorular: ['Hangi şablon kullanılmalı?'], atilanAdet: 0,
    });
  });
});
