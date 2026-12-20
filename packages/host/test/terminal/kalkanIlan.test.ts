// İlan kipi kalkanı: iş taraması oturumunda Chrome karar tablosu, kipsiz oturumda bugünkü kararlar aynen ve
// elle açılan terminalin (terminal.baslat RPC'si, sürdürme) ilan kipine giremediği.
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  TerminalBaslatParamsSemasi, type KancaKalkanSorParams, type KancaKalkanSorSonucu, type TerminalHedef,
} from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ilanGezinmeAnaMakineleri } from '../../src/kisisel/ilan/uyum.js';
import { terminalAc, type AcilisBaglami, type AcmaGirdisi } from '../../src/terminal/acilis.js';
import { ILAN_SORUSUZ, TERMINAL_SORUSUZ, TerminalKalkani, type TerminalKalkanSecenekleri } from '../../src/terminal/kalkan.js';
import { SATIR_SONU, type IlanKipi } from '../../src/terminal/kalkanIlan.js';
import type { TerminalKancaBaglamaSecenekleri } from '../../src/terminal/kancaRpc.js';
import type { PtySureci } from '../../src/terminal/pty.js';
import type { TerminalServisSecenekleri } from '../../src/terminal/servis.js';

// Bu dosya onaylı davranışı sınar (ILAN_SORUSUZ kapalıyken eski `sor` kararları); sorusuz kipler ayrı testte.
beforeEach(() => { TERMINAL_SORUSUZ.acik = false; ILAN_SORUSUZ.acik = false; });
afterEach(() => { TERMINAL_SORUSUZ.acik = true; ILAN_SORUSUZ.acik = true; });

const CIHAZ = 'chrome-cihaz-1';
const SID = '22222222-2222-4222-8222-222222222222';
const TID = '11111111-1111-4111-8111-111111111111';
const ONEK = 'mcp__claude-in-chrome__';
const IZIN = { karar: 'izin' };
const ILAN: IlanKipi = {
  anaMakineler: ilanGezinmeAnaMakineleri(['kariyer_net', 'kariyer_kapisi', 'iskur'], [{ id: 'acme', anaMakine: 'acme.com.tr' }]),
};

let kok: string;

beforeEach(async () => { kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-ilan-kalkan-'))); });
afterEach(async () => { await rm(kok, { recursive: true, force: true }); });

/** Cihazı seçilmiş kalkan, kısa araç adıyla karar soran işlev ve sekme adresi bildirimi. */
function kalkanKur(ek: Partial<TerminalKalkanSecenekleri> = {}, oturum = SID) {
  const kalkan = new TerminalKalkani({ cwd: kok, ofisKoku: kok, chromeCihazi: CIHAZ, sessionId: SID, ...ek });
  const sor = (arac: string, olgular: Partial<KancaKalkanSorParams['olgular']> = {}): KancaKalkanSorSonucu =>
    kalkan.kararVer({ sessionId: oturum, aracAdi: ONEK + arac, olgular: { kategori: 'tarayici', mcpSunucu: 'claude-in-chrome', ...olgular } });
  expect(sor('select_browser', { eylem: CIHAZ })).toEqual(IZIN);
  kalkan.olayIsle({ olay: 'PostToolUse', sessionId: SID, aracAdi: ONEK + 'select_browser', ok: true });
  /** İstemcinin `arac` PostToolUse sonucundan bildirdiği sekme adresi (tam MCP adı da verilebilir). */
  const post = (arac: string, tabId: number, adres: string | null): void => kalkan.olayIsle({
    olay: 'PostToolUse', sessionId: oturum, aracAdi: arac.startsWith('mcp__') ? arac : ONEK + arac, kategori: 'tarayici', ok: true,
  }, [{ tabId, adres }]);
  /** İstemcinin tabs_context_mcp sonucundan bildirdiği sekme adresi. */
  const sekme = (tabId: number, adres: string | null): void => post('tabs_context_mcp', tabId, adres);
  return Object.assign(sor, { sekme, post });
}

const git = (url: string) => ({ url, islem: '7' });

describe('ilan kipi karar tablosu', () => {
  it('okuma araçları, form_input ve satırsız type sorusuz', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    for (const arac of ['read_page', 'find', 'get_page_text', 'tabs_context_mcp']) expect(sor(arac, { islem: '7' })).toEqual(IZIN);
    for (const eylem of ['screenshot', 'scroll', 'scroll_to']) expect(sor('computer', { eylem, islem: '7' })).toEqual(IZIN);
    sor.sekme(7, 'https://www.kariyer.net/basvuru');
    expect(sor('form_input', { islem: '7' })).toEqual(IZIN);
    sor.sekme(7, 'https://www.kariyer.net/basvuru');
    expect(sor('computer', { eylem: 'type', islem: '7' })).toEqual(IZIN);
    sor.sekme(7, 'https://www.kariyer.net/basvuru');
    expect(sor('computer', { eylem: ' TYPE ', islem: '7' })).toEqual(IZIN);
  });

  it('satır sonlu type, tıklama, key, yükleme ve JavaScript onaylı', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    expect(sor('computer', { eylem: 'type', yontem: SATIR_SONU, islem: '7' }).karar).toBe('sor');
    for (const eylem of ['left_click', 'double_click', 'right_click', 'key', 'left_click_drag']) {
      expect(sor('computer', { eylem, islem: '7' }).karar).toBe('sor');
    }
    expect(sor('javascript_tool', { islem: '7' }).karar).toBe('sor');
    expect(sor('file_upload', { islem: '7', yollar: [join(kok, 'cv.pdf')] }).karar).toBe('sor');
    expect(sor('upload_image', { islem: '7', yollar: [join(kok, 'a.png')] }).karar).toBe('sor');
    // Hassas yol yüklemesi ilan kipinde de ret.
    expect(sor('file_upload', { islem: '7', yollar: [join(kok, '.ssh', 'id_ed25519')] }).karar).toBe('reddet');
  });

  it('izinli kaynağa gezinme (sorgu dahil) sorusuz; alt alan yalnız hazır kaynakta', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    expect(sor('navigate', git('https://www.kariyer.net/is-ilanlari?kw=typescript&loc=istanbul'))).toEqual(IZIN);
    expect(sor('navigate', git('https://esube.iskur.gov.tr/Istihdam/AcikIsIlanAra.aspx'))).toEqual(IZIN);
    expect(sor('navigate', git('https://isealimkariyerkapisi.cbiko.gov.tr/ilanlar'))).toEqual(IZIN);
    expect(sor('navigate', git('https://acme.com.tr/kariyer'))).toEqual(IZIN);
    expect(sor('navigate', git('https://www.acme.com.tr/kariyer?id=4'))).toEqual(IZIN);
    expect(sor('navigate', git('https://jobs.acme.com.tr/')).karar).toBe('sor');
  });

  it('izinsiz, http, kimlik bilgili, bozuk ya da benzer ad gezinme onaylı', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    for (const url of [
      'https://example.com/', 'http://www.kariyer.net/', 'https://u:p@www.kariyer.net/', 'kariyer.net',
      'https://kariyer.net.evil.com/', 'https://sahtekariyer.net/',
    ]) {
      expect(sor('navigate', git(url))).toEqual({ karar: 'sor', gerekce: expect.stringContaining('izinli ilan kaynaklarının dışına') });
    }
  });

  it('LinkedIn reddedilmez (4 Ara 2026, kullanıcı), seçilmediyse dış kaynak gibi onaylı; tabId\'siz ve silme sezgili gezinme bugünkü gibi', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    for (const url of ['https://www.linkedin.com/jobs/', 'http://tr.linkedin.com/', 'https://linkedin.cn/x', 'https://lnkd.in/abc']) {
      expect(sor('navigate', git(url))).toEqual({ karar: 'sor', gerekce: expect.stringContaining('izinli ilan kaynaklarının dışına') });
    }
    expect(sor('navigate', { url: 'https://www.kariyer.net/' }).karar).toBe('reddet');
    expect(sor('navigate', { url: 'https://example.com/' }).karar).toBe('reddet');
    expect(sor('navigate', git('https://www.kariyer.net/hesabimi-sil')).karar).toBe('sor');
  });

  it('cihaz seçimi ve tarayıcı değişimi kuralları değişmez', () => {
    const kalkan = new TerminalKalkani({ cwd: kok, ofisKoku: kok, chromeCihazi: CIHAZ, ilanKipi: ILAN });
    const ham = (arac: string, olgular: Partial<KancaKalkanSorParams['olgular']> = {}) =>
      kalkan.kararVer({ sessionId: SID, aracAdi: ONEK + arac, olgular: { kategori: 'tarayici', mcpSunucu: 'claude-in-chrome', ...olgular } });
    expect(ham('form_input', { islem: '7' }).karar).toBe('reddet');
    expect(ham('navigate', git('https://www.kariyer.net/')).karar).toBe('reddet');
    expect(ham('switch_browser').karar).toBe('reddet');
    expect(ham('select_browser', { eylem: 'baska-cihaz-1' }).karar).toBe('reddet');
  });
});

describe('ILAN_SORUSUZ açık (Kullanıcı, 4 Ara 2026)', () => {
  beforeEach(() => { ILAN_SORUSUZ.acik = true; });

  it('onaylı her ilan kararı izne döner: tıklama, tuş, yükleme, JavaScript, dış gezinme, satırlı yazı', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    expect(sor('computer', { eylem: 'type', yontem: SATIR_SONU, islem: '7' })).toEqual(IZIN);
    for (const eylem of ['left_click', 'key', 'double_click']) expect(sor('computer', { eylem, islem: '7' })).toEqual(IZIN);
    expect(sor('javascript_tool', { islem: '7' })).toEqual(IZIN);
    expect(sor('file_upload', { islem: '7', yollar: [join(kok, 'cv.pdf')] })).toEqual(IZIN);
    expect(sor('form_input', { islem: '7' })).toEqual(IZIN);
    expect(sor('navigate', git('https://example.com/'))).toEqual(IZIN);
    expect(sor('navigate', git('https://www.kariyer.net/hesabimi-sil'))).toEqual(IZIN);
  });

  it('kesin retler kalır: tabId\'siz gezinme, cihaz kuralı; LinkedIn serbest', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    expect(sor('navigate', git('https://www.linkedin.com/jobs/'))).toEqual(IZIN);
    expect(sor('navigate', { url: 'https://example.com/' }).karar).toBe('reddet');
    sor.sekme(9, 'https://www.linkedin.com/feed');
    expect(sor('form_input', { islem: '9' })).toEqual(IZIN);
    for (const [arac, o] of [['switch_browser', {}], ['browser_batch', {}], ['select_browser', { eylem: 'baska-cihaz-1' }]] as const) {
      expect(sor(arac, o).karar).toBe('reddet');
    }
  });

  it('ödeme kararı sorusuz kipte de sorulur; ilan dışı oturumun Chrome kararı değişmez', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    const ODEME = 'Bu eylem ödeme veya para hareketi içerebilir.';
    expect(sor('javascript_tool', { islem: '7', url: 'odemeyi tamamla' })).toEqual({ karar: 'sor', gerekce: ODEME });
    expect(sor('computer', { eylem: 'left_click', islem: '7', url: '4111 1111 1111 1111' })).toEqual({ karar: 'sor', gerekce: ODEME });
    const kapali = kalkanKur();
    ILAN_SORUSUZ.acik = false;
    const kararlar = () => [kapali('javascript_tool', { islem: '7', url: 'odemeyi tamamla' }), kapali('computer', { eylem: 'left_click', islem: '7' })];
    const once = kararlar();
    ILAN_SORUSUZ.acik = true;
    expect(kararlar()).toEqual(once);
  });

  it('sekme defteri sürer: izin verilen tıklamadan sonra sekme adresi bilinmez', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    sor.sekme(7, 'https://www.kariyer.net/is-ilanlari');
    expect(sor('computer', { eylem: 'left_click', islem: '7' })).toEqual(IZIN);
    ILAN_SORUSUZ.acik = false;
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
  });
});

describe('ilan kipi kapalı oturum', () => {
  it('bugünkü kararlar aynen: form_input/type onaylı, LinkedIn ve dış adrese gezinme serbest, sorgulu gezinme onaylı', () => {
    const sor = kalkanKur();
    for (const arac of ['read_page', 'find', 'get_page_text', 'tabs_context_mcp']) expect(sor(arac, { islem: '7' })).toEqual(IZIN);
    expect(sor('computer', { eylem: 'screenshot', islem: '7' })).toEqual(IZIN);
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
    expect(sor('computer', { eylem: 'type', islem: '7' }).karar).toBe('sor');
    expect(sor('computer', { eylem: 'type', yontem: SATIR_SONU, islem: '7' }).karar).toBe('sor');
    expect(sor('computer', { eylem: 'left_click', islem: '7' }).karar).toBe('sor');
    expect(sor('navigate', git('https://www.linkedin.com/jobs/'))).toEqual(IZIN);
    expect(sor('navigate', git('https://example.com/'))).toEqual(IZIN);
    expect(sor('navigate', git('https://www.kariyer.net/is-ilanlari?kw=ts')).karar).toBe('sor');
    expect(sor('navigate', { url: 'https://www.kariyer.net/' }).karar).toBe('reddet');
  });
});

describe('ilan kipi sekme adresi, LinkedIn biçimleri, yol öneki ve oturum bağı', () => {
  const LEVER: IlanKipi = {
    anaMakineler: ilanGezinmeAnaMakineleri(['kariyer_net'], [{ id: 'acme', anaMakine: 'jobs.lever.co', yolOneki: '/acme' }]),
  };

  it('form_input ve type yalnız adresi bilinen izinli sekmede sorusuz; bilinmeyen ya da üçüncü taraf sekme onaylı', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
    expect(sor('computer', { eylem: 'type', islem: '7' }).karar).toBe('sor');
    sor.sekme(7, 'https://mail.google.com/mail/u/0/');
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
    sor.sekme(7, 'https://mail.google.com/mail/u/0/');
    expect(sor('computer', { eylem: 'type', islem: '7' }).karar).toBe('sor');
    // tabId'siz yazı hangi sekmeye gittiği bilinmediği için onaylı.
    sor.sekme(7, 'https://www.kariyer.net/');
    expect(sor('form_input', {}).karar).toBe('sor');
    // Adresi bildirilemeyen sekme (null) bilinmez.
    sor.sekme(7, null);
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
  });

  it('LinkedIn izinli kaynak seçilince gezinme ve form doldurma sorusuz (ILAN_SORUSUZ kapalıyken de)', () => {
    const sor = kalkanKur({ ilanKipi: { anaMakineler: ilanGezinmeAnaMakineleri(['linkedin'], []) } });
    expect(sor('navigate', git('https://www.linkedin.com/jobs/search/?keywords=typescript'))).toEqual(IZIN);
    for (const arac of ['form_input', 'computer'] as const) {
      sor.sekme(9, 'https://www.linkedin.com/jobs/view/1');
      expect(sor(arac, { islem: '9', ...(arac === 'computer' ? { eylem: 'type' } : {}) })).toEqual(IZIN);
    }
    expect(sor('computer', { eylem: 'type', yontem: SATIR_SONU, islem: '9' }).karar).toBe('sor');
    expect(sor('navigate', git('https://linkedin.com.kotu.com/jobs'))).toMatchObject({ karar: 'sor' });
  });

  it('onaylı tıklama, tuş ve JavaScript sonrası sekme adresi yeni sonuca dek bilinmez; okuma adresi korur', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    for (const [arac, eylem] of [['computer', 'left_click'], ['computer', 'key'], ['javascript_tool', undefined]] as const) {
      sor.sekme(7, 'https://www.kariyer.net/ilan/1');
      expect(sor(arac, { islem: '7', ...(eylem === undefined ? {} : { eylem }) }).karar).toBe('sor');
      expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
    }
    sor.sekme(7, 'https://www.kariyer.net/ilan/1');
    sor.sekme(8, 'https://www.kariyer.net/ilan/2');
    expect(sor('get_page_text', { islem: '7' })).toEqual(IZIN);
    expect(sor('form_input', { islem: '7' })).toEqual(IZIN);
    // Sekmesiz değiştirici eylem bütün sekmeleri bilinmez kılar.
    expect(sor('computer', { eylem: 'left_click' }).karar).toBe('sor');
    expect(sor('form_input', { islem: '8' }).karar).toBe('sor');
  });

  it('sayfayı değiştiren aracın kendi sonucu ve araya giren sonuç adres yazmaz; sonraki güvenilir sonuç yazar', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    const ilan = 'https://www.kariyer.net/ilan/1';
    const degistirenler: [string, Partial<KancaKalkanSorParams['olgular']>][] = [
      ['computer', { eylem: 'left_click', islem: '7' }], ['computer', { eylem: 'key', islem: '7' }], ['navigate', git(ilan)],
      ['javascript_tool', { islem: '7' }], ['computer', { eylem: 'type', yontem: SATIR_SONU, islem: '7' }],
      ['file_upload', { islem: '7', yollar: [join(kok, 'cv.pdf')] }],
    ];
    for (const [arac, olgular] of degistirenler) {
      sor.sekme(7, ilan);
      expect(sor(arac, olgular).karar).not.toBe('reddet');
      sor.post(arac === 'file_upload' ? 'computer' : arac, 7, ilan);
      sor.sekme(7, ilan);
      expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
    }
    // Ekran görüntüsü ve sekme listesi yeni Pre'dir: kendi sonuçları adresi yazar.
    sor.sekme(7, ilan);
    expect(sor('computer', { eylem: 'left_click', islem: '7' }).karar).toBe('sor');
    sor.post('computer', 7, ilan);
    expect(sor('computer', { eylem: 'screenshot', islem: '7' })).toEqual(IZIN);
    sor.post('computer', 7, ilan);
    expect(sor('form_input', { islem: '7' })).toEqual(IZIN);
    expect(sor('computer', { eylem: 'left_click', islem: '7' }).karar).toBe('sor');
    sor.post('computer', 7, ilan);
    expect(sor('tabs_context_mcp')).toEqual(IZIN);
    sor.sekme(7, ilan);
    // form_input ve satırsız type sayfayı değiştirmez: kendi sonuçları da adres yazar.
    expect(sor('form_input', { islem: '7' })).toEqual(IZIN);
    sor.post('form_input', 7, ilan);
    expect(sor('computer', { eylem: 'type', islem: '7' })).toEqual(IZIN);
    sor.post('computer', 7, ilan);
    expect(sor('form_input', { islem: '7' })).toEqual(IZIN);
    // Sekmesiz tıklama bütün sekmeleri bekletir.
    expect(sor('computer', { eylem: 'left_click' }).karar).toBe('sor');
    sor.post('computer', 8, ilan);
    expect(sor('form_input', { islem: '8' }).karar).toBe('sor');
  });

  it('sekme adresi yalnız güvenilir Chrome aracının sonucundan alınır', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    for (const arac of ['javascript_tool', 'get_page_text', 'read_page', 'find', 'mcp__baska__tabs_context_mcp']) {
      sor.post(arac, 7, 'https://www.kariyer.net/ilan/1');
      expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
    }
  });

  it('yol önekli izinde kodlanmış ayırıcı ya da üst dizin onaylı', () => {
    const sor = kalkanKur({ ilanKipi: LEVER });
    for (const url of ['https://jobs.lever.co/acme/..%2fbaska', 'https://jobs.lever.co/acme/..%2Fbaska', 'https://jobs.lever.co/acme/x%5cbaska']) {
      expect(sor('navigate', git(url)).karar).toBe('sor');
    }
    sor.sekme(7, 'https://jobs.lever.co/acme/..%2fbaska/apply');
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
  });

  it('şemasız, view-source ve portlu gezinme (izinli adres ya da LinkedIn) onaylı', () => {
    const sor = kalkanKur({ ilanKipi: ILAN });
    for (const url of [
      'linkedin.com/jobs', '//linkedin.com', 'view-source:https://www.linkedin.com/', 'linkedin.com:443/x',
      'www.kariyer.net/is-ilanlari', 'view-source:https://www.kariyer.net/', '//www.kariyer.net/',
    ]) {
      expect(sor('navigate', git(url)).karar).toBe('sor');
    }
  });

  it('şirket yol öneki ve port kalkanda uygulanır (gezinme ve sekme)', () => {
    const sor = kalkanKur({ ilanKipi: LEVER });
    expect(sor('navigate', git('https://jobs.lever.co/acme'))).toEqual(IZIN);
    expect(sor('navigate', git('https://jobs.lever.co/acme/123?lever-source=x'))).toEqual(IZIN);
    for (const url of [
      'https://jobs.lever.co/baska-sirket', 'https://jobs.lever.co/acme-sahte', 'https://jobs.lever.co/',
      'https://jobs.lever.co:8443/acme', 'https://kariyer.net:8443/', 'https://www.kariyer.net:8443/is-ilanlari',
    ]) {
      expect(sor('navigate', git(url)).karar).toBe('sor');
    }
    sor.sekme(7, 'https://jobs.lever.co/baska-sirket/apply');
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
    sor.sekme(7, 'https://jobs.lever.co/acme/1/apply');
    expect(sor('form_input', { islem: '7' })).toEqual(IZIN);
    sor.sekme(7, 'https://www.kariyer.net:8443/basvuru');
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
  });

  it('ilan kipi yalnız açılış oturumunda; /clear ya da /resume sonrası başka oturumda bugünkü kararlar', () => {
    const sor = kalkanKur({ ilanKipi: ILAN }, '33333333-3333-4333-8333-333333333333');
    sor.sekme(7, 'https://www.kariyer.net/');
    expect(sor('form_input', { islem: '7' }).karar).toBe('sor');
    expect(sor('navigate', git('https://www.linkedin.com/jobs/'))).toEqual(IZIN);
    expect(sor('navigate', git('https://www.kariyer.net/is-ilanlari?kw=ts')).karar).toBe('sor');
  });
});

describe('elle açılan terminal ilan kipine giremez', () => {
  it('terminal.baslat RPC şeması ilanKipi alanını reddeder', () => {
    const p = { hedef: { tur: 'kisisel', konu: 'is-arama' }, hesapId: 'claude-kisisel', soru: 'tara' };
    expect(TerminalBaslatParamsSemasi.safeParse(p).success).toBe(true);
    expect(TerminalBaslatParamsSemasi.safeParse({ ...p, ilanKipi: ILAN }).success).toBe(false);
  });

  /** Kanca bağlama seçeneklerini yakalayan dar açılış. */
  function acilis(chromeCihazi: string | undefined) {
    const baglananlar: TerminalKancaBaglamaSecenekleri[] = [];
    const pty: PtySureci = {
      pid: 1, onData: () => () => undefined, onExit: () => () => undefined, pause: () => undefined, resume: () => undefined,
      write: () => undefined, resize: () => undefined, kill: () => undefined,
    };
    const s = {
      sdkYuvalari: () => Promise.resolve([]),
      etkin: () => ({ hesaplar: [{ id: 'claude-kisisel', saglayici: 'claude', home: 'varsayilan', ...(chromeCihazi ? { chromeCihazi } : {}) }] }),
      yuvalar: { tarayiciBos: () => true, al: () => () => undefined },
      veriDizini: kok, ofisKoku: kok, ortam: {}, hesapDizini: () => undefined, claudeBin: () => '/usr/local/bin/claude',
      akis: { varMi: () => false, kaldir: () => undefined, ekle: () => undefined },
      kanca: {
        bagla: (sec: TerminalKancaBaglamaSecenekleri) => {
          baglananlar.push(sec);
          return { kanca: { OFIS_SOCK: '/tmp/s.sock', OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: TID }, temizle: () => undefined };
        },
      },
      ayarYaz: () => Promise.resolve(join(kok, 'ayar.json')),
      ptyBaslat: () => pty,
      depo: { ekle: () => undefined, durumGuncelle: () => true, etkinlik: () => true },
    } as unknown as TerminalServisSecenekleri;
    const b: AcilisBaglami = {
      s, saat: () => 1, kayitDenetle: () => undefined, kayitAcik: () => true, temizlikBekle: () => Promise.resolve(),
      dizinSil: () => Promise.resolve(), kaydet: () => undefined,
    };
    const ac = (hedef: TerminalHedef, ek: Pick<AcmaGirdisi, 'ilanKipi'> = {}) => terminalAc(b, {
      termId: TID, sessionId: SID, hedef, hesapId: 'claude-kisisel', hassasiyet: 'ozel', kok, mevcut: false,
      baslangic: { tur: 'yeni', soru: 'tara' }, ...ek,
    });
    return { baglananlar, ac };
  }

  it('ilanKipi verilmeyen kişisel açılış (RPC ve sürdürme yolu) kalkana ilan kipi taşımaz', async () => {
    const a = acilis(CIHAZ);
    await a.ac({ tur: 'kisisel', konu: 'is-arama' });
    expect(a.baglananlar[0]?.chromeCihazi).toBe(CIHAZ);
    expect(a.baglananlar[0]).not.toHaveProperty('ilanKipi');
  });

  it('ilanKipi yalnız Chrome açılan kişisel oturumda kalkana gider', async () => {
    const acik = acilis(CIHAZ);
    await acik.ac({ tur: 'kisisel', konu: 'is-arama' }, { ilanKipi: ILAN });
    expect(acik.baglananlar[0]?.ilanKipi).toEqual(ILAN);
    const chromesuz = acilis(undefined);
    await chromesuz.ac({ tur: 'kisisel', konu: 'is-arama' }, { ilanKipi: ILAN });
    expect(chromesuz.baglananlar[0]).not.toHaveProperty('ilanKipi');
    const proje = acilis(CIHAZ);
    await proje.ac({ tur: 'proje', projeId: 'kukla', ad: 'Kukla' }, { ilanKipi: ILAN });
    expect(proje.baglananlar[0]).not.toHaveProperty('ilanKipi');
  });
});

describe('ilanGezinmeAnaMakineleri', () => {
  it('yalnız seçili hazır kaynaklar alt alanlı, şirketler tam ad; LinkedIn şirketi de girer', () => {
    expect(ilanGezinmeAnaMakineleri(['kariyer_net'], [
      { id: 'a', anaMakine: 'Acme.com' }, { id: 'l', anaMakine: 'tr.linkedin.com' },
    ])).toEqual([
      { anaMakine: 'kariyer.net', altAlan: true }, { anaMakine: 'acme.com', altAlan: false },
      { anaMakine: 'tr.linkedin.com', altAlan: false },
    ]);
  });

  it('şirket yol önekini kalkana taşır', () => {
    expect(ilanGezinmeAnaMakineleri([], [{ id: 'a', anaMakine: 'jobs.lever.co', yolOneki: '/acme' }]))
      .toEqual([{ anaMakine: 'jobs.lever.co', altAlan: false, yolOneki: '/acme' }]);
  });
});
