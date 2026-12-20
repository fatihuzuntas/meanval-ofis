// @vitest-environment jsdom
// SecimCipi / Composer ve GorevKime: GM yeni_proje önerisi, onay kartı, onaylama/ret/kişisel konu ve değiştir.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { YeniProjeOnayKarti } from '../../src/renderer/sekmeler/terminal/YeniProjeOnayKarti.js';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { GorevKime } from '../../src/renderer/sekmeler/GmPlanKarti.js';
import type { TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, sahteKopru, type Isleyici, type SahteKopru } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

afterEach(cleanup);

const TERM = '33333333-3333-4333-8333-333333333333';
const OTURUM = '44444444-4444-4444-8444-444444444444';
const ONAY = '55555555-5555-4555-8555-555555555555';
const HASH = 'abcdefghijklmnop123456';
const KLASOR = '/Users/ornek/Documents/Projelerim/pazar-taramasi';
const MEVCUT_PROJE = {
  id: 'site', ad: 'Site', kurumId: 'meanval', durum: 'aktif', yerel: true, repo: null, hassas: false,
  geciciBitis: null, gitYok: false, sonCommit: null,
};

const cagrilar = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params);

function yeniSecim(klasorBosDegil = false): Isleyici {
  return (p) => {
    const pr = p as { projeId?: string };
    if (pr.projeId === 'site') {
      return {
        hedef: { tur: 'proje', projeId: 'site', ad: 'Site' }, hesapId: 'claude-is', hesapAd: 'İş',
        saglayici: 'claude', hassasiyet: 'is', guven: 'acik',
      };
    }
    return {
      hedef: {
        tur: 'yeni_proje', id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
        klasorYolu: KLASOR, klasorVar: klasorBosDegil, klasorBosDegil,
      },
      hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'gm',
      gerekce: 'Kayıtlı projelere ait olmayan yeni girişim',
    };
  };
}

function composerKur(klasorBosDegil = false, karar?: Isleyici) {
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
    'proje.pano': () => ({ gizli: false, projeler: [MEVCUT_PROJE], kurumlar: [], ipuclari: [] }),
    'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
    'terminal.secim': yeniSecim(klasorBosDegil),
    'proje.yeniOner': () => ({
      onayId: ONAY, hash: HASH, id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
      klasorYolu: KLASOR, klasorVar: klasorBosDegil, klasorBosDegil,
      ofisYamlFarki: `+ projeler:\n+   pazar-taramasi:\n+     kurum: meanval\n+     yol: ${KLASOR}`,
    }),
    'proje.yeniKarar': karar ?? ((p) => {
      const pr = p as { karar: 'onayla' | 'reddet'; kisiselKonuAc?: boolean };
      if (pr.karar === 'onayla') {
        return {
          durum: 'onaylandi', onayId: ONAY, projeId: 'pazar-taramasi', klasorYolu: KLASOR,
          terminal: { termId: TERM, sessionId: OTURUM, yeni: true, hedef: { tur: 'proje', projeId: 'pazar-taramasi', ad: 'Pazar Taraması' } },
        };
      }
      return {
        durum: 'reddedildi', onayId: ONAY,
        ...(pr.kisiselKonuAc ? { terminal: { termId: TERM, sessionId: OTURUM, yeni: true, hedef: { tur: 'kisisel', konu: 'pazar-taramasi' } } } : {}),
      };
    }),
    'terminal.isVer': (p) => {
      const pr = p as { projeId?: string; kisiselKonu?: string };
      const hedef = pr.projeId ? { tur: 'proje' as const, projeId: pr.projeId, ad: 'Site' } : { tur: 'kisisel' as const, konu: pr.kisiselKonu ?? 'genel' };
      return { termId: TERM, sessionId: OTURUM, yeni: true, hedef };
    },
  });
  const acilan: TerminalSekmesi[] = [];
  const g = ofisIle(createElement(Composer, { istek: null, onTerminal: (s: TerminalSekmesi) => acilan.push(s) }), { kopru, kayitModu: false });
  return { kopru, acilan, unmount: g.unmount };
}

async function kartAc(soru = 'pazar taraması yap') {
  fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: soru } });
  fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('button', { name: 'Projeyi oluştur ve aç' }));
  await screen.findByRole('region', { name: 'Yeni proje onayı' });
}

const TERMINALSIZ: Isleyici = () => ({
  durum: 'onaylandi', onayId: ONAY, projeId: 'pazar-taramasi', klasorYolu: KLASOR, terminalHatasi: 'pty açılamadı',
});

describe('SecimCipi: yeni_proje önerisi', () => {
  it('çip "Yeni proje: <ad> · <klasör>" gösterir; "Projeyi oluştur ve aç" onay kartını açar ve onayda terminal açılır', async () => {
    const { kopru, acilan } = composerKur(true);
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'pazar taraması yap' } });
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });

    expect(await screen.findByText(`Yeni proje: Pazar Taraması · ${KLASOR}`)).toBeTruthy();
    expect(screen.getByText('Klasör var, içine açılacak')).toBeTruthy();
    expect(cagrilar(kopru, 'proje.yeniOner')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Projeyi oluştur ve aç' }));
    expect(await screen.findByRole('region', { name: 'Yeni proje onayı' })).toBeTruthy();
    expect(screen.getByText(/\+ pazar-taramasi:/)).toBeTruthy();
    expect(cagrilar(kopru, 'proje.yeniOner')).toEqual([
      { id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval', soru: 'pazar taraması yap', hesapId: 'claude-is' },
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Onayla ve oluştur' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'proje.yeniKarar')).toEqual([{ onayId: ONAY, karar: 'onayla', hash: HASH }]);
    expect(acilan[0]?.hedef).toEqual({ tur: 'proje', projeId: 'pazar-taramasi', ad: 'Pazar Taraması' });
    expect((screen.getByLabelText('Görev metni') as HTMLTextAreaElement).value).toBe('');
  });

  it('"Kişisel konu olarak aç" proje oluşturmadan doğrudan kişisel terminali açar', async () => {
    const { kopru, acilan } = composerKur(false);
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'pazar taraması yap' } });
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });

    await screen.findByRole('button', { name: 'Kişisel konu olarak aç' });
    fireEvent.click(screen.getByRole('button', { name: 'Kişisel konu olarak aç' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'proje.yeniOner')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.isVer')).toEqual([{ soru: 'pazar taraması yap', kisiselKonu: 'pazar-taramasi', hesapId: 'claude-is' }]);
    expect(acilan[0]?.hedef).toEqual({ tur: 'kisisel', konu: 'pazar-taramasi' });
  });

  it('onay kartında Reddet kartı kapatır ve "değiştir" ile mevcut proje seçimi çalışmaya devam eder', async () => {
    const { kopru, acilan } = composerKur(false);
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'pazar taraması yap' } });
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Projeyi oluştur ve aç' }));
    await screen.findByRole('region', { name: 'Yeni proje onayı' });

    fireEvent.click(screen.getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Yeni proje onayı' })).toBeNull());
    expect(cagrilar(kopru, 'proje.yeniKarar')).toEqual([{ onayId: ONAY, karar: 'reddet' }]);
    expect(acilan).toHaveLength(0);

    // "değiştir" ile kayıtlı proje seçilip açılabilir.
    fireEvent.click(screen.getByRole('button', { name: 'değiştir' }));
    await screen.findByRole('option', { name: 'Site' });
    fireEvent.change(screen.getByLabelText('Terminal hedefi seç'), { target: { value: 'site' } });
    await waitFor(() => expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(2));
    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(acilan[0]?.hedef).toEqual({ tur: 'proje', projeId: 'site', ad: 'Site' });
  });

  it('GorevKime yeni_proje önerisinde aynı onay akışıyla projeyi oluşturup terminali açar', async () => {
    const kopru = sahteKopru({
      'sahne.yerlesim': () => ({
        kayitModu: false, observedAt: 1, calisiyor: [],
        girdi: { kurumlar: [{ id: 'meanval', ad: 'Meanval' }], odalar: [], calisanlar: [], projeler: [] },
      }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
      'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
      'terminal.secim': yeniSecim(false),
      'proje.yeniOner': () => ({
        onayId: ONAY, hash: HASH, id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
        klasorYolu: KLASOR, klasorVar: false, klasorBosDegil: false, ofisYamlFarki: '+ projeler:\n+   pazar-taramasi:',
      }),
      'proje.yeniKarar': () => ({
        durum: 'onaylandi', onayId: ONAY, projeId: 'pazar-taramasi', klasorYolu: KLASOR,
        terminal: { termId: TERM, sessionId: OTURUM, yeni: true, hedef: { tur: 'proje', projeId: 'pazar-taramasi', ad: 'Pazar Taraması' } },
      }),
    });
    const acilan: TerminalSekmesi[] = [];
    ofisIle(createElement(GorevKime, { onPlan: () => undefined, onTerminal: (s: TerminalSekmesi) => acilan.push(s) }), { kopru, kayitModu: false });

    fireEvent.change(screen.getByLabelText('Görev metni (zorunlu)'), { target: { value: 'pazar taraması yap' } });
    fireEvent.click(screen.getByRole('button', { name: 'Terminalde ver' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Projeyi oluştur ve aç' }));
    await screen.findByRole('region', { name: 'Yeni proje onayı' });
    fireEvent.click(screen.getByRole('button', { name: 'Onayla ve oluştur' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(acilan[0]?.hedef).toEqual({ tur: 'proje', projeId: 'pazar-taramasi', ad: 'Pazar Taraması' });
  });

  it('onaylandi ama terminal yoksa: uyarı gösterilir, hedef kayıtlı projeye döner, ikinci Enter o projede seçer', async () => {
    const { kopru, acilan } = composerKur(false, TERMINALSIZ);
    await kartAc();
    fireEvent.click(screen.getByRole('button', { name: 'Onayla ve oluştur' }));

    expect(await screen.findByText('Proje oluşturuldu, terminal açılamadı: pty açılamadı')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Yeni proje onayı' })).toBeNull();
    expect(screen.getByText('Pazar Taraması')).toBeTruthy();
    expect(acilan).toHaveLength(0);
    expect((screen.getByLabelText('Görev metni') as HTMLTextAreaElement).value).toBe('pazar taraması yap');

    fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });
    await waitFor(() => expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(2));
    expect(cagrilar(kopru, 'terminal.secim')[1]).toMatchObject({ projeId: 'pazar-taramasi', hesapId: 'claude-is' });
  });

  it('kart açıkken metin değişince bekleyen onay reddedilir', async () => {
    const { kopru } = composerKur(false);
    await kartAc();
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'başka iş' } });
    await waitFor(() => expect(cagrilar(kopru, 'proje.yeniKarar')).toEqual([{ onayId: ONAY, karar: 'reddet' }]));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Yeni proje onayı' })).toBeNull());
  });

  it('onaylanmış karttan sonra metin değişimi ek reddet göndermez', async () => {
    const { kopru, acilan } = composerKur(false);
    await kartAc();
    fireEvent.click(screen.getByRole('button', { name: 'Onayla ve oluştur' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'yeni' } });
    expect(cagrilar(kopru, 'proje.yeniKarar')).toHaveLength(1);
  });

  it('bileşen sökülünce açık onay reddedilir', async () => {
    const { kopru, unmount } = composerKur(false);
    await kartAc();
    unmount();
    await waitFor(() => expect(cagrilar(kopru, 'proje.yeniKarar')).toEqual([{ onayId: ONAY, karar: 'reddet' }]));
  });

  it('GorevKime: terminalsiz onay uyarı verir; sökümde bekleyen onay reddedilir', async () => {
    const kopru = sahteKopru({
      'sahne.yerlesim': () => ({
        kayitModu: false, observedAt: 1, calisiyor: [],
        girdi: { kurumlar: [{ id: 'meanval', ad: 'Meanval' }], odalar: [], calisanlar: [], projeler: [] },
      }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
      'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
      'terminal.secim': yeniSecim(false),
      'proje.yeniOner': () => ({
        onayId: ONAY, hash: HASH, id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
        klasorYolu: KLASOR, klasorVar: false, klasorBosDegil: false, ofisYamlFarki: '+ projeler:',
      }),
      'proje.yeniKarar': (p) => ((p as { karar: string }).karar === 'onayla' ? TERMINALSIZ(p) : { durum: 'reddedildi', onayId: ONAY }),
    });
    const g = ofisIle(createElement(GorevKime, { onPlan: () => undefined, onTerminal: () => undefined }), { kopru, kayitModu: false });
    const ac = async () => {
      fireEvent.change(screen.getByLabelText('Görev metni (zorunlu)'), { target: { value: 'pazar taraması yap' } });
      fireEvent.click(screen.getByRole('button', { name: 'Terminalde ver' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Projeyi oluştur ve aç' }));
      await screen.findByRole('region', { name: 'Yeni proje onayı' });
    };
    await ac();
    fireEvent.click(screen.getByRole('button', { name: 'Onayla ve oluştur' }));
    expect(await screen.findByText('Proje oluşturuldu, terminal açılamadı: pty açılamadı')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Yeni proje onayı' })).toBeNull();
    expect(cagrilar(kopru, 'proje.yeniKarar')).toHaveLength(1);

    await ac();
    g.unmount();
    await waitFor(() => expect(cagrilar(kopru, 'proje.yeniKarar')[1]).toEqual({ onayId: ONAY, karar: 'reddet' }));
  });
});

describe('YeniProjeOnayKarti: kayıt modu', () => {
  it('Onayla ve Kişisel konu devre dışı, Reddet etkin kalır', () => {
    const onizleme = {
      onayId: ONAY, hash: HASH, id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
      klasorYolu: KLASOR, klasorVar: false, klasorBosDegil: false, ofisYamlFarki: '+ projeler:',
    };
    const oz = { onizleme, mesgul: false, onOnayla: () => undefined, onKisiselAc: () => undefined, onReddet: () => undefined };
    render(createElement(YeniProjeOnayKarti, { ...oz, kayitModu: true }));
    expect((screen.getByRole('button', { name: 'Onayla ve oluştur' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Kişisel konu olarak aç' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Reddet' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
