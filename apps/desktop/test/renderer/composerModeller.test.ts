// @vitest-environment jsdom
// Faz 1.6: Composer model kutusu hesabın son yoklamada saklanan model listesini `calisan.liste`den okur
// (yoklama tetiklemez); liste varsa datalist önerisi, seçili modelin desteklemediği düşünme düzeyi pasif.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { GorevOlusturParamsSemasi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { calisanModelleri } from '../../src/renderer/sekmeler/composer/kime.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const editor = { id: 'editor', takmaAd: 'Editör', saglayici: 'claude', hesapId: 'cl', tur: 'rol' } as const;
const MODELLER = [
  { deger: 'opus', ad: 'Opus', effortlar: ['low', 'medium', 'high', 'xhigh', 'max'] as const },
  { deger: 'haiku', ad: 'Haiku', effortlar: ['low', 'medium'] as const },
];

function kur(modeller?: unknown[]) {
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: 1 }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    'gorev.olustur': () => ({ gorevId: 'g', kosuId: 'k', durum: 'kuyrukta' }),
    'calisan.liste': () => ({
      calisanlar: [editor],
      hesaplar: [{ id: 'cl', takmaAd: 'Claude', saglayici: 'claude', ...(modeller === undefined ? {} : { modeller }) }],
    }),
  });
  const r = ofisIle(createElement(Composer, { istek: null }), { kopru });
  return { ...r, kopru };
}

async function calisanSec() {
  const kime = screen.getByRole('combobox', { name: 'Kime' });
  await screen.findByRole('option', { name: /editor/ });
  fireEvent.change(kime, { target: { value: 'calisan:editor' } });
  // Liste varken rol combobox, yokken textbox olur; doğrudan erişilebilir adla seçilir.
  const kutu = document.querySelector<HTMLInputElement>('input[aria-label="Model"]');
  if (kutu === null) throw new Error('Model kutusu yok');
  return kutu;
}

const effortSecenegi = (ad: string) => screen.getByRole<HTMLOptionElement>('option', { name: ad });

describe('Composer model listesi', () => {
  it('saklanmış modeller datalist önerisi olur; yoklama çağrılmaz', async () => {
    const { kopru } = kur(MODELLER);
    const kutu = await calisanSec();
    await waitFor(() => expect(kutu.getAttribute('list')).toBe('cmp-model-listesi'));
    const liste = document.getElementById('cmp-model-listesi');
    const secenekler = [...(liste?.querySelectorAll('option') ?? [])].map((o) => [o.value, o.label]);
    expect(secenekler).toEqual([['opus', 'Opus'], ['haiku', 'Haiku']]);
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.yokla')).toBe(false);
  });

  it('seçili modelin desteklemediği düşünme düzeyi pasif; serbest metin geçerliliği sürer', async () => {
    kur(MODELLER);
    const kutu = await calisanSec();
    fireEvent.change(kutu, { target: { value: 'haiku' } });
    await waitFor(() => expect(effortSecenegi('Yüksek').disabled).toBe(true));
    expect(effortSecenegi('En yüksek').disabled).toBe(true);
    expect(effortSecenegi('Orta').disabled).toBe(false);
    expect(effortSecenegi('Varsayılan').disabled).toBe(false);
    // Listede olmayan geçerli ad: kısıt yok, gönderilebilir.
    fireEvent.change(kutu, { target: { value: 'ozel-model-1' } });
    await waitFor(() => expect(effortSecenegi('Yüksek').disabled).toBe(false));
    expect(kutu.getAttribute('aria-invalid')).toBe('false');
    fireEvent.change(kutu, { target: { value: 'geçersiz ad' } });
    expect(kutu.getAttribute('aria-invalid')).toBe('true');
  });

  it('liste yoksa (eski kayıt) datalist yok, tüm düzeyler seçilebilir', async () => {
    kur();
    const kutu = await calisanSec();
    fireEvent.change(kutu, { target: { value: 'haiku' } });
    expect(kutu.getAttribute('list')).toBeNull();
    expect(document.getElementById('cmp-model-listesi')).toBeNull();
    expect(effortSecenegi('En yüksek').disabled).toBe(false);
  });

  it('köşeli ekli gerçek SDK değeri (Fable 1M) geçerli; şemadan geçip gönderilir', async () => {
    const fable = 'claude-fable-5-2[1m]';
    expect(GorevOlusturParamsSemasi.safeParse({ calisanId: 'editor', prompt: 'x', model: fable }).success).toBe(true);
    const { kopru } = kur([...MODELLER, { deger: fable, ad: 'Fable', effortlar: ['low', 'medium', 'high', 'xhigh', 'max'] }]);
    const kutu = await calisanSec();
    await waitFor(() => expect(document.querySelector(`#cmp-model-listesi option[value="${fable}"]`)).not.toBeNull());
    fireEvent.change(kutu, { target: { value: fable } });
    expect(kutu.getAttribute('aria-invalid')).toBe('false');
    fireEvent.change(screen.getByRole('textbox', { name: 'Görev metni' }), { target: { value: 'özetle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'gorev.olustur')?.params).toMatchObject({ model: fable }));
  });

  it('yoklamadan sonra yazılan liste çalışan seçimi ya da Model odağıyla görünür (hesap.yokla çağrılmaz)', async () => {
    const { kopru } = kur();
    const kutu = await calisanSec();
    expect(kutu.getAttribute('list')).toBeNull();
    // Hesaplar ekranındaki yoklama listeyi DB'ye yazdı; Composer'a olay gelmez.
    kopru.isleyiciler['calisan.liste'] = () => ({
      calisanlar: [editor], hesaplar: [{ id: 'cl', takmaAd: 'Claude', saglayici: 'claude', modeller: MODELLER }],
    });
    fireEvent.focus(kutu);
    await waitFor(() => expect(kutu.getAttribute('list')).toBe('cmp-model-listesi'));
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.yokla')).toBe(false);
  });

  it('önce seçilen düzey sonradan desteklenmez olursa varsayılana döner ve gönderilmez', async () => {
    const { kopru } = kur(MODELLER);
    const kutu = await calisanSec();
    const dusunme = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Düşünme' });
    fireEvent.change(dusunme, { target: { value: 'max' } });
    expect(dusunme.value).toBe('max');
    fireEvent.change(kutu, { target: { value: 'haiku' } });
    await waitFor(() => expect(dusunme.value).toBe(''));
    fireEvent.change(screen.getByRole('textbox', { name: 'Görev metni' }), { target: { value: 'özetle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'gorev.olustur')).toBeTruthy());
    expect(kopru.cagrilar.find((c) => c.method === 'gorev.olustur')?.params).not.toHaveProperty('effort');
  });

  it('calisanModelleri çalışanın hesabını eşler; bilinmeyen çalışan ya da boş liste null', () => {
    const kadro = { calisanlar: [editor], hesaplar: [{ id: 'cl', takmaAd: 'C', saglayici: 'claude' as const, modeller: [...MODELLER].map((m) => ({ ...m, effortlar: [...m.effortlar] })) }] };
    expect(calisanModelleri(kadro, 'editor')?.map((m) => m.deger)).toEqual(['opus', 'haiku']);
    expect(calisanModelleri(kadro, 'yok')).toBeNull();
    expect(calisanModelleri({ ...kadro, hesaplar: [{ id: 'cl', takmaAd: 'C', saglayici: 'claude', modeller: [] }] }, 'editor')).toBeNull();
    expect(calisanModelleri(null, 'editor')).toBeNull();
  });
});
