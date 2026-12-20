// @vitest-environment jsdom
// Soru kutusu → terminal: seçim→başlat sırası, GM önerisinde onay, elle işin SDK'ya düşmemesi; panel durum çubuğu ve kayıt perdesi; Görevler sürdür.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { Gecmis, useTerminalEylemleri } from '../../src/renderer/sekmeler/terminal/Gecmis.js';
import { TerminalPaneli, useTerminalSekmeleri, type TerminalSekmeleri, type TerminalSekmeleriEkle, type TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, SahteHata, sahteKopru, sahteYuzey, type Isleyici, type SahteKopru, type SahteYuzey } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

afterEach(cleanup);

const TERM = '33333333-3333-4333-8333-333333333333';
const OTURUM = '44444444-4444-4444-8444-444444444444';
const HEDEF = { tur: 'proje' as const, projeId: 'acmeSite', ad: 'acmeSite' };
const proje = {
  id: 'acmeSite', ad: 'acmeSite', kurumId: 'meanval', durum: 'aktif', yerel: true, repo: null, hassas: false,
  geciciBitis: null, gitYok: false, sonCommit: null,
};
const cagrilar = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params);
const yontemler = (k: SahteKopru) => k.cagrilar.map((c) => c.method).filter((m) => m.startsWith('terminal.'));

function composerKur(secim: Isleyici, kayitModu = false) {
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
    'proje.pano': () => ({ gizli: false, projeler: [proje], kurumlar: [], ipuclari: [] }),
    'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
    'gm.planla': () => ({ tur: 'gorev', gorevId: 'g1', kaynak: 'yetenek', durum: 'suruyor', ozet: null, adimlar: [], routerCagrisi: 0 }),
    'terminal.secim': secim,
    'terminal.isVer': () => ({ termId: TERM, sessionId: OTURUM, yeni: true, hedef: HEDEF, uzaktan: true }),
  });
  const acilan: TerminalSekmesi[] = [];
  ofisIle(createElement(Composer, { istek: null, onTerminal: (s: TerminalSekmesi) => acilan.push(s) }), { kopru, kayitModu });
  return { kopru, acilan };
}
const acikSecim: Isleyici = () => ({ hedef: HEDEF, hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' });
const gmSecim: Isleyici = () => ({
  hedef: HEDEF, hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'ozel', guven: 'gm', gerekce: 'Katalog işi',
});
const yaz = (metin: string) => fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: metin } });
const enter = (ek: Record<string, boolean> = {}) => fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter', ...ek });

describe('Composer → terminal', () => {
  it('Enter: önce terminal.secim, sonra terminal.isVer (başlık ilk satır ≤80); sekme açılır', async () => {
    const { kopru, acilan } = composerKur(acikSecim);
    const uzun = `${'k'.repeat(100)}\nikinci satır`;
    yaz(uzun);
    enter();
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(yontemler(kopru)).toEqual(['terminal.secim', 'terminal.isVer']);
    expect(cagrilar(kopru, 'terminal.secim')[0]).toEqual({ soru: uzun });
    const b = cagrilar(kopru, 'terminal.isVer')[0] as { projeId: string; hesapId: string; soru: string };
    expect(b.projeId).toBe('acmeSite');
    expect(b.hesapId).toBe('claude-is');
    expect(b.soru).toBe(uzun);
    expect(Array.from(acilan[0]?.baslik ?? '').length).toBeLessThanOrEqual(80);
    expect(acilan[0]).toMatchObject({ termId: TERM, sessionId: OTURUM, hesapId: 'claude-is', uzaktan: true });
    expect((screen.getByLabelText('Görev metni') as HTMLTextAreaElement).value).toBe('');
  });

  it('GM önerisi önce çipte görünür (gerekçe, Özel rozeti); ikinci Enter açar', async () => {
    const { kopru, acilan } = composerKur(gmSecim);
    yaz('katalog sorusu');
    enter();
    expect(await screen.findByText(/Genel müdür seçti: Katalog işi/)).toBeTruthy();
    expect(screen.getByText('Özel')).toBeTruthy();
    expect(screen.getByText(/· İş/)).toBeTruthy();
    expect(yontemler(kopru)).toEqual(['terminal.secim']);
    // Seçim eksikken Enter SDK'ya düşmez.
    expect(cagrilar(kopru, 'gm.planla')).toHaveLength(0);
    enter();
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(yontemler(kopru)).toEqual(['terminal.secim', 'terminal.isVer']);
  });

  it('GM önerisi soru değişince yenilenir; açık seçim korunur', async () => {
    const { kopru } = composerKur(gmSecim);
    yaz('ilk soru'); enter();
    await screen.findByText(/Genel müdür seçti/);
    yaz('başka soru'); enter();
    await waitFor(() => expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(2));
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(0);
    cleanup();
    const acik = composerKur(acikSecim);
    yaz('ilk soru');
    fireEvent.click(screen.getByRole('button', { name: 'değiştir' }));
    await screen.findByRole('option', { name: 'acmeSite' });
    fireEvent.change(screen.getByLabelText('Terminal hedefi seç'), { target: { value: 'acmeSite' } });
    await waitFor(() => expect(cagrilar(acik.kopru, 'terminal.secim')).toHaveLength(1));
    yaz('başka soru'); enter();
    await waitFor(() => expect(cagrilar(acik.kopru, 'terminal.isVer')).toHaveLength(1));
    expect(cagrilar(acik.kopru, 'terminal.secim')).toHaveLength(1);
  });

  it('elle proje seçimi sıfır token secim ile gider ve Enter doğrudan açar', async () => {
    const { kopru, acilan } = composerKur(acikSecim);
    yaz('soru');
    fireEvent.click(screen.getByRole('button', { name: 'değiştir' }));
    await screen.findByRole('option', { name: 'acmeSite' });
    fireEvent.change(screen.getByLabelText('Terminal hedefi seç'), { target: { value: 'acmeSite' } });
    await waitFor(() => expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.secim')[0]).toEqual({ soru: 'soru', projeId: 'acmeSite' });
    enter();
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(1);
  });

  it('host hatası (finans hedefi) Türkçe gösterilir, terminal açılmaz', async () => {
    const { kopru, acilan } = composerKur(() => {
      throw new SahteHata('hedef_gecersiz', 'Finans işi terminalde açılmaz; finans SDK hattında');
    });
    yaz('fatura kes');
    enter();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Finans işi terminalde açılmaz/);
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(0);
    expect(acilan).toHaveLength(0);
  });

  it('bilinçli SDK kaçışı: Ctrl/Cmd+Enter ve "Planla (arka planda)" gm.planla çağırır, terminal açılmaz', async () => {
    const { kopru, acilan } = composerKur(acikSecim);
    expect(screen.queryByRole('button', { name: 'Görevi ver' })).toBeNull();
    const dugme = screen.getByRole('button', { name: 'Planla (arka planda)' });
    expect(dugme.getAttribute('title')).toBe('Genel müdür planlar, işi çalışanlara böler; terminal açılmaz');
    yaz('arka plan işi');
    enter({ ctrlKey: true });
    await waitFor(() => expect(cagrilar(kopru, 'gm.planla')).toHaveLength(1));
    yaz('ikinci iş');
    enter({ metaKey: true });
    await waitFor(() => expect(cagrilar(kopru, 'gm.planla')).toHaveLength(2));
    yaz('üçüncü iş');
    fireEvent.click(screen.getByRole('button', { name: 'Planla (arka planda)' }));
    await waitFor(() => expect(cagrilar(kopru, 'gm.planla')).toHaveLength(3));
    expect(yontemler(kopru)).toEqual([]);
    expect(acilan).toHaveLength(0);
  });

  it('kayıt modunda terminal eylemi ve çip yok; elle iş SDK\'ya da gitmez', () => {
    const { kopru } = composerKur(acikSecim, true);
    expect(screen.queryByRole('button', { name: 'Terminalde aç' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Görevi ver' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Planla (arka planda)' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Terminal hedefi' })).toBeNull();
    expect(screen.getByText(/Kayıt modunda terminal kapalı/)).toBeTruthy();
    yaz('gizli iş');
    enter({ ctrlKey: true });
    enter();
    expect(cagrilar(kopru, 'gm.planla')).toHaveLength(0);
    expect(yontemler(kopru)).toEqual([]);
  });
});

const sekme: TerminalSekmesi = { termId: TERM, sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is', baslik: 'katalog', soru: 'katalog' };

function panelKur(kayitModu = false, modDogrulandi?: boolean, abone?: Isleyici, uzaktan?: boolean) {
  const kopru = sahteKopru({
    'terminal.abone': abone ?? (() => ({ ok: true, nesil: 1, eksikGecmis: true })),
    'terminal.birak': () => ({ ok: true }),
    'terminal.onay': () => ({ ok: true }),
    'terminal.yaz': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  let yuzey: SahteYuzey | null = null;
  const surdur = vi.fn();
  const tekrarAc = vi.fn();
  let birakildi = 0;
  const yuzeyKur = () => {
    const y = sahteYuzey();
    y.birak = () => { birakildi += 1; };
    return (yuzey = y);
  };
  const r = ofisIle(createElement(TerminalPaneli, { sekme: { ...sekme, ...(uzaktan === undefined ? {} : { uzaktan }) }, gorunur: true, odak: 0, surdur, tekrarAc, yuzeyKur }), {
    kopru, kayitModu, ...(modDogrulandi === undefined ? {} : { modDogrulandi }),
  });
  return { kopru, r, yuzey: () => yuzey as unknown as SahteYuzey, surdur, tekrarAc, birakildi: () => birakildi };
}

describe('TerminalPaneli', () => {
  it('canlı uzaktan oturum açılır; bitince düğme gizlenir', async () => {
    const { kopru } = panelKur(false, undefined, undefined, true);
    expect(screen.getByText('Uzaktan')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "Claude'da aç" }));
    expect(kopru.terminalUzaktanAcilanlar).toBe(1);
    await waitFor(() => expect(cagrilar(kopru, 'terminal.abone')).toHaveLength(1));
    act(() => kopru.terminalGonder({ tur: 'terminal.durum', termId: TERM, nesil: 1, durum: 'bitti' }));
    expect(screen.queryByText('Uzaktan')).toBeNull();
    expect(screen.queryByRole('button', { name: "Claude'da aç" })).toBeNull();
  });

  it.each([false, undefined])('uzaktan %s ise gösterilmez', (uzaktan) => {
    panelKur(false, undefined, undefined, uzaktan);
    expect(screen.queryByText('Uzaktan')).toBeNull();
    expect(screen.queryByRole('button', { name: "Claude'da aç" })).toBeNull();
  });

  it('kayıt modunda uzaktan gösterilmez', () => {
    panelKur(true, undefined, undefined, true);
    expect(screen.queryByText('Uzaktan')).toBeNull();
    expect(screen.queryByRole('button', { name: "Claude'da aç" })).toBeNull();
  });

  it('tarayıcı hatasını gösterir', async () => {
    const { kopru } = panelKur(false, undefined, undefined, true);
    kopru.terminalUzaktanAc = async () => ({ ok: false, hata: { kod: 'bilinmeyen', mesaj: 'Açma başarısız' } });
    await screen.findByText('Önceki çıktının bir kısmı bellekte yok.');
    fireEvent.click(screen.getByRole('button', { name: "Claude'da aç" }));
    expect(await screen.findByText('Açma başarısız')).toBeTruthy();
  });

  it('abone olur, eksik geçmiş notu ve güven reddi metni + Tekrar aç gösterir', async () => {
    const { kopru, tekrarAc } = panelKur();
    await waitFor(() => expect(cagrilar(kopru, 'terminal.abone')).toEqual([{ termId: TERM }]));
    expect(await screen.findByText('Önceki çıktının bir kısmı bellekte yok.')).toBeTruthy();
    act(() => kopru.terminalGonder({ tur: 'terminal.durum', termId: TERM, nesil: 1, durum: 'guvenReddi' }));
    expect(screen.getByText("Klasöre güven verilmedi ya da Claude açılamadı")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar aç' }));
    expect(tekrarAc).toHaveBeenCalledOnce();
  });

  it.each([
    [{ durum: 'bitti', cikisKodu: 1 }, 'Oturum kapandı (kod 1)', 'Sürdür'],
    [{ durum: 'guvenReddi', cikisKodu: 1 }, 'Klasöre güven verilmedi ya da Claude açılamadı (kod 1)', 'Tekrar aç'],
    [undefined, 'Bağlantı kesildi', 'Sürdür'],
  ])('abone kapanışı panelde gösterilir: %s', async (kapanis, metin, dugme) => {
    panelKur(false, undefined, () => ({ ok: false, nesil: 1, eksikGecmis: false, ...(kapanis ? { kapanis } : {}) }));
    expect(await screen.findByText(metin)).toBeTruthy();
    expect(screen.getByRole('button', { name: dugme })).toBeTruthy();
  });

  it('bitti → "Oturum bitti · Sürdür"; eski modRev çerçevesi atılır', async () => {
    const { kopru, yuzey, surdur } = panelKur();
    await waitFor(() => expect(cagrilar(kopru, 'terminal.abone')).toHaveLength(1));
    act(() => kopru.terminalGonder({ tur: 'terminal.veri', termId: TERM, nesil: 1, seq: 1, veri: btoa('ok'), modRev: 0 }));
    expect(yuzey().yazilanlar.map((y) => y.metin)).toEqual(['ok']);
    act(() => kopru.terminalGonder({ tur: 'terminal.durum', termId: TERM, nesil: 1, durum: 'bitti', cikisKodu: 0 }));
    expect(screen.getByText('Oturum bitti')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sürdür' }));
    expect(surdur).toHaveBeenCalledOnce();
  });

  it('sıfır dışı bitişte çıkış kodunu ve Sürdür düğmesini gösterir', async () => {
    const { kopru, surdur } = panelKur();
    await screen.findByText('Önceki çıktının bir kısmı bellekte yok.');
    act(() => kopru.terminalGonder({ tur: 'terminal.durum', termId: TERM, nesil: 1, durum: 'bitti', cikisKodu: 2 }));
    expect(screen.getByText('Oturum kapandı (kod 2)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sürdür' }));
    expect(surdur).toHaveBeenCalledOnce();
  });

  it('kayıt modunda opak perde; abone yok, girdi gönderilmez', async () => {
    const { kopru, yuzey } = panelKur(true);
    expect(screen.getByText('Kayıt modu: terminal gizli')).toBeTruthy();
    expect(screen.queryByText(/katalog/)).toBeNull();
    yuzey().girdiVer('gizli');
    act(() => kopru.terminalGonder({ tur: 'terminal.veri', termId: TERM, nesil: 1, seq: 1, veri: btoa('x') }));
    await new Promise((r) => setTimeout(r, 40));
    expect(cagrilar(kopru, 'terminal.abone')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.yaz')).toHaveLength(0);
    expect(yuzey().yazilanlar).toHaveLength(0);
    expect(yuzey().sifirlama).toBeGreaterThan(0);
  });

  it('doğrulanmamış mod revizyonunda da perde; başlık görünmez, abone yok', async () => {
    const { kopru } = panelKur(false, false);
    expect(screen.getByText('Kayıt modu: terminal gizli')).toBeTruthy();
    expect(screen.queryByText(/katalog/)).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(cagrilar(kopru, 'terminal.abone')).toHaveLength(0);
  });

  it('söküldüğünde xterm bırakılır, dinleyici kalkar; sonraki çerçeve yazılmaz ve onaylanmaz', async () => {
    const { kopru, r, yuzey, birakildi } = panelKur();
    await waitFor(() => expect(cagrilar(kopru, 'terminal.abone')).toHaveLength(1));
    const y = yuzey();
    r.unmount();
    expect(birakildi()).toBe(1);
    expect(cagrilar(kopru, 'terminal.birak')).toEqual([{ termId: TERM }]);
    expect(cagrilar(kopru, 'terminal.kapat')).toHaveLength(0);
    kopru.terminalGonder({ tur: 'terminal.veri', termId: TERM, nesil: 1, seq: 1, veri: btoa('sonra') });
    expect(y.yazilanlar).toHaveLength(0);
  });
});

describe('useTerminalSekmeleri', () => {
  it('art arda kapatma bayat listeye bakmaz; seçim kalan son sekmeye geçer', () => {
    let s: TerminalSekmeleri | null = null;
    function Kanca() {
      s = useTerminalSekmeleri();
      return null;
    }
    ofisIle(createElement(Kanca), { kopru: sahteKopru() });
    const al = () => s as unknown as TerminalSekmeleri;
    const yeni = (n: number): TerminalSekmesi => ({ ...sekme, termId: `t${n}`, sessionId: `s${n}` });
    act(() => { al().ac(yeni(1)); al().ac(yeni(2)); al().ac(yeni(3)); });
    const ilk = al().kapat;
    act(() => { al().kapat('t3'); al().kapat('t2'); });
    expect(al().liste.map((x) => x.termId)).toEqual(['t1']);
    expect(al().secili).toBe('t1');
    expect(al().kapat).toBe(ilk);
  });
});

describe('Görevler terminal alanı', () => {
  it('panelden termId ile sürdürür, aynı yüzeyi temizleyip yeni PTY akışını baştan alır', async () => {
    let nesil = 1;
    const kopru = sahteKopru({
      'terminal.abone': () => ({ ok: true, nesil, eksikGecmis: false }),
      'terminal.birak': () => ({ ok: true }),
      'terminal.surdur': () => { nesil += 1; return { termId: TERM }; },
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    const yuzey = sahteYuzey();
    const yuzeyKur = vi.fn(() => yuzey);
    function AcikPanel() {
      const sekmeler = useTerminalSekmeleri();
      const eylem = useTerminalEylemleri(sekmeler, () => undefined);
      const acik = sekmeler.liste[0];
      if (acik === undefined) return createElement('button', { onClick: () => sekmeler.ac(sekme) }, 'Aç');
      return createElement(TerminalPaneli, { key: acik.termId, sekme: acik, gorunur: true, odak: sekmeler.odak, yuzeyKur,
        surdur: () => void eylem.surdur(acik, acik.termId), tekrarAc: () => undefined });
    }
    ofisIle(createElement(AcikPanel), { kopru });
    fireEvent.click(screen.getByRole('button', { name: 'Aç' }));
    await act(async () => {
      kopru.terminalGonder({ tur: 'terminal.veri', termId: TERM, nesil: 1, seq: 8, veri: btoa('eski') });
      kopru.terminalGonder({ tur: 'terminal.durum', termId: TERM, nesil: 1, durum: 'bitti' });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sürdür' }));
    await waitFor(() => expect(screen.queryByText('Oturum bitti')).toBeNull());
    expect(cagrilar(kopru, 'terminal.surdur')).toEqual([{ termId: TERM }]);
    expect(cagrilar(kopru, 'terminal.abone')).toEqual([{ termId: TERM }, { termId: TERM }]);
    expect(yuzeyKur).toHaveBeenCalledOnce();
    expect(yuzey.sifirlama).toBe(2);
    act(() => kopru.terminalGonder({ tur: 'terminal.veri', termId: TERM, nesil: 2, seq: 1, veri: btoa('yeni') }));
    expect(yuzey.yazilanlar.at(-1)?.metin).toBe('yeni');
  });

  it('tekrar açarken eski uzaktan değerini yeni yanıttan alır', async () => {
    const kopru = sahteKopru({ 'terminal.baslat': () => ({ termId: TERM, sessionId: OTURUM, uzaktan: false }) });
    let yeni: TerminalSekmesi | undefined;
    const sekmeler: TerminalSekmeleri = { liste: [], secili: null, odak: 0, buyuk: false, buyukAyarla: () => undefined, ac: () => undefined,
      sec: () => undefined, kapat: () => undefined, degistir: (_id, s) => { yeni = s; } };
    function Deneme() {
      const eylem = useTerminalEylemleri(sekmeler, () => undefined);
      return createElement('button', { onClick: () => void eylem.tekrarAc({ ...sekme, uzaktan: true }) }, 'Tekrar');
    }
    ofisIle(createElement(Deneme), { kopru });
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar' }));
    await waitFor(() => expect(yeni?.uzaktan).toBe(false));
  });

  it('kapalı oturumu sürdürür ve sekmeyi açar', async () => {
    const kopru = sahteKopru({
      'terminal.liste': () => ({ oturumlar: [{ termId: TERM, sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is', durum: 'bitti', baslangic: 1, sonEtkinlik: 2 }] }),
      'terminal.surdur': () => ({ termId: '55555555-5555-4555-8555-555555555555', uzaktan: true }),
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    const acilan: TerminalSekmesi[] = [];
    const terminal: TerminalSekmeleriEkle = {
      liste: [], secili: null, odak: 0, buyuk: false, buyukAyarla: () => undefined, ac: (s) => acilan.push(s), sec: () => undefined, kapat: () => undefined, degistir: () => undefined, ekle: () => undefined, kapaliMi: () => false, odakHedefi: null,
    };
    ofisIle(createElement(Gorevler, { terminal }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Sürdür' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.surdur')[0]).toEqual({ sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is' });
    expect(acilan[0]).toMatchObject({ termId: '55555555-5555-4555-8555-555555555555', uzaktan: true });
  });
});


describe('Dış geçmiş', () => {
  it('aynı adlı projelerde yeni liste açılır ve başka hesabın oturumu gizlenmez', async () => {
    const kopru = sahteKopru({ 'terminal.disGecmis': () => ({ oturumlar: [
      { sessionId: OTURUM, baslik: 'Dış oturum', sonDegisim: 1 },
    ] }) });
    const sekmeler: TerminalSekmeleri = { liste: [], secili: null, odak: 0, buyuk: false, buyukAyarla: () => undefined, ac: () => undefined,
      sec: () => undefined, kapat: () => undefined, degistir: () => undefined };
    const eylem = { mesgul: false, hata: null, surdur: async () => undefined, tekrarAc: async () => undefined, bellekKutusu: null };
    const oturumlar = [{ termId: TERM, sessionId: OTURUM, hedef: HEDEF, hesapId: 'diger',
      durum: 'bitti' as const, baslangic: 1, sonEtkinlik: 1 }];
    function Alan() {
      const [secili, setSecili] = useState(sekme);
      return createElement('div', null,
        createElement('button', { onClick: () => setSecili({ ...sekme, hedef: { ...HEDEF, projeId: 'baska' } }) }, 'Proje değiştir'),
        createElement(Gecmis, { sekmeler, oturumlar, eylem, secili }));
    }
    ofisIle(createElement(Alan), { kopru });
    fireEvent.click(screen.getByText('Bu projedeki diğer CLI oturumları'));
    expect(await screen.findByText('Dış oturum')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Proje değiştir' }));
    fireEvent.click(screen.getByText('Bu projedeki diğer CLI oturumları'));
    await waitFor(() => expect(cagrilar(kopru, 'terminal.disGecmis')).toHaveLength(2));
    expect(cagrilar(kopru, 'terminal.disGecmis')[1]).toMatchObject({ hedef: { projeId: 'baska' } });
  });
});
