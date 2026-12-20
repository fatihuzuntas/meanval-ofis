// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import type { TerminalCercevesi, TerminalKancaOlayi, TerminalListeSonucu, TerminalOturumu, TerminalSahneCercevesi } from '@ofis/contracts';
import { terminalSahnesi } from '@ofis/sahne-model';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SahneKatmani } from '../../src/renderer/sahne/SahneKatmani.js';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { useSahneDeposu } from '../../src/renderer/sahne/depo.js';
import {
  beklemeEtkisi, TerminalBeklemeIzi, terminalHedefleri, terminalIstasyonNoktasi, terminalMasasi, terminalSahneGirdisi, yenidenKurulacaklar,
} from '../../src/renderer/sahne/mantik/terminalIstasyon.js';
import { ofisIle, sahteKopru } from './yardimci.js';

vi.mock('../../src/renderer/sahne/SahneTuvali.js', () => ({
  SahneTuvali: () => createElement('div', { 'data-testid': 'tuval' }),
}));

const PROJE = 'ark-sso';
const TERM_ID = '11111111-1111-4111-8111-111111111111';
const OTURUM_ID = '22222222-2222-4222-8222-222222222222';
const YENI_OTURUM_ID = '33333333-3333-4333-8333-333333333333';
const REV = 7;
const SIMDI = 1_700_000_000_000;

function sahne(olay: TerminalKancaOlayi['olay'], ek: Partial<TerminalKancaOlayi> = {}): TerminalSahneCercevesi {
  return { tur: 'terminal.sahne', termId: TERM_ID, modRev: REV, olay: { olay, sessionId: OTURUM_ID, ...ek } };
}

function liste(durum: 'canli' | 'bitti' = 'canli', ozet?: TerminalOturumu['sahne']): TerminalListeSonucu {
  return { oturumlar: [{
    termId: TERM_ID, sessionId: OTURUM_ID, durum, hesapId: 'claude', baslangic: SIMDI, sonEtkinlik: SIMDI,
    hedef: { tur: 'proje', projeId: PROJE, ad: 'Proje' }, ...(ozet === undefined ? {} : { sahne: ozet }),
  }] };
}

/** Host özeti: canlı oturumun kancadaki kimliği ve bekleyen izin olayı. */
const IZIN_OZETI = { sessionId: OTURUM_ID, olaylar: [{ olay: 'PermissionRequest' as const, sessionId: OTURUM_ID, kategori: 'kabuk' as const }] };
const bekle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.className = '';
});

describe('terminal sahnesi yardımcıları', () => {
  it.each([
    ['dosya', 'ornek.ts', 'Masa ekranı'], ['kabuk', undefined, 'Sunucu dolabı'], ['mcp', 'coolify-ark', 'Sunucu dolabı'],
    ['web', 'example.com', 'Kütüphane'], ['tarayici', undefined, 'Chrome köşesi'], ['plan', undefined, 'Beyaz tahta'],
    ['mcp', 'google-drive', 'Santral'],
  ] as const)('%s %s etkinliğini %s istasyonuna bağlar', (kategori, hedef, ad) => {
    const girdi = onerilenOfis();
    const yerlesim = layout(girdi.kurumlar, girdi.odalar, girdi.calisanlar, girdi.projeler);
    const masa = terminalMasasi(yerlesim, PROJE);
    const olay = sahne('PreToolUse', { kategori, hedef }).olay;
    const durum = terminalSahnesi(new Map(), { termId: TERM_ID, hedefProjeId: PROJE, olay, ts: SIMDI });
    const istasyon = durum.get(TERM_ID)?.istasyon;
    expect(masa?.projeId).toBe(PROJE);
    expect(masa && istasyon && terminalIstasyonNoktasi(yerlesim, masa, istasyon)?.ad).toBe(ad);
  });

  it('kayıt modunda, hedefsiz ve kapalı oturum çerçevelerinden sahne girdisi üretmez', () => {
    const kare = sahne('SessionStart');
    const hedefler = terminalHedefleri(liste());
    expect(terminalSahneGirdisi(kare, hedefler, false)?.hedefProjeId).toBe(PROJE);
    expect(terminalSahneGirdisi(kare, hedefler, true)).toBeUndefined();
    expect(terminalSahneGirdisi(kare, new Map(), false)).toBeUndefined();
    expect(terminalSahneGirdisi(kare, terminalHedefleri(liste('bitti')), false)).toBeUndefined();
    expect(terminalSahneGirdisi({ tur: 'terminal.veri', termId: TERM_ID, nesil: 1, seq: 1, veri: 'YQ==' }, hedefler, false)).toBeUndefined();
  });
});

async function sahneKur(yukle: () => TerminalListeSonucu | Promise<TerminalListeSonucu>, kayitModu = false) {
  const kopru = sahteKopru({ 'terminal.liste': yukle });
  kopru.modRev = REV;
  const dinleyiciler = new Set<(c: TerminalCercevesi) => void>();
  kopru.terminalDinle = vi.fn((cb) => {
    dinleyiciler.add(cb);
    return () => { dinleyiciler.delete(cb); };
  });
  vi.stubGlobal('ofis', kopru);
  vi.stubGlobal('WebGL2RenderingContext', function WebGL2() {});
  useSahneDeposu.setState({ acik: true, sinema: false, demoCalisiyor: false, oynatimCalisiyor: false, tur: null });
  const arayuz = ofisIle(createElement(SahneKatmani, { kayitModu, odakKurum: null, hostBagli: true }), { kopru, kayitModu });
  await screen.findByTestId('tuval');
  const cizimIste = vi.fn();
  const denetci = new SahneDenetcisi({ kayitModu, girdi: onerilenOfis, cizimIste });
  const gonder = async (...cerceveler: readonly TerminalCercevesi[]): Promise<void> => {
    await act(async () => {
      for (const cerceve of cerceveler) for (const dinle of dinleyiciler) dinle(cerceve);
    });
    denetci.adim(16);
  };
  return { kopru, denetci, gonder, cizimIste, dinleyiciler, arayuz };
}

describe('uzlaştırmada bekleme çelişkisi (gecmis-sahne-1/4)', () => {
  const bilinen = new Map([[TERM_ID, PROJE]]);
  it('beklemeEtkisi sahne-model kuralıyla aynıdır', () => {
    expect(['PermissionRequest', 'Notification'].map((o) => beklemeEtkisi(o as TerminalKancaOlayi['olay']))).toEqual([true, true]);
    expect(['UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'SessionStart', 'SessionEnd']
      .map((o) => beklemeEtkisi(o as TerminalKancaOlayi['olay']))).toEqual([false, false, false, false, false, false]);
    expect(['PreToolUse', 'SubagentStart', 'SubagentStop'].map((o) => beklemeEtkisi(o as TerminalKancaOlayi['olay'])))
      .toEqual([undefined, undefined, undefined]);
  });

  it('bekleme izi sahne-model kimlik kuralını izler: eski oturumun geç izin karesi "!" sayılmaz', () => {
    const iz = new TerminalBeklemeIzi();
    const girdi = (olay: TerminalKancaOlayi['olay'], sessionId: string, baslangic?: true) =>
      ({ termId: TERM_ID, hedefProjeId: PROJE, olay: { olay, sessionId }, ...(baslangic ? { baslangic } : {}) });
    iz.uygula(girdi('SessionStart', OTURUM_ID, true));
    // Varsayılan kimlik ilk olayla benimsenir (/resume).
    iz.uygula(girdi('UserPromptSubmit', YENI_OTURUM_ID));
    iz.uygula(girdi('PermissionRequest', OTURUM_ID));
    expect(iz.bekleyenler()).toEqual(new Set());
    iz.uygula(girdi('PermissionRequest', YENI_OTURUM_ID));
    expect(iz.bekleyenler()).toEqual(new Set([TERM_ID]));
    iz.uygula(girdi('SessionEnd', OTURUM_ID));
    expect(iz.bekleyenler()).toEqual(new Set([TERM_ID]));
    iz.uygula(girdi('Stop', YENI_OTURUM_ID));
    expect(iz.bekleyenler()).toEqual(new Set());
    // Kaydı olmayan oturumda Notification atılır, PermissionRequest oturum kurar.
    iz.uygula({ termId: TERM_ID });
    iz.uygula(girdi('Notification', OTURUM_ID));
    expect(iz.bekleyenler()).toEqual(new Set());
    iz.uygula(girdi('PermissionRequest', OTURUM_ID));
    expect(iz.bekleyenler()).toEqual(new Set([TERM_ID]));
    iz.uygula(null);
    expect(iz.bekleyenler()).toEqual(new Set());
  });

  it('ekranda "!" var özette yoksa (ya da tersi) yeniden kurulur; liste beklenirken kare alan ve bilinmeyen atlanır', () => {
    const bos = liste('canli', { sessionId: OTURUM_ID, olaylar: [] });
    expect(yenidenKurulacaklar(bos, bilinen, new Set([TERM_ID]), new Set())).toEqual([TERM_ID]);
    expect(yenidenKurulacaklar(liste('canli', IZIN_OZETI), bilinen, new Set(), new Set())).toEqual([TERM_ID]);
    expect(yenidenKurulacaklar(liste('canli', IZIN_OZETI), bilinen, new Set([TERM_ID]), new Set())).toEqual([]);
    expect(yenidenKurulacaklar(bos, bilinen, new Set(), new Set())).toEqual([]);
    expect(yenidenKurulacaklar(bos, bilinen, new Set([TERM_ID]), new Set([TERM_ID]))).toEqual([]);
    expect(yenidenKurulacaklar(bos, new Map(), new Set([TERM_ID]), new Set())).toEqual([]);
    expect(yenidenKurulacaklar(liste('bitti'), bilinen, new Set([TERM_ID]), new Set())).toEqual([]);
  });
});

describe('renderer terminal bağlantısı', () => {
  it('listeyi bekleyen sahne karesini işler, yardımcıları sınırlar ve PTY kapanınca temizler', async () => {
    const saat = vi.spyOn(Date, 'now').mockReturnValue(SIMDI);
    const yanit = Promise.withResolvers<TerminalListeSonucu>();
    let kapali = false;
    const { kopru, denetci, gonder, cizimIste, arayuz, dinleyiciler } = await sahneKur(() => kapali ? liste('bitti') : yanit.promise);
    try {
      await gonder(sahne('PermissionRequest', { kategori: 'dosya' }));
      expect(denetci.ekler()).toEqual([]);
      await act(async () => { yanit.resolve(liste()); });
      await gonder(...Array.from({ length: 6 }, (_, i) => sahne('SubagentStart', { ajanId: `ajan-${i}` })));
      // İlk liste ve çizicinin bağlanma tazelemesi; bekleyen kare yalnız sonuçtan sonra işlenir.
      expect(kopru.cagrilar).toEqual([{ method: 'terminal.liste', params: {} }, { method: 'terminal.liste', params: {} }]);
      expect(cizimIste).toHaveBeenCalled();
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['! İzin bekliyor · +2', 'Masa ekranı']);
      const grup = denetci.kok.getObjectByName('terminal-karakterleri');
      expect(grup?.getObjectByName('k:govde')).toHaveProperty('count', 5);
      expect(grup?.getObjectByName('terminal-isik-izi')?.visible).toBe(true);

      saat.mockReturnValue(SIMDI + 3001);
      denetci.adim(16);
      expect(grup?.getObjectByName('terminal-isik-izi')).toBeUndefined();
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['! İzin bekliyor · +2']);

      kapali = true;
      await gonder({ tur: 'terminal.durum', termId: TERM_ID, nesil: 1, durum: 'kesildi', modRev: REV });
      expect(kopru.cagrilar).toHaveLength(3);
      expect(denetci.ekler()).toEqual([]);
      expect(grup?.visible).toBe(false);
      arayuz.unmount();
      expect(dinleyiciler.size).toBe(0);
    } finally {
      denetci.birak();
    }
  });

  it('hedef yoksa çizmez, boşta canlı oturumu masasında gösterir ve eski mod revizyonunu atar', async () => {
    let hedefVar = false;
    const { kopru, denetci, gonder } = await sahneKur(() => hedefVar ? liste() : { oturumlar: [] });
    try {
      await gonder(sahne('SessionStart'));
      expect(denetci.ekler()).toEqual([]);
      const once = kopru.cagrilar.length;
      hedefVar = true;
      await gonder({ tur: 'terminal.durum', termId: TERM_ID, nesil: 1, durum: 'canli', modRev: REV });
      expect(kopru.cagrilar).toHaveLength(once + 1);
      // Kanca karesi gelmeden listeden öğrenilen oturum da çizilir.
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['Sen + Claude']);
      await gonder({ ...sahne('PermissionRequest'), modRev: REV - 1 });
      expect(kopru.cagrilar).toHaveLength(once + 1);
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['Sen + Claude']);
      await gonder(sahne('PermissionRequest'));
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['! İzin bekliyor']);
      await gonder({ ...sahne('PermissionRequest'), modRev: REV + 1 });
      expect(denetci.ekler()).toEqual([]);
    } finally {
      denetci.birak();
    }
  });

  it('sonradan bağlanan çizici ve oynatım sonrası canlı model oturumları listeden yeniden kurar', async () => {
    const { kopru, denetci, gonder } = await sahneKur(() => liste());
    const ikinci = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    try {
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      ikinci.adim(16);
      expect(ikinci.ekler().map((e) => e.metin)).toEqual(['Sen + Claude']);
      // Oynatım canlı modeli bırakır; dönüşte oturum listeden yeniden kurulur.
      ikinci.oynatimBaslat([], 1);
      expect(ikinci.ekler()).toEqual([]);
      ikinci.demoDurdur();
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      ikinci.adim(16);
      expect(ikinci.ekler().map((e) => e.metin)).toEqual(['Sen + Claude']);
      denetci.birak();
      await gonder(sahne('SessionEnd'));
      ikinci.adim(16);
      expect(ikinci.ekler()).toEqual([]);
      expect(kopru.cagrilar.every((c) => c.method === 'terminal.liste')).toBe(true);
    } finally {
      ikinci.birak();
    }
  });

  it('kayıt modunda listeyi istemez veya terminal dinleyicisi açmaz', async () => {
    const { kopru, denetci, gonder } = await sahneKur(() => liste(), true);
    try {
      await gonder(sahne('PermissionRequest'));
      expect(kopru.cagrilar).toEqual([]);
      expect(kopru.terminalDinle).not.toHaveBeenCalled();
      expect(denetci.ekler()).toEqual([]);
    } finally {
      denetci.birak();
    }
  });
});

describe('abonesiz terminal ve sahne özeti', () => {
  it('paneli kapalı terminalin izin karesi "!" gösterir, bitince silinir, yeniden kurulumda özetten döner', async () => {
    let durum: 'canli' | 'bitti' = 'canli';
    const ilk = await sahneKur(() => liste(durum));
    try {
      // Abonelik yok: çerçeve main'in terminal.izle yayınıyla gelir.
      await ilk.gonder(sahne('PermissionRequest', { kategori: 'kabuk' }));
      expect(ilk.denetci.ekler().map((e) => e.metin)).toContain('! İzin bekliyor');
      durum = 'bitti';
      await ilk.gonder({ tur: 'terminal.durum', termId: TERM_ID, nesil: 0, durum: 'bitti', cikisKodu: 0, modRev: REV });
      expect(ilk.denetci.ekler()).toEqual([]);
    } finally {
      ilk.arayuz.unmount();
      ilk.denetci.birak();
    }
    // Renderer yenilemesi: sekme yok, yalnız listenin özeti var.
    const ikinci = await sahneKur(() => liste('canli', IZIN_OZETI));
    try {
      await bekle();
      ikinci.denetci.adim(16);
      expect(ikinci.denetci.ekler().map((e) => e.metin)).toContain('! İzin bekliyor');
    } finally {
      ikinci.denetci.birak();
    }
  });

  it('özetteki kanca kimliği DB kimliğinden farklıysa sonraki olaylar işlenir', async () => {
    const { denetci, gonder } = await sahneKur(() => liste('canli', { sessionId: YENI_OTURUM_ID, olaylar: [] }));
    try {
      await bekle();
      await gonder(sahne('PermissionRequest', { sessionId: YENI_OTURUM_ID }));
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['! İzin bekliyor']);
      // Eski DB kimliğiyle gelen geç kare artık başka oturumundur.
      await gonder(sahne('Stop'));
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['! İzin bekliyor']);
    } finally {
      denetci.birak();
    }
  });

  it('özet yokken başlangıç oturumu kancanın yeni kimliğini benimser', async () => {
    const { denetci, gonder } = await sahneKur(() => liste());
    try {
      await bekle();
      await gonder(sahne('PermissionRequest', { sessionId: YENI_OTURUM_ID }));
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['! İzin bekliyor']);
      await gonder(sahne('Stop', { sessionId: YENI_OTURUM_ID }));
      expect(denetci.ekler().map((e) => e.metin)).toEqual(['Sen + Claude']);
    } finally {
      denetci.birak();
    }
  });

  it('onay bekleyen oturumun "!" işareti oynatım bitişinden ve sahne kapat-aç sonrasından döner', async () => {
    const { denetci } = await sahneKur(() => liste('canli', IZIN_OZETI));
    const ikinci = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const metinler = (d: SahneDenetcisi) => { d.adim(16); return d.ekler().map((e) => e.metin); };
    try {
      await bekle();
      expect(metinler(ikinci)).toContain('! İzin bekliyor');
      ikinci.oynatimBaslat([], 1);
      expect(ikinci.ekler()).toEqual([]);
      ikinci.demoDurdur();
      await bekle();
      expect(metinler(ikinci)).toContain('! İzin bekliyor');

      await act(async () => { useSahneDeposu.setState({ acik: false }); });
      expect(metinler(denetci)).toEqual([]);
      await act(async () => { useSahneDeposu.setState({ acik: true }); });
      await screen.findByTestId('tuval');
      await bekle();
      expect(metinler(denetci)).toContain('! İzin bekliyor');
    } finally {
      ikinci.birak();
      denetci.birak();
    }
  });

  it('canlı terminal varken 60 sn aralıkla listeyi uzlaştırır, yokken zamanlayıcı kurmaz', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let durum: 'canli' | 'bitti' = 'canli';
    const { kopru, denetci } = await sahneKur(() => liste(durum));
    const listeSayisi = () => kopru.cagrilar.filter((c) => c.method === 'terminal.liste').length;
    try {
      await bekle();
      const once = listeSayisi();
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await bekle();
      expect(listeSayisi()).toBe(once + 1);
      // PTY bitti ama durum çerçevesi kaçtı: uzlaştırma karakteri siler, sonra zamanlayıcı kapanır.
      durum = 'bitti';
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await bekle();
      denetci.adim(16);
      expect(denetci.ekler()).toEqual([]);
      const sonra = listeSayisi();
      await act(async () => { vi.advanceTimersByTime(180_000); });
      await bekle();
      expect(listeSayisi()).toBe(sonra);
    } finally {
      vi.useRealTimers();
      denetci.birak();
    }
  });

  it('kopuklukta kaçan Stop sonrası "!" 60 sn uzlaştırmada özete göre kalkar; kaçan izin karesi geri gelir', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let ozet: TerminalOturumu['sahne'] = IZIN_OZETI;
    const { denetci, gonder } = await sahneKur(() => liste('canli', ozet));
    const metinler = () => { denetci.adim(16); return denetci.ekler().map((e) => e.metin); };
    try {
      await bekle();
      expect(metinler()).toContain('! İzin bekliyor');
      // Stop karesi soket kopukken kayboldu; host özeti artık beklemesiz.
      ozet = { sessionId: OTURUM_ID, olaylar: [] };
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await bekle();
      expect(metinler()).toEqual(['Sen + Claude']);
      // Bu kez PermissionRequest karesi kayboldu: özet beklemeli, uzlaştırma '!' işaretini geri getirir.
      ozet = IZIN_OZETI;
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await bekle();
      expect(metinler()).toContain('! İzin bekliyor');
      // Kare gelmişse özetle uyumludur; yeniden kurulum gerekmez ve işaret kalır.
      await gonder(sahne('PermissionRequest', { kategori: 'kabuk' }));
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await bekle();
      expect(metinler()).toContain('! İzin bekliyor');
    } finally {
      vi.useRealTimers();
      denetci.birak();
    }
  });
});
