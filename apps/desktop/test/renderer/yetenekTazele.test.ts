// @vitest-environment jsdom
// Tur4 bulgu 4: ekran açılışı `tazele: true` gönderir (24 saatlik sıfır token yoklama); hücrede kaynak satırı,
// "Test edilmedi" metni; elle yoklamada süre aşımı ve sağlayıcı hataları görünür.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { KimNeYapabilir } from '../../src/renderer/sekmeler/KimNeYapabilir.js';
import { yoklamaNotlari } from '../../src/renderer/sekmeler/yetenek/yetenekGosterim.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const hucre = (ek: Record<string, unknown>) => ({
  saglayici: 'agy', durum: 'bilinmiyor', kanit: 'tahmin', tohumKanit: null, gozlemZamani: 1_700_000_000_000,
  kaynak: 'zaman_asimi', gerekce: 'Test edilmedi: yoklama süre sınırını aştı; yeniden yokla.', ...ek,
});
const liste = () => ({
  satirlar: [{
    id: 'web_arama', ad: 'Web arama', durum: 'bilinmiyor', hucreler: [hucre({}), hucre({ saglayici: 'claude', kaynak: 'belge', kanit: 'yardim_dokuman' })],
    rota: ['agy'], dogrudanUretimYok: false, gorevBaslatilabilir: false, gerekce: 'Test edilmedi.', elleDevam: null,
  }],
  mcp: [], sonYoklama: 1_700_000_000_000,
});

describe('Kim ne yapabilir: tazele ve kaynak', () => {
  it('açılışta tazele:true ister; hücrede kaynak ve "Test edilmedi" görünür', async () => {
    const kopru = sahteKopru({ 'yetenek.liste': liste });
    ofisIle(createElement(KimNeYapabilir, { aktif: true, onGorevVer: () => undefined }), { kopru });
    const satir = (await screen.findByText('Web arama')).closest('tr') as HTMLElement;
    expect(kopru.cagrilar.find((c) => c.method === 'yetenek.liste')?.params).toEqual({ tazele: true });
    expect(within(satir).getAllByText('Test edilmedi').length).toBeGreaterThan(0);
    expect(within(satir).getByText('Kaynak: Zaman aşımı')).toBeTruthy();
    expect(within(satir).getByText('Kaynak: Belge (test edilmedi)')).toBeTruthy();
  });

  it('elle yoklama süre aşımını ve sağlayıcı hatalarını gösterir', async () => {
    const kopru = sahteKopru({
      'yetenek.liste': liste,
      'yetenek.yokla': () => ({
        yoklananSaglayicilar: ['agy'], probeSayisi: 4, degisen: 0, promptGonderilmedi: true, durumlar: {},
        zamanAsimi: true, hatalar: [{ saglayici: 'agy', mesaj: 'agy --help başarısız (çıkış kodu 1).' }],
      }),
    });
    ofisIle(createElement(KimNeYapabilir, { aktif: true, onGorevVer: () => undefined }), { kopru });
    await screen.findByText('Web arama');
    fireEvent.click(screen.getByRole('button', { name: /Yokla/ }));
    const notlar = await screen.findByRole('status', { name: 'Yoklama notları' });
    expect(within(notlar).getByText(/süre sınırını aştı/)).toBeTruthy();
    expect(within(notlar).getByText('agy: agy --help başarısız (çıkış kodu 1).')).toBeTruthy();
  });

  it('yoklamaNotlari: hata yoksa boş', () => {
    expect(yoklamaNotlari({ yoklananSaglayicilar: ['codex'], probeSayisi: 1, degisen: 0, promptGonderilmedi: true, durumlar: {} })).toEqual([]);
  });
});

describe('Composer', () => {
  it('yetenek listesini tazele:true ile ister (görev kapısı aynı kaydı kullanır)', async () => {
    const kopru = sahteKopru({
      'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
    });
    ofisIle(createElement(Composer, { istek: null }), { kopru });
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'yetenek.liste')?.params).toEqual({ tazele: true }));
  });
});
