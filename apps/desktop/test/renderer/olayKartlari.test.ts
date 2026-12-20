// @vitest-environment jsdom
// M13 olay satırları: telegram.komut ve worktree.hazir Canlı akışta okunur satır olur; sır/argv yok, kayıt modunda adsız.
import { act, cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { akisSatirlari } from '../../src/renderer/sekmeler/canli/canliDurum.js';
import { CanliAkis } from '../../src/renderer/sekmeler/CanliAkis.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const WT = { runId: 'r1', dal: 'ofis/kosu-r1', degisenDosya: 3, yeniCommit: 1, sonuc: 'tamam', argv: ['gizli'] };

function kayitli(id: number, type: string, ek: Record<string, unknown>): KayitliOlay {
  return { id, ts: id, type, ...ek } as unknown as KayitliOlay;
}

it('Canlı akış uzak izin yanıtını gösterir', async () => {
  const kopru = sahteKopru({ 'calistir.uzaktanListe': () => ({ istekler: [] }) });
  const { olaylar } = ofisIle(createElement(CanliAkis), { kopru });
  act(() => {
    olaylar.ekle(olay('permission_resolved', { reqId: 'yerel', izin: false }));
    olaylar.ekle(olay('permission_resolved', { reqId: 'uzak', izin: false, uzak: true }));
  });
  expect(await screen.findByText("claude.ai'de cevaplandı")).toBeTruthy();
  expect(screen.getAllByText('permission_resolved')).toHaveLength(1);
});

describe('telegram.komut ve worktree.hazir satırları', () => {
  it('genel olay satırına düşer; argv ve ham alanlar metne girmez', () => {
    const [w, t] = akisSatirlari([
      kayitli(1, 'telegram.komut', { komut: 'calistir', projeId: 'selvi-web', durum: 'baslatildi', argv: ['--sir'] }),
      kayitli(2, 'worktree.hazir', WT),
    ]);
    expect(t?.metin).toBe('Telefon komutu: calistir · baslatildi · selvi-web');
    expect(t?.metin).not.toMatch(/sir/);
    expect(w?.metin).toBe('Worktree hazır: 3 değişen dosya, 1 yeni commit · tamam · dal ofis/kosu-r1');
    expect(w?.metin).not.toMatch(/gizli/);
    expect(w?.adsiz).toBe('Worktree hazır: 3 değişen dosya, 1 yeni commit · tamam');
  });

  it('eksik alanlar atlanır, soru işareti çıkmaz', () => {
    const [w] = akisSatirlari([kayitli(1, 'worktree.hazir', { runId: 'r1', degisenDosya: null, yeniCommit: null })]);
    expect(w?.metin).toBe('Worktree hazır');
  });

  it('host kayıt modu süzgecinden geçmiş biçim okunur kalır', () => {
    // Host yalnız runId (worktree) ve projeId + durum (telegram) bırakır.
    const [w, t] = akisSatirlari([
      kayitli(1, 'telegram.komut', { projeId: 'proje-1', durum: 'baslatildi' }),
      kayitli(2, 'worktree.hazir', { runId: 'r1' }),
    ]);
    expect(t?.adsiz).toBe('Telefon komutu: baslatildi');
    expect(w?.adsiz).toBe('Worktree hazır');
    expect(`${t?.adsiz}${w?.adsiz}`).not.toContain('?');
  });

  it('Canlı akışta görünür; kayıt modunda proje ve dal adı yok', async () => {
    const kopru = sahteKopru({ 'calistir.uzaktanListe': () => ({ istekler: [] }) });
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru, kayitModu: true });
    act(() => {
      olaylar.ekle(olay('telegram.komut', { komut: 'calistir', projeId: 'selvi-web', durum: 'baslatildi' }));
      olaylar.ekle(olay('worktree.hazir', WT));
    });
    expect(await screen.findByText('Telefon komutu: calistir · baslatildi')).toBeTruthy();
    expect(screen.getByText('Worktree hazır: 3 değişen dosya, 1 yeni commit · tamam')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/selvi-web|ofis\/kosu/);
  });

  it('kayıt modunda host süzgeçli olay (yalnız runId) soru işaretsiz görünür', async () => {
    const kopru = sahteKopru({ 'calistir.uzaktanListe': () => ({ istekler: [] }) });
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru, kayitModu: true });
    act(() => {
      olaylar.ekle(olay('telegram.komut', { projeId: 'p1', durum: 'baslatildi' }));
      olaylar.ekle(olay('worktree.hazir', { runId: 'r1' }));
    });
    expect(await screen.findByText('Telefon komutu: baslatildi')).toBeTruthy();
    expect(screen.getByText('Worktree hazır')).toBeTruthy();
    expect(document.body.textContent).not.toContain('?');
  });

  it('normal modda proje ve dal görünür', async () => {
    const kopru = sahteKopru({ 'calistir.uzaktanListe': () => ({ istekler: [] }) });
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru });
    act(() => { olaylar.ekle(olay('worktree.hazir', WT)); });
    expect(await screen.findByText(/dal ofis\/kosu-r1/)).toBeTruthy();
  });
});
