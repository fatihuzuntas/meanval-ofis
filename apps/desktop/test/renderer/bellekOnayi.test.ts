// @vitest-environment jsdom
// Bellek kritik onayı: yeni terminal/kabuk/iş açan yerler (Composer, "+" menüsü, Geçmiş Sürdür, Terminalde devam et,
// yeni proje kartı, GorevKime) "Bellek kritik. Yine de açılsın mı?" sorar; evet ⇒ `kaynakOnayi: true`. Disk dolu aşılmaz.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KayitliOlay, KaynakKademesi } from '@ofis/contracts';
import { BellekKademeBaglami } from '../../src/renderer/durum/kaynakDurumu.js';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { GorevKime } from '../../src/renderer/sekmeler/GorevKime.js';
import { GorevKarti } from '../../src/renderer/sekmeler/gorev/GorevKarti.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { BELLEK_ONAY_METNI } from '../../src/renderer/sekmeler/terminal/bellekOnayi.js';
import { useTerminalEylemleri } from '../../src/renderer/sekmeler/terminal/Gecmis.js';
import { useTerminalSekmeleri, type TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { YeniTerminalMenusu, type YeniAcilan } from '../../src/renderer/sekmeler/terminal/YeniTerminalMenusu.js';
import { ofisIle, SahteHata, sahteKopru, type Isleyici, type SahteKopru } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

afterEach(cleanup);

const TERM = '33333333-3333-4333-8333-333333333333';
const OTURUM = '44444444-4444-4444-8444-444444444444';
const ONAY = '55555555-5555-4555-8555-555555555555';
const HASH = 'abcdefghijklmnop123456';
const KLASOR = '/Users/ornek/Documents/Projelerim/pazar-taramasi';
const HEDEF = { tur: 'proje' as const, projeId: 'site', ad: 'Site' };
const YENI_HEDEF = { tur: 'proje' as const, projeId: 'pazar-taramasi', ad: 'Pazar Taraması' };

const cagrilar = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params);
const kademeIle = (ui: ReactElement, kademe: KaynakKademesi) => createElement(BellekKademeBaglami.Provider, { value: kademe }, ui);
/** İlk çağrı `bellek_kritik` (kaynakOnayi yoksa), onaylı çağrı başarılı. */
const kritikIlk = (basari: Isleyici): Isleyici => (p) => {
  if ((p as { kaynakOnayi?: true }).kaynakOnayi !== true) throw new SahteHata('bellek_kritik', 'Bellek kritik');
  return basari(p);
};
const isVerBasari: Isleyici = (p) => {
  const pr = p as { projeId?: string; kisiselKonu?: string };
  const hedef = pr.projeId !== undefined ? { tur: 'proje' as const, projeId: pr.projeId, ad: pr.projeId } : { tur: 'kisisel' as const, konu: pr.kisiselKonu ?? 'genel' };
  return { termId: TERM, sessionId: OTURUM, yeni: true, hedef };
};

function composerKur(isleyiciler: Record<string, Isleyici>, kademe: KaynakKademesi = 'normal') {
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
    'terminal.secim': () => ({ hedef: HEDEF, hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' }),
    ...isleyiciler,
  });
  const acilan: TerminalSekmesi[] = [];
  ofisIle(kademeIle(createElement(Composer, { istek: null, onTerminal: (s: TerminalSekmesi) => acilan.push(s) }), kademe), { kopru, kayitModu: false });
  return { kopru, acilan };
}

function gonder(metin = 'işi yap') {
  fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: metin } });
  fireEvent.keyDown(screen.getByLabelText('Görev metni'), { key: 'Enter' });
}

describe('Composer → terminal.isVer bellek kapısı', () => {
  it('host bellek_kritik dönerse sorar; evet ⇒ kaynakOnayi: true ile yeniden', async () => {
    const { kopru, acilan } = composerKur({ 'terminal.isVer': kritikIlk(isVerBasari) });
    gonder();
    expect(await screen.findByText(BELLEK_ONAY_METNI)).toBeTruthy();
    expect(acilan).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Evet, aç' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.isVer')).toEqual([
      { soru: 'işi yap', projeId: 'site', hesapId: 'claude-is' },
      { soru: 'işi yap', projeId: 'site', hesapId: 'claude-is', kaynakOnayi: true },
    ]);
    expect(screen.queryByText(BELLEK_ONAY_METNI)).toBeNull();
  });

  it('vazgeç ⇒ ikinci çağrı yok, terminal açılmaz', async () => {
    const { kopru, acilan } = composerKur({ 'terminal.isVer': kritikIlk(isVerBasari) });
    gonder();
    fireEvent.click(await screen.findByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByText(BELLEK_ONAY_METNI)).toBeNull());
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(1);
    expect(acilan).toHaveLength(0);
  });

  it('renderer kritik biliyorsa çağrıdan önce sorar; evet ⇒ tek çağrı kaynakOnayi ile', async () => {
    const { kopru, acilan } = composerKur({ 'terminal.isVer': isVerBasari }, 'kritik');
    gonder();
    expect(await screen.findByText(BELLEK_ONAY_METNI)).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Evet, aç' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.isVer')).toEqual([{ soru: 'işi yap', projeId: 'site', hesapId: 'claude-is', kaynakOnayi: true }]);
  });

  it('disk dolu onayla aşılmaz: Türkçe hata, soru yok', async () => {
    const { kopru } = composerKur({ 'terminal.isVer': () => { throw new SahteHata('disk_dolu', 'disk'); } });
    gonder();
    expect(await screen.findByText('Disk dolu (5 GB altı): yeni terminal ve görev açılmıyor. Yer açın.')).toBeTruthy();
    expect(screen.queryByText(BELLEK_ONAY_METNI)).toBeNull();
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(1);
  });
});

const yeniSecim: Isleyici = () => ({
  hedef: { tur: 'yeni_proje', id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval', klasorYolu: KLASOR, klasorVar: false, klasorBosDegil: false },
  hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'gm',
});
const yeniOner: Isleyici = () => ({
  onayId: ONAY, hash: HASH, id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
  klasorYolu: KLASOR, klasorVar: false, klasorBosDegil: false, ofisYamlFarki: '+ projeler:',
});
const BELLEKLI_TERMINALSIZ: Isleyici = () => ({
  durum: 'onaylandi', onayId: ONAY, projeId: 'pazar-taramasi', klasorYolu: KLASOR, terminalHatasi: 'Bellek kritik', terminalHataKodu: 'bellek_kritik',
});
const BELLEKLI_RET: Isleyici = () => ({
  durum: 'reddedildi', onayId: ONAY, terminalHatasi: 'Bellek kritik', terminalHataKodu: 'bellek_kritik',
});

async function kartAc() {
  gonder('pazar taraması yap');
  fireEvent.click(await screen.findByRole('button', { name: 'Projeyi oluştur ve aç' }));
  await screen.findByRole('region', { name: 'Yeni proje onayı' });
}

describe('yeni proje kartı bellek kapısı', () => {
  it('proje oluştu ama terminal bellek_kritik: sorar, evet ⇒ kayıtlı projede terminal.isVer + kaynakOnayi', async () => {
    const { kopru, acilan } = composerKur({
      'terminal.secim': yeniSecim, 'proje.yeniOner': yeniOner, 'proje.yeniKarar': BELLEKLI_TERMINALSIZ, 'terminal.isVer': isVerBasari,
    });
    await kartAc();
    fireEvent.click(screen.getByRole('button', { name: 'Onayla ve oluştur' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Evet, aç' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'proje.yeniKarar')).toEqual([{ onayId: ONAY, karar: 'onayla', hash: HASH }]);
    expect(cagrilar(kopru, 'terminal.isVer')).toEqual([{ soru: 'pazar taraması yap', projeId: 'pazar-taramasi', hesapId: 'claude-is', kaynakOnayi: true }]);
    expect(acilan[0]?.hedef).toEqual({ tur: 'proje', projeId: 'pazar-taramasi', ad: 'pazar-taramasi' });
  });

  it('terminalsiz onayda vazgeç ⇒ proje kayıtlı uyarısı, terminal yok', async () => {
    const { kopru, acilan } = composerKur({
      'terminal.secim': yeniSecim, 'proje.yeniOner': yeniOner, 'proje.yeniKarar': BELLEKLI_TERMINALSIZ, 'terminal.isVer': isVerBasari,
    });
    await kartAc();
    fireEvent.click(screen.getByRole('button', { name: 'Onayla ve oluştur' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Vazgeç' }));
    expect(await screen.findByText('Proje oluşturuldu, terminal açılamadı: Bellek kritik')).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(0);
    expect(acilan).toHaveLength(0);
  });

  it('kritik biliniyorsa onaydan önce sorar ve proje.yeniKarar kaynakOnayi taşır', async () => {
    const { kopru, acilan } = composerKur({
      'terminal.secim': yeniSecim, 'proje.yeniOner': yeniOner, 'terminal.isVer': isVerBasari,
      'proje.yeniKarar': () => ({ durum: 'onaylandi', onayId: ONAY, projeId: 'pazar-taramasi', klasorYolu: KLASOR,
        terminal: { termId: TERM, sessionId: OTURUM, yeni: true, hedef: YENI_HEDEF } }),
    }, 'kritik');
    await kartAc();
    fireEvent.click(screen.getByRole('button', { name: 'Onayla ve oluştur' }));
    expect(await screen.findByText(BELLEK_ONAY_METNI)).toBeTruthy();
    expect(cagrilar(kopru, 'proje.yeniKarar')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Evet, aç' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'proje.yeniKarar')).toEqual([{ onayId: ONAY, karar: 'onayla', hash: HASH, kaynakOnayi: true }]);
  });

  it('kişisel konu açılışı bellek_kritik: ret kaydedildi (kodla döner), sorulup terminal.isVer ile kişisel konuda açılır', async () => {
    const { kopru, acilan } = composerKur({
      'terminal.secim': yeniSecim, 'proje.yeniOner': yeniOner, 'terminal.isVer': isVerBasari, 'proje.yeniKarar': BELLEKLI_RET,
    });
    await kartAc();
    fireEvent.click(screen.getByRole('button', { name: 'Kişisel konu olarak aç' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Evet, aç' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'proje.yeniKarar')).toEqual([{ onayId: ONAY, karar: 'reddet', kisiselKonuAc: true }]);
    expect(cagrilar(kopru, 'terminal.isVer')).toEqual([{ soru: 'pazar taraması yap', kisiselKonu: 'pazar-taramasi', hesapId: 'claude-is', kaynakOnayi: true }]);
    expect(acilan[0]?.hedef).toEqual({ tur: 'kisisel', konu: 'pazar-taramasi' });
  });

  it('kişisel konu açılışı bellek_kritik, vazgeç ⇒ kart kapanır, neden görünür, terminal yok', async () => {
    const { kopru, acilan } = composerKur({
      'terminal.secim': yeniSecim, 'proje.yeniOner': yeniOner, 'terminal.isVer': isVerBasari, 'proje.yeniKarar': BELLEKLI_RET,
    });
    await kartAc();
    fireEvent.click(screen.getByRole('button', { name: 'Kişisel konu olarak aç' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Vazgeç' }));
    expect(await screen.findByText('Kişisel konu terminali açılamadı: Bellek kritik')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Yeni proje onayı' })).toBeNull();
    expect(cagrilar(kopru, 'proje.yeniKarar')).toHaveLength(1);
    expect(cagrilar(kopru, 'terminal.isVer')).toHaveLength(0);
    expect(acilan).toHaveLength(0);
  });
});

function gorevKimeKur(isleyiciler: Record<string, Isleyici>, kademe: KaynakKademesi = 'normal') {
  const kopru = sahteKopru({
    'sahne.yerlesim': () => ({
      kayitModu: false, observedAt: 1, calisiyor: [],
      girdi: { kurumlar: [{ id: 'meanval', ad: 'Meanval' }], odalar: [], calisanlar: [], projeler: [] },
    }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
    'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
    ...isleyiciler,
  });
  const acilan: TerminalSekmesi[] = [];
  ofisIle(kademeIle(createElement(GorevKime, { onPlan: () => undefined, onTerminal: (s: TerminalSekmesi) => acilan.push(s) }), kademe), { kopru, kayitModu: false });
  const ver = (metin = 'pazar taraması yap') => {
    fireEvent.change(screen.getByLabelText('Görev metni (zorunlu)'), { target: { value: metin } });
    fireEvent.click(screen.getByRole('button', { name: 'Terminalde ver' }));
  };
  return { kopru, acilan, ver };
}

describe('GorevKime', () => {
  it('terminal.isVer bellek_kritik ⇒ sorar, evet ⇒ kaynakOnayi', async () => {
    const { kopru, acilan, ver } = gorevKimeKur({
      'terminal.secim': () => ({ hedef: HEDEF, hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' }),
      'terminal.isVer': kritikIlk(isVerBasari),
    });
    ver('işi yap');
    fireEvent.click(await screen.findByRole('button', { name: 'Evet, aç' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.isVer')[1]).toEqual({ soru: 'işi yap', projeId: 'site', hesapId: 'claude-is', kaynakOnayi: true });
  });

  it('yeni proje kartında terminalsiz bellek_kritik onayı ⇒ sorup kayıtlı projede açar', async () => {
    const { kopru, acilan, ver } = gorevKimeKur({
      'terminal.secim': yeniSecim, 'proje.yeniOner': yeniOner, 'proje.yeniKarar': BELLEKLI_TERMINALSIZ, 'terminal.isVer': isVerBasari,
    });
    ver();
    fireEvent.click(await screen.findByRole('button', { name: 'Projeyi oluştur ve aç' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Onayla ve oluştur' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Evet, aç' }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.isVer')).toEqual([{ soru: 'pazar taraması yap', projeId: 'pazar-taramasi', hesapId: 'claude-is', kaynakOnayi: true }]);
  });

  it.each([
    ['Kime', 'Kime'], ['Yetenek', 'Yetenek'], ['Proje', 'Proje'],
  ])('%s değişince açık yeni proje kartı kapanır ve onay reddedilir', async (_ad, etiket) => {
    const { kopru, ver } = gorevKimeKur({
      'terminal.secim': yeniSecim, 'proje.yeniOner': yeniOner,
      'proje.yeniKarar': () => ({ durum: 'reddedildi', onayId: ONAY }),
    });
    ver();
    fireEvent.click(await screen.findByRole('button', { name: 'Projeyi oluştur ve aç' }));
    await screen.findByRole('region', { name: 'Yeni proje onayı' });
    const alan = screen.getByLabelText(etiket) as HTMLSelectElement;
    const yeni = document.createElement('option');
    yeni.value = 'x';
    alan.appendChild(yeni);
    fireEvent.change(alan, { target: { value: 'x' } });
    await waitFor(() => expect(cagrilar(kopru, 'proje.yeniKarar')).toEqual([{ onayId: ONAY, karar: 'reddet' }]));
    expect(screen.queryByRole('region', { name: 'Yeni proje onayı' })).toBeNull();
  });
});

describe('Geçmiş Sürdür, Terminalde devam et ve "+" menüsü', () => {
  it('terminal.surdur bellek_kritik ⇒ sorar, evet ⇒ kaynakOnayi', async () => {
    const kopru = sahteKopru({ 'terminal.surdur': kritikIlk(() => ({ termId: TERM })) });
    function Alan() {
      const s = useTerminalSekmeleri();
      const e = useTerminalEylemleri(s, () => undefined);
      return createElement('div', null,
        createElement('button', { onClick: () => void e.surdur({ sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is', baslik: 'x' }) }, 'Sürdür'),
        createElement('span', null, `sekme:${s.liste.length}`), e.bellekKutusu);
    }
    ofisIle(createElement(Alan), { kopru, kayitModu: false });
    fireEvent.click(screen.getByRole('button', { name: 'Sürdür' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Evet, aç' }));
    expect(await screen.findByText('sekme:1')).toBeTruthy();
    expect(cagrilar(kopru, 'terminal.surdur')[1]).toEqual({ sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is', kaynakOnayi: true });
  });

  it('Terminalde devam et: surdur bellek kritikte önce sorulur', async () => {
    const o = (id: number, type: string, ek: Record<string, unknown> = {}): KayitliOlay =>
      ({ id, ts: 1000 + id, type, gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
    const [g] = gorevKayitlari([o(1, 'gorev.olustu'), o(2, 'gorev.basladi'), o(3, 'adim.basladi', { adimId: 'a1', provider: 'claude' }),
      o(4, 'gorev.hata', { durum: 'hata', neden: 'interrupted' })]);
    const kaynak = { sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-ana' };
    const kopru = sahteKopru({
      'kosu.hariciYap': () => ({ kosuId: 'r1', durum: 'external', komutDosyasi: '/x/resume.command', terminal: kaynak }),
      'terminal.surdur': () => ({ termId: TERM }),
    });
    const ac = vi.fn();
    ofisIle(kademeIle(createElement(GorevKarti, { g: g!, onTerminal: ac }), 'kritik'), { kopru });
    fireEvent.click(screen.getByRole('button', { name: 'Terminalde devam et' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Evet, aç' }));
    await waitFor(() => expect(ac).toHaveBeenCalledTimes(1));
    expect(cagrilar(kopru, 'terminal.surdur')).toEqual([{ ...kaynak, kaynakOnayi: true }]);
  });

  it('"+" menüsü: kabuk açılışı bellek_kritik ⇒ menüde sorar, evet ⇒ kaynakOnayi', async () => {
    const kopru = sahteKopru({
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'terminal.kabukBaslat': kritikIlk(() => ({ termId: TERM })),
    });
    const acilan: YeniAcilan[] = [];
    ofisIle(createElement(YeniTerminalMenusu, {
      kapali: false, varsayilan: { tur: 'kisisel', konu: 'genel' }, acildi: (a: YeniAcilan) => acilan.push(a), hata: () => undefined,
    }), { kopru, kayitModu: false });
    // Menü içeriği jsdom'da kapalı popover içinde (erişilebilirlik ağacında gizli).
    fireEvent.click(screen.getByRole('button', { name: 'Kabuk (zsh)', hidden: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Evet, aç', hidden: true }));
    await waitFor(() => expect(acilan).toHaveLength(1));
    expect(cagrilar(kopru, 'terminal.kabukBaslat')).toEqual([
      { hedef: { tur: 'kisisel', konu: 'genel' } },
      { hedef: { tur: 'kisisel', konu: 'genel' }, kaynakOnayi: true },
    ]);
  });
});
