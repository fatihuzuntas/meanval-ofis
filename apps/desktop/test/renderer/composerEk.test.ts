// @vitest-environment jsdom
// Composer görsel ekleri: yapıştır, sürükle-bırak, doğrulama, parçalı yükleme, gönderim kilidi, kayıt modu.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { ofisIle, sahteKopru, type Isleyici } from './yardimci.js';

const PNG = 'image/png';
const dosya = (ad: string, bayt: number, tur = PNG) => new File([new Uint8Array(bayt)], ad, { type: tur });

let iptalEdilen: string[] = [];
beforeEach(() => {
  iptalEdilen = [];
  let n = 0;
  URL.createObjectURL = () => `blob:sahte/${++n}`;
  URL.revokeObjectURL = (u: string) => { iptalEdilen.push(u); };
});
afterEach(cleanup);

function kur(ek: Isleyici, kayitModu = false) {
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
    'gm.planla': () => ({ tur: 'gorev', gorevId: 'g1', kaynak: 'yetenek', durum: 'suruyor', ozet: null, adimlar: [], routerCagrisi: 0 }),
    'ek.yukle': ek,
  });
  ofisIle(createElement(Composer, { istek: null }), { kopru, kayitModu });
  return kopru;
}
const hizli: Isleyici = (p) => {
  const q = p as { ekId: string; sira: number; toplam: number };
  return { ekId: q.ekId, sonrakiSira: q.sira + 1, tamamlandi: q.sira + 1 === q.toplam };
};
const yukleCagrilari = (k: ReturnType<typeof kur>) => k.cagrilar.filter((c) => c.method === 'ek.yukle').map((c) => c.params as { sira: number; toplam: number });
const yapistir = (f: File[]) => fireEvent.paste(screen.getByLabelText('Görev metni'), {
  clipboardData: { items: f.map((x) => ({ kind: 'file', type: x.type, getAsFile: () => x })) },
});

describe('Composer görsel ekleri', () => {
  it('yapıştırma çip ekler ve >512 KiB dosyayı 2+ parçada yükler', async () => {
    const k = kur(hizli);
    yapistir([dosya('buyuk.png', 512 * 1024 + 10)]);
    expect(screen.getByText('buyuk.png')).toBeTruthy();
    expect(screen.getByText(/redakte edilemez/)).toBeTruthy();
    await waitFor(() => expect(yukleCagrilari(k)).toHaveLength(2));
    expect(yukleCagrilari(k).map((p) => [p.sira, p.toplam])).toEqual([[0, 2], [1, 2]]);
    expect(document.querySelector('.ek-kucuk')?.getAttribute('src')).toBe('blob:sahte/1');
  });

  it('sürükle-bırak çalışır ve vurgu gösterir', async () => {
    const k = kur(hizli);
    const kutu = screen.getByRole('region', { name: 'Görev ver' });
    const dt = { types: ['Files'], files: [dosya('s.png', 100)], dropEffect: '' };
    fireEvent.dragEnter(kutu, { dataTransfer: dt });
    expect(kutu.className).toContain('ek-surukle');
    fireEvent.drop(kutu, { dataTransfer: dt });
    expect(kutu.className).not.toContain('ek-surukle');
    await waitFor(() => expect(yukleCagrilari(k)).toHaveLength(1));
    expect(screen.getByText('s.png')).toBeTruthy();
  });

  it('düğmeyle dosya seçilir', async () => {
    const k = kur(hizli);
    expect(screen.getByRole('button', { name: 'Görsel ekle' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Görsel dosyası seç'), { target: { files: [dosya('d.png', 50)] } });
    await waitFor(() => expect(yukleCagrilari(k)).toHaveLength(1));
  });

  it('geçersiz tür, boyut ve adet mesajla reddedilir', async () => {
    const k = kur(hizli);
    fireEvent.change(screen.getByLabelText('Görsel dosyası seç'), { target: { files: [dosya('a.pdf', 10, 'application/pdf')] } });
    expect((await screen.findByRole('alert')).textContent).toMatch(/yalnız PNG, JPEG, WebP veya GIF/);
    yapistir([dosya('dev.png', 8 * 1024 * 1024 + 1)]);
    expect((await screen.findByRole('alert')).textContent).toMatch(/en fazla 8\.0 MB/);
    yapistir(Array.from({ length: 7 }, (_, i) => dosya(`g${i}.png`, 10)));
    expect((await screen.findByRole('alert')).textContent).toMatch(/En fazla 6 görsel/);
    await waitFor(() => expect(yukleCagrilari(k)).toHaveLength(6));
    expect(screen.queryByText('g6.png')).toBeNull();
  });

  it('çip kaldırılır ve önizleme adresi bırakılır', async () => {
    kur(hizli);
    yapistir([dosya('x.png', 10)]);
    await screen.findByText('x.png');
    fireEvent.click(screen.getByRole('button', { name: 'x.png görselini kaldır' }));
    expect(screen.queryByText('x.png')).toBeNull();
    expect(iptalEdilen).toEqual(['blob:sahte/1']);
  });

  it('yükleme sürerken gönderim kapalı, bitince ekler gider ve çipler temizlenir', async () => {
    let bitir: () => void = () => undefined;
    const bekle = new Promise<void>((r) => { bitir = r; });
    const k = kur(async (p) => { await bekle; return hizli(p); });
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'bir iş' } });
    yapistir([dosya('y.png', 10)]);
    await screen.findByText('y.png');
    const dugme = screen.getByRole('button', { name: 'Görevi ver' }) as HTMLButtonElement;
    expect(dugme.disabled).toBe(true);
    await act(async () => { bitir(); await bekle; });
    await waitFor(() => expect(dugme.disabled).toBe(false));
    fireEvent.click(dugme);
    await screen.findByText('Görev verildi.');
    const ekId = yukleCagrilari(k).length > 0 ? (k.cagrilar.find((c) => c.method === 'ek.yukle')?.params as { ekId: string }).ekId : '';
    expect(k.cagrilar.find((c) => c.method === 'gm.planla')?.params).toMatchObject({ ekler: [ekId] });
    expect(screen.queryByText('y.png')).toBeNull();
  });

  it('terminal açıkken ekli iş terminal.isVer ile ekler kimlikleriyle gider; gm.planla çağrılmaz', async () => {
    const T = '33333333-3333-4333-8333-333333333333';
    const S = '44444444-4444-4444-8444-444444444444';
    const hedef = { tur: 'proje', projeId: 'p1', ad: 'p1' };
    const kopru = sahteKopru({
      'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
      'ek.yukle': hizli,
      'terminal.secim': () => ({ hedef, hesapId: 'h1', hesapAd: 'H', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' }),
      'terminal.isVer': () => ({ termId: T, sessionId: S, yeni: true, hedef }),
    });
    const acilan: unknown[] = [];
    ofisIle(createElement(Composer, { istek: null, onTerminal: (x: unknown) => acilan.push(x) }), { kopru, kayitModu: false });
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'ekli iş' } });
    yapistir([dosya('e.png', 10)]);
    await screen.findByText('e.png');
    const dugme = screen.getByRole('button', { name: 'Terminalde aç' }) as HTMLButtonElement;
    await waitFor(() => expect(dugme.disabled).toBe(false));
    const ekId = (kopru.cagrilar.find((c) => c.method === 'ek.yukle')?.params as { ekId: string }).ekId;
    fireEvent.click(dugme);
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(kopru.cagrilar.find((c) => c.method === 'terminal.isVer')?.params).toMatchObject({ ekler: [ekId] });
    expect(kopru.cagrilar.some((c) => c.method === 'gm.planla' || c.method === 'gorev.olustur')).toBe(false);
  });

  it('yükleme hatası çipte görünür ve gönderimi kapatır', async () => {
    kur(() => { throw new Error('bozuk'); });
    yapistir([dosya('h.png', 10)]);
    await waitFor(() => expect(document.querySelector('[data-durum="hata"]')).not.toBeNull());
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'iş' } });
    expect((screen.getByRole('button', { name: 'Görevi ver' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('kayıt modunda düğme yok, yapıştırma/bırakma yok sayılır ve mesaj çıkar', () => {
    const k = kur(hizli, true);
    expect(screen.queryByRole('button', { name: 'Görsel ekle' })).toBeNull();
    yapistir([dosya('k.png', 10)]);
    expect(screen.getByRole('alert').textContent).toBe('Kayıt modunda görsel eklenemez.');
    fireEvent.drop(screen.getByRole('region', { name: 'Görev ver' }), { dataTransfer: { types: ['Files'], files: [dosya('k2.png', 10)] } });
    expect(document.querySelector('.ek-cip')).toBeNull();
    expect(yukleCagrilari(k)).toHaveLength(0);
    expect(vi.isMockFunction(URL.createObjectURL)).toBe(false);
  });
});
