// @vitest-environment jsdom
// Terminal görünümü: açılışta canlı oturumlar sekme olur, hiç yoksa tek zsh kabuğu (Claude terminali açılmaz);
// Claude + kabuk tek grupta, başka gruba tıklayınca öncekinin sekmeleri gizlenir; "+" menüsü; kayıt modu.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement, Fragment, useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KaynakKademesi } from '@ofis/contracts';
import { BellekKademeBaglami } from '../../src/renderer/durum/kaynakDurumu.js';
import { BELLEK_ONAY_METNI } from '../../src/renderer/sekmeler/terminal/bellekOnayi.js';
import { BELLEK_ATLANDI_METNI, TerminalGorunumu, type TerminalAyirma } from '../../src/renderer/sekmeler/terminal/TerminalGorunumu.js';
import { useKabukSekmeleri } from '../../src/renderer/sekmeler/terminal/kabukSekmeleri.js';
import { useTerminalSekmeleri, type TerminalSekmeleriEkle, type TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, SahteHata, sahteKopru, sahteYuzey, type Isleyici, type SahteKopru } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

afterEach(cleanup);

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const OTURUM = id(9);
const A = { tur: 'proje' as const, projeId: 'alfa', ad: 'Alfa Proje' };
const B = { tur: 'proje' as const, projeId: 'beta', ad: 'Beta Proje' };
const GENEL = { tur: 'kisisel' as const, konu: 'genel' };
const proje = (p: { projeId: string; ad: string }) => ({
  id: p.projeId, ad: p.ad, kurumId: 'meanval', durum: 'aktif', yerel: true, repo: null, hassas: false, geciciBitis: null, gitYok: false, sonCommit: null,
});
const claudeOturumu = (n: number, hedef: typeof A | typeof GENEL, sonEtkinlik = 10, durum = 'canli') =>
  ({ termId: id(n), sessionId: OTURUM, hedef, hesapId: 'claude-is', durum, baslangic: 1, sonEtkinlik });
const secimYaniti = (hedef: typeof A | typeof GENEL) => ({
  hedef, hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'acik',
});
const cagrilar = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params);

interface Kurulum {
  liste?: Isleyici;
  kabukListe?: Isleyici;
  ek?: Record<string, Isleyici>;
  kayitModu?: boolean;
  gorunur?: boolean;
  /** Görünüm açılmadan önce Uygulama'da açık olan Claude sekmeleri. */
  onceden?: TerminalSekmesi[];
  ayirma?: TerminalAyirma;
  kademe?: KaynakKademesi;
}

/** Sarıcının son render'ındaki Claude kancası: testler `claude.ac` ile dışarıdan sekme açar. */
let eri: { claude: TerminalSekmeleriEkle } | null = null;
const dis = (sekme: TerminalSekmesi) => act(() => { eri?.claude.ac(sekme); });
const claudeSekmesi = (n: number, hedef: typeof A | typeof GENEL): TerminalSekmesi =>
  ({ termId: id(n), sessionId: OTURUM, hedef, hesapId: 'claude-is', baslik: 'Claude' });

function kur(k: Kurulum = {}) {
  const kopru = sahteKopru({
    'terminal.liste': k.liste ?? (() => ({ oturumlar: [] })),
    'terminal.kabukListe': k.kabukListe ?? (() => ({ oturumlar: [] })),
    'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
    'terminal.birak': () => ({ ok: true }),
    'terminal.onay': () => ({ ok: true }),
    'terminal.yaz': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
    'proje.pano': () => ({ gizli: false, projeler: [proje(A), proje(B)], kurumlar: [], ipuclari: [] }),
    ...k.ek,
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  const yuzeyKur = () => sahteYuzey();
  function Sarici() {
    const claude = useTerminalSekmeleri();
    const kabuk = useKabukSekmeleri();
    const [gorunur, setGorunur] = useState(k.gorunur ?? true);
    eri = { claude };
    useEffect(() => { claude.ekle(k.onceden ?? []); }, []);
    return createElement(Fragment, null,
      createElement('button', { type: 'button', 'aria-label': 'görünümü değiştir', onClick: () => setGorunur((g) => !g) }),
      createElement(TerminalGorunumu, { gorunur, claude, kabuk, yuzeyKur, kabukYuzeyKur: yuzeyKur, ayirma: k.ayirma }));
  }
  ofisIle(createElement(BellekKademeBaglami.Provider, { value: k.kademe ?? 'normal' }, createElement(Sarici)), { kopru, ...(k.kayitModu === undefined ? {} : { kayitModu: k.kayitModu }) });
  return kopru;
}

// jsdom popover API'sini bilmez ama [popover] kapalı sayılır: menü öğeleri `hidden: true` ile aranır.
const sekmeVar = (ad: string) => screen.queryByRole('button', { name: ad }) !== null;
const grupCipi = (ad: RegExp) => screen.getByRole('button', { name: ad });

describe('açılış', () => {
  it('sekme yokken tek terminal.kabukBaslat gider, Claude terminali açılmaz; hedef kişisel genel', async () => {
    const kopru = kur({ ek: { 'terminal.kabukBaslat': () => ({ termId: id(1) }) } });
    await waitFor(() => expect(cagrilar(kopru, 'terminal.kabukBaslat')).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.kabukBaslat')).toEqual([{ hedef: GENEL }]);
    expect(await screen.findByRole('button', { name: 'zsh' })).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.baslat')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.kabukBaslat')).toHaveLength(1);
  });

  it('kabuk hedefi en yeni etkinlikli oturumun hedefi (kapalı olsa da)', async () => {
    const kopru = kur({
      liste: () => ({ oturumlar: [claudeOturumu(1, A, 5, 'bitti'), claudeOturumu(2, B, 50, 'bitti')] }),
      ek: { 'terminal.kabukBaslat': () => ({ termId: id(3) }) },
    });
    await waitFor(() => expect(cagrilar(kopru, 'terminal.kabukBaslat')).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.kabukBaslat')).toEqual([{ hedef: B }]);
    expect(cagrilar(kopru, 'terminal.baslat')).toHaveLength(0);
    expect(await screen.findByRole('button', { name: /Beta Proje/ })).toBeTruthy();
  });

  it('canlı terminal varken yeni oturum açılmaz; canlı Claude ve kabuklar sekme olur, tek grupta', async () => {
    const kopru = kur({
      liste: () => ({ oturumlar: [claudeOturumu(1, A), claudeOturumu(2, B, 5, 'bitti')] }),
      kabukListe: () => ({ oturumlar: [{ termId: id(3), hedef: A, baslangic: 1 }, { termId: id(4), hedef: A, baslangic: 2 }] }),
    });
    expect(await screen.findByRole('button', { name: 'Claude' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^zsh/ }).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('button', { name: 'zsh 2' })).toBeTruthy();
    // Bitmiş oturum sekme olmaz: tek grup.
    expect(screen.getAllByRole('button', { name: /Proje/ })).toHaveLength(1);
    expect(cagrilar(kopru, 'terminal.baslat')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.secim')).toHaveLength(0);
    await waitFor(() => expect(cagrilar(kopru, 'terminal.abone').length).toBeGreaterThanOrEqual(3));
  });

  it('bellek kritik biliniyorsa kendiliğinden kabuk denenmez; boş durum + ile onaylı açılışı söyler', async () => {
    const kopru = kur({ kademe: 'kritik', ek: { 'terminal.kabukBaslat': () => ({ termId: id(1) }) } });
    expect(await screen.findByText(BELLEK_ATLANDI_METNI)).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.kabukBaslat')).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
    // Kullanıcı "+" ile açar: bellek onayı sorulur, evet ⇒ kaynakOnayi.
    await waitFor(() => expect(within(screen.getByLabelText('Yeni terminal hedefi')).getAllByRole('option', { hidden: true }).length).toBeGreaterThan(2));
    fireEvent.change(screen.getByLabelText('Yeni terminal hedefi'), { target: { value: 'alfa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kabuk (zsh)', hidden: true }));
    expect(await screen.findByText(BELLEK_ONAY_METNI)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Evet, aç', hidden: true }));
    expect(await screen.findByRole('button', { name: 'zsh' })).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.kabukBaslat')).toEqual([{ hedef: A, kaynakOnayi: true }]);
    expect(screen.queryByText(BELLEK_ATLANDI_METNI)).toBeNull();
  });

  it('host bellek_kritik derse kendiliğinden kabuk hatasız atlanır, tekrar denenmez', async () => {
    const kopru = kur({ ek: { 'terminal.kabukBaslat': () => { throw new SahteHata('bellek_kritik', 'Bellek kritik'); } } });
    expect(await screen.findByText(BELLEK_ATLANDI_METNI)).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.kabukBaslat')).toEqual([{ hedef: GENEL }]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(BELLEK_ONAY_METNI)).toBeNull();
  });

  it('görünüm kapalıyken hiçbir çağrı ve abonelik yok', async () => {
    const kopru = kur({ gorunur: false });
    await new Promise((r) => setTimeout(r, 30));
    expect(cagrilar(kopru, 'terminal.liste')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.abone')).toHaveLength(0);
  });
});

describe('gruplar', () => {
  const iki = () => kur({
    liste: () => ({ oturumlar: [claudeOturumu(1, A), claudeOturumu(2, B)] }),
    kabukListe: () => ({ oturumlar: [{ termId: id(3), hedef: A, baslangic: 1 }, { termId: id(4), hedef: B, baslangic: 2 }] }),
  });

  it('başka gruba tıklayınca öncekinin sekmeleri DOM\'da yok, tıklananınki görünür', async () => {
    iki();
    await screen.findByRole('button', { name: 'Claude' });
    expect(grupCipi(/Alfa Proje/).getAttribute('aria-expanded')).toBe('true');
    expect(grupCipi(/Beta Proje/).getAttribute('aria-expanded')).toBe('false');
    expect(within(screen.getByRole('list', { name: 'Alfa Proje terminalleri' })).getAllByRole('button')).toHaveLength(4);
    fireEvent.click(grupCipi(/Beta Proje/));
    expect(screen.queryByRole('list', { name: 'Alfa Proje terminalleri' })).toBeNull();
    expect(screen.getByRole('list', { name: 'Beta Proje terminalleri' })).toBeTruthy();
    expect(grupCipi(/Alfa Proje/).getAttribute('aria-expanded')).toBe('false');
    expect(grupCipi(/Beta Proje/).getAttribute('aria-expanded')).toBe('true');
    expect(sekmeVar('zsh')).toBe(true);
  });

  it('sekme seçimi aria-current verir; Claude × yalnız sekmeyi kapatır, oturumu kapatmaz', async () => {
    const kopru = iki();
    await screen.findByRole('button', { name: 'Claude' });
    fireEvent.click(screen.getByRole('button', { name: 'zsh' }));
    const li = screen.getByRole('button', { name: 'zsh' }).closest('li');
    expect(li?.getAttribute('aria-current')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Claude sekmesini kapat' }));
    expect(sekmeVar('Claude')).toBe(false);
    expect(cagrilar(kopru, 'terminal.kapat')).toHaveLength(0);
  });

  it('kabuk × terminal.kapat çağırır ve sekmeyi kaldırır', async () => {
    const kopru = kur({
      liste: () => ({ oturumlar: [claudeOturumu(1, A)] }),
      kabukListe: () => ({ oturumlar: [{ termId: id(3), hedef: A, baslangic: 1 }] }),
      ek: { 'terminal.kapat': () => ({ ok: true }) },
    });
    await screen.findByRole('button', { name: 'zsh' });
    fireEvent.click(screen.getByRole('button', { name: 'zsh sekmesini kapat' }));
    await waitFor(() => expect(sekmeVar('zsh')).toBe(false));
    expect(cagrilar(kopru, 'terminal.kapat')).toEqual([{ termId: id(3) }]);
    expect(sekmeVar('Claude')).toBe(true);
  });
});

describe('dışarıdan seçim', () => {
  it('görünüm açıkken claude.ac(B): B görünür ve grubu açık, A grubu daralır', async () => {
    kur({ liste: () => ({ oturumlar: [claudeOturumu(1, A)] }), onceden: [claudeSekmesi(1, A)] });
    await screen.findByRole('list', { name: 'Alfa Proje terminalleri' });
    dis(claudeSekmesi(2, B));
    await screen.findByRole('list', { name: 'Beta Proje terminalleri' });
    expect(screen.queryByRole('list', { name: 'Alfa Proje terminalleri' })).toBeNull();
    expect(grupCipi(/Beta Proje/).getAttribute('aria-expanded')).toBe('true');
    expect(grupCipi(/Alfa Proje/).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: 'Claude' }).closest('li')?.getAttribute('aria-current')).toBe('true');
    // Yalnız B paneli görünür: A'nın kabı gizli.
    const kaplar = [...document.querySelectorAll('.trm-panel-kap')] as HTMLElement[];
    expect(kaplar.map((e) => e.hidden)).toEqual([true, false]);
  });

  it('seçili sekmeyi kapatmak komşu gruba sıçratmaz', async () => {
    kur({
      liste: () => ({ oturumlar: [claudeOturumu(1, A)] }),
      onceden: [claudeSekmesi(1, A), claudeSekmesi(2, B)],
      kabukListe: () => ({ oturumlar: [{ termId: id(3), hedef: A, baslangic: 1 }] }),
    });
    await screen.findByRole('list', { name: 'Alfa Proje terminalleri' });
    await screen.findByRole('button', { name: 'zsh' });
    fireEvent.click(screen.getByRole('button', { name: 'Claude sekmesini kapat' }));
    expect(screen.getByRole('list', { name: 'Alfa Proje terminalleri' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'zsh' }).closest('li')?.getAttribute('aria-current')).toBe('true');
  });
});

describe('kapatılan Claude sekmesi', () => {
  it('görünüm kapanıp açılınca terminal.liste\'den geri eklenmez; bilinçli açılışta yeniden eklenir', async () => {
    kur({ liste: () => ({ oturumlar: [claudeOturumu(1, A), claudeOturumu(2, A, 20)] }) });
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Claude/ }).length).toBeGreaterThanOrEqual(2));
    fireEvent.click(screen.getAllByRole('button', { name: /sekmesini kapat/ })[0] as HTMLElement);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /sekmesini kapat/ })).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'görünümü değiştir' }));
    fireEvent.click(screen.getByRole('button', { name: 'görünümü değiştir' }));
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.getAllByRole('button', { name: /sekmesini kapat/ })).toHaveLength(1);
    // Aynı oturum bilinçli açılınca (claude.ac) geri gelir.
    dis(claudeSekmesi(1, A));
    await waitFor(() => expect(screen.getAllByRole('button', { name: /sekmesini kapat/ })).toHaveLength(2));
  });
});

describe('+ menüsü', () => {
  it('Kabuk (zsh): terminal.kabukBaslat {hedef}, yeni sekme açık grupta seçili', async () => {
    const kopru = kur({
      liste: () => ({ oturumlar: [claudeOturumu(1, A)] }),
      ek: { 'terminal.kabukBaslat': () => ({ termId: id(5) }) },
    });
    await screen.findByRole('button', { name: 'Claude' });
    await waitFor(() => expect((screen.getByLabelText('Yeni terminal hedefi') as HTMLSelectElement).value).toBe('alfa'));
    fireEvent.click(screen.getByRole('button', { name: 'Kabuk (zsh)', hidden: true }));
    expect(await screen.findByRole('button', { name: 'zsh' })).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.kabukBaslat')).toEqual([{ hedef: A }]);
    expect(screen.getByRole('button', { name: 'zsh' }).closest('li')?.getAttribute('aria-current')).toBe('true');
  });

  it('Claude terminali: oturum_mesgul ise o kökteki canlıya geçilir', async () => {
    let liste = [claudeOturumu(2, B)];
    const kopru = kur({
      liste: () => ({ oturumlar: liste }),
      ek: {
        'terminal.secim': () => secimYaniti(A),
        'terminal.baslat': () => {
          liste = [claudeOturumu(2, B), claudeOturumu(7, A, 99)];
          throw new SahteHata('oturum_mesgul', 'Bu klasörde canlı terminal var');
        },
      },
    });
    await screen.findByRole('list', { name: 'Beta Proje terminalleri' });
    await waitFor(() => expect(within(screen.getByLabelText('Yeni terminal hedefi')).getAllByRole('option', { hidden: true }).length).toBeGreaterThan(2));
    fireEvent.change(screen.getByLabelText('Yeni terminal hedefi'), { target: { value: 'alfa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Claude terminali', hidden: true }));
    expect(await screen.findByRole('list', { name: 'Alfa Proje terminalleri' })).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.baslat')).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Claude' }).closest('li')?.getAttribute('aria-current')).toBe('true');
  });

  it('Kişisel konu: geçersiz konu eylemleri kapatır', async () => {
    kur({ liste: () => ({ oturumlar: [claudeOturumu(1, A)] }) });
    await screen.findByRole('button', { name: 'Claude' });
    fireEvent.change(screen.getByLabelText('Yeni terminal hedefi'), { target: { value: 'kisisel' } });
    fireEvent.change(screen.getByLabelText('Kişisel konu'), { target: { value: '../x' } });
    expect((screen.getByRole('button', { name: 'Kabuk (zsh)', hidden: true }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Kişisel konu'), { target: { value: 'is-arama' } });
    expect((screen.getByRole('button', { name: 'Kabuk (zsh)', hidden: true }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('kayıt modu', () => {
  it('boş görünümde host çağrısı yok, "+" kapalı, bilgi metni', async () => {
    const kopru = kur({ kayitModu: true, liste: () => ({ oturumlar: [claudeOturumu(1, A)] }) });
    await new Promise((r) => setTimeout(r, 30));
    expect(cagrilar(kopru, 'terminal.liste')).toHaveLength(0);
    expect(cagrilar(kopru, 'terminal.baslat')).toHaveLength(0);
    expect(screen.getByText(/Kayıt modunda terminal kapalı/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Yeni terminal' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('açık sekmelerin etiketleri "Grup N" / "Terminal N" olur, proje adı görünmez', async () => {
    kur({
      kayitModu: true,
      onceden: [{ termId: id(1), sessionId: OTURUM, hedef: A, hesapId: 'claude-is', baslik: 'gizli soru' }],
    });
    expect(await screen.findByRole('button', { name: /Grup 1/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Terminal 1' })).toBeTruthy();
    expect(screen.queryByText(/Alfa Proje/)).toBeNull();
    expect(screen.queryByText(/gizli soru/)).toBeNull();
  });
});

describe('ayrı pencere düğmesi', () => {
  it('"+" düğmesinin hemen sağında, yalnız simge; eylemine göre ad; kayıt modunda da çalışır', async () => {
    const tikla = vi.fn();
    kur({ kayitModu: true, ayirma: { eylem: 'ayir', tikla } });
    const d = await screen.findByRole('button', { name: 'Ayrı pencerede aç' });
    expect(d.getAttribute('title')).toBe('Ayrı pencerede aç');
    expect(d.textContent).toBe('');
    expect(d.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: 'Yeni terminal' }).closest('.trm-yeni')?.nextElementSibling).toBe(d);
    fireEvent.click(d);
    expect(tikla).toHaveBeenCalledTimes(1);
  });

  it('ayrık pencerede "Ana pencereye al"; prop yoksa düğme yok', async () => {
    kur({ liste: () => ({ oturumlar: [claudeOturumu(1, A)] }), ayirma: { eylem: 'birlestir', tikla: () => undefined } });
    expect(await screen.findByRole('button', { name: 'Ana pencereye al' })).toBeTruthy();
    cleanup();
    kur({ liste: () => ({ oturumlar: [claudeOturumu(1, A)] }) });
    await screen.findByRole('button', { name: 'Claude' });
    expect(document.querySelector('.trm-ayir')).toBeNull();
  });
});

describe('başka yerden açılan oturum', () => {
  it('bilinmeyen termId\'li sahne çerçevesi listeyi bir kez tazeler ve canlı oturumu ekler', async () => {
    let oturumlar = [claudeOturumu(1, A)];
    const kopru = kur({ liste: () => ({ oturumlar }) });
    await screen.findByRole('button', { name: 'Claude' });
    const once = cagrilar(kopru, 'terminal.liste').length;
    oturumlar = [claudeOturumu(1, A), claudeOturumu(2, B)];
    const sahne = (n: number) => ({ tur: 'terminal.sahne' as const, termId: id(n), modRev: 0, olay: { olay: 'SessionStart' as const, sessionId: OTURUM } });
    act(() => { kopru.terminalGonder(sahne(2)); });
    expect(await screen.findByRole('button', { name: /Beta Proje/ })).toBeTruthy();
    act(() => { kopru.terminalGonder(sahne(2)); kopru.terminalGonder(sahne(1)); });
    await new Promise((r) => setTimeout(r, 20));
    expect(cagrilar(kopru, 'terminal.liste').length).toBe(once + 1);
  });
});
