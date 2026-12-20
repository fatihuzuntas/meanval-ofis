// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Hesaplar } from '../../src/renderer/sekmeler/Hesaplar.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ZAMAN = 1_800_000_000_000;
const GOZLEM = { observedAt: ZAMAN, confidence: 'verified', stale: false } as const;

function kota(hesapId: string, saglayici: 'claude' | 'codex' | 'agy', hesapEtiketi: string | null = null) {
  return { ...GOZLEM, source: 'yokla' as const, hesapId, hesapEtiketi, saglayici, saglik: 'hazir' as const, limitBitis: null, pencereler: [] };
}
function simdi(quotas: unknown[]) {
  return {
    observedAt: ZAMAN, eventCursor: 0, employees: [], applications: [], sessions: [], deployments: [],
    quotas, kurumKullanimi: [], bekleyenOnay: 0,
  };
}
const HESAPLAR = [
  kota('claude-ana', 'claude'), kota('claude-ek1', 'claude'), kota('codex-ana', 'codex'), kota('agy-ana', 'agy'),
];
const kayit = (hesapId: string, saglayici: string, etiket: string | null, ek: object = {}) => (
  { hesapId, saglayici, etiket, varsayilan: false, yonetilen: false, baglanti: null, ...ek }
);
const LISTE = {
  hesaplar: [
    kayit('claude-ana', 'claude', 'kullanici@atlas', { varsayilan: true }),
    kayit('claude-ek1', 'claude', null, { yonetilen: true }),
    kayit('codex-ana', 'codex', null, { varsayilan: true }),
    kayit('agy-ana', 'agy', null, { varsayilan: true }),
  ],
};
const kadro = () => ({
  kayitModu: false, observedAt: ZAMAN, calisiyor: [],
  girdi: { kurumlar: [], odalar: [], calisanlar: [{ id: 'editor', oda: 'yazi', tur: 'rol' }], projeler: [] },
});
const yoluYok = new Set(['hesap.yokla', 'hesap.baglantiTest', 'hesap.etiketDuzenle']);

describe('Hesaplar düzeni: logolu süzgeç ve sağlayıcı grupları', () => {
  it('Tümü: gruplar Claude, Codex, Antigravity sırasında ve logolu', async () => {
    const kopru = sahteKopru({ 'sahne.yerlesim': kadro, 'simdi.durum': () => simdi(HESAPLAR), 'hesap.liste': () => LISTE });
    const { container } = ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
    await screen.findByRole('heading', { level: 4, name: 'claude-ek1 · claude' });
    const basliklar = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent ?? '');
    const sira = ['Claude', 'Codex', 'Antigravity'].map((ad) => basliklar.findIndex((t) => t.includes(ad)));
    expect(sira.every((i) => i >= 0)).toBe(true);
    expect([...sira].sort((a, b) => a - b)).toEqual(sira);
    const claude = screen.getByRole('region', { name: /Claude/ });
    expect(within(claude).getAllByRole('listitem')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: /Codex/ })).getAllByRole('listitem')).toHaveLength(1);
    expect(container.querySelectorAll('section svg[data-saglayici="claude"]').length).toBeGreaterThanOrEqual(3);
    expect(container.querySelectorAll('svg[data-saglayici="codex"]').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('svg[data-saglayici="agy"]').length).toBeGreaterThan(0);
  });

  it('süzgeç düğmesi yalnız o sağlayıcının hesaplarını gösterir ve Tümü\'ne dönülür', async () => {
    const kopru = sahteKopru({ 'sahne.yerlesim': kadro, 'simdi.durum': () => simdi(HESAPLAR), 'hesap.liste': () => LISTE });
    ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
    await screen.findByRole('heading', { level: 4, name: 'claude-ek1 · claude' });
    const claude = screen.getByRole('button', { name: 'Claude hesapları (2)' });
    fireEvent.click(claude);
    expect(claude.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Tüm hesaplar (4)' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('heading', { level: 4, name: 'codex-ana · codex' })).toBeNull();
    expect(screen.getByRole('heading', { level: 4, name: 'claude-ek1 · claude' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tüm hesaplar (4)' }));
    expect(screen.getByRole('heading', { level: 4, name: 'codex-ana · codex' })).toBeTruthy();
  });

  it('hesabı olmayan sağlayıcı seçilince boş durum yazar', async () => {
    // Kartlar kota ∪ liste birleşimidir: iki kaynakta da yalnız Claude hesabı var.
    const kopru = sahteKopru({
      'sahne.yerlesim': kadro, 'simdi.durum': () => simdi([HESAPLAR[0]]), 'hesap.liste': () => ({ hesaplar: [LISTE.hesaplar[0]] }),
    });
    ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
    await screen.findByRole('heading', { level: 4, name: 'kullanici@atlas · claude' });
    fireEvent.click(screen.getByRole('button', { name: 'Codex hesapları (0)' }));
    expect(screen.getByText('Bu sağlayıcıda kayıtlı hesap yok.')).toBeTruthy();
  });

  it('hesap.liste etiketi (@ içerse de) başlıkta görünür; açılışta yalnız hesap.liste çağrılır', async () => {
    const kopru = sahteKopru({ 'sahne.yerlesim': kadro, 'simdi.durum': () => simdi(HESAPLAR), 'hesap.liste': () => LISTE });
    ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
    expect(await screen.findByRole('heading', { level: 4, name: 'kullanici@atlas · claude' })).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.liste')).toBe(true);
    expect(kopru.cagrilar.some((c) => yoluYok.has(c.method))).toBe(false);
  });

  it('kayıt modunda etiket ve kimlik sızmaz, liste çağrılmaz, eylem düğmeleri yoktur', async () => {
    const kopru = sahteKopru({
      'sahne.yerlesim': kadro,
      'simdi.durum': () => simdi([
        kota('Hesap 1', 'claude', 'Gizli Müşteri'), kota('Hesap 2', 'codex', 'gizli@ornek.com'),
      ]),
      'hesap.liste': () => LISTE,
    });
    const { container } = ofisIle(createElement(Hesaplar, { aktif: true }), { kopru, kayitModu: true });
    expect(await screen.findByRole('heading', { level: 4, name: 'Hesap 1 · claude' })).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.liste' || yoluYok.has(c.method))).toBe(false);
    const metin = container.textContent ?? '';
    expect(metin).not.toContain('Gizli Müşteri');
    expect(metin).not.toContain('gizli@ornek.com');
    expect(metin).not.toContain('claude-ana');
    const etiketler = [...container.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label') ?? '');
    expect(etiketler.join('|')).not.toMatch(/Gizli|gizli@|claude-ana/);
    expect(screen.queryByRole('button', { name: 'Etiketi düzenle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bağlantıyı test et' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.querySelectorAll('svg[data-saglayici="claude"]').length).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: /Codex/ })).toBeTruthy();
  });

  it('hesap.liste yokken kartlar ve süzgeç çalışır, uyarı çıkmaz, kaldırma düğmeleri görünür', async () => {
    const kopru = sahteKopru({ 'sahne.yerlesim': kadro, 'simdi.durum': () => simdi(HESAPLAR) });
    ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
    await screen.findByRole('heading', { level: 4, name: 'claude-ek1 · claude' });
    await waitFor(() => expect(screen.getByText('Etiket ve bağlantı bilgisi okunamadı.')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Kaydı kaldır' }).length).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Codex hesapları (1)' }));
    expect(screen.queryByRole('heading', { level: 4, name: 'claude-ek1 · claude' })).toBeNull();
  });
});
