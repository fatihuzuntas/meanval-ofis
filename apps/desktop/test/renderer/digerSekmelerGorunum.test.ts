// @vitest-environment jsdom
// Rutinler, Teslim ve Kim ne yapabilir: ortak durum rozeti/kart dili (ton + ikon + metin).
import { cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { KimNeYapabilir } from '../../src/renderer/sekmeler/KimNeYapabilir.js';
import { Rutinler } from '../../src/renderer/sekmeler/Rutinler.js';
import { Teslim } from '../../src/renderer/sekmeler/Teslim.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const temel = { calisanId: 'editor', her: 'gun', saat: '10:00', telafi: 'sor', sonraki: null } as const;

describe('Rutin kartı tonu', () => {
  it('etkin/bekleyen/kapalı için ton; başlık metni değişmez', async () => {
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [
        { ...temel, rutinId: 'etkinr', etkin: true, bekleyenZaman: null },
        { ...temel, rutinId: 'bekler', etkin: true, bekleyenZaman: 1_700_000_000_000 },
        { ...temel, rutinId: 'kapalir', etkin: false, bekleyenZaman: null, kapaliNedeni: 'ayarda_kapali' },
      ] }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const ton = async (ad: RegExp) => (await screen.findByText(ad)).closest('li')?.getAttribute('data-ton');
    expect(await ton(/etkinr · Etkin/)).toBe('iyi');
    expect(await ton(/bekler · Etkin/)).toBe('uyari');
    expect(await ton(/kapalir · Kapalı/)).toBe('durgun');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Teslim sayaçları ve rozetleri', () => {
  it('dört sayaç doğru sayıda; tablo rozetleri ton ve ikon taşır', async () => {
    const { olaylar } = ofisIle(createElement(Teslim), { kopru: sahteKopru() });
    const [a, b, c, d] = ['aaaaaaaa-1', 'bbbbbbbb-2', 'cccccccc-3', 'dddddddd-4'] as const;
    for (const id of [a, b, c, d]) olaylar.ekle(olay('notification.queued', { outboxId: id }));
    olaylar.ekle(olay('notification.sent', { outboxId: a }));
    olaylar.ekle(olay('notification.retry', { outboxId: b, sayi: 1, tur: 'zaman_asimi' }));
    olaylar.ekle(olay('notification.failed', { outboxId: c, sayi: 5, tur: 'ag_hatasi' }));
    const liste = await screen.findByRole('list', { name: 'Teslim özeti' });
    const sayaclar = within(liste).getAllByRole('listitem');
    expect(sayaclar).toHaveLength(4);
    for (const s of sayaclar) expect(s.querySelector('.t-sayac-sayi')?.textContent).toBe('1');
    const tablo = await screen.findByRole('table', { name: 'Bildirimler' });
    const beklenen: Record<string, string> = { Gönderildi: 'iyi', 'Teslim belirsiz': 'uyari', Başarısız: 'hata', Hazırlandı: 'durgun' };
    for (const [etiket, ton] of Object.entries(beklenen)) {
      const r = within(tablo).getByText(etiket);
      expect(r.getAttribute('data-ton')).toBe(ton);
      expect(r.querySelector('svg')).not.toBeNull();
    }
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Yetenek satırı rozetleri', () => {
  it('satır ve hücre rozeti ton eşlemesiyle', async () => {
    const satir = {
      id: 'kod', ad: 'Kod', durum: 'hazir', rota: ['codex'], dogrudanUretimYok: false, gorevBaslatilabilir: true, gerekce: 'Hazır.', elleDevam: null,
      hucreler: [{ saglayici: 'codex', durum: 'hazir', kanit: 'denendi', tohumKanit: 'tahmin', gozlemZamani: 1, gerekce: 'Yoklandı.' }],
    };
    const kopru = sahteKopru({ 'yetenek.liste': () => ({ satirlar: [satir], mcp: [], sonYoklama: 1 }) });
    ofisIle(createElement(KimNeYapabilir, { aktif: true, onGorevVer: () => undefined }), { kopru });
    const tablo = await screen.findByRole('table', { name: 'Yetenekler' });
    const hucre = tablo.querySelector('td[data-saglayici="codex"] .t-rozet');
    expect(hucre?.getAttribute('data-ton')).toBe('iyi');
    expect(hucre?.textContent).toBe('Çalışır');
    expect(tablo.querySelector('tr[data-yetenek="kod"] .t-rozet')?.getAttribute('data-ton')).toBe('iyi');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
