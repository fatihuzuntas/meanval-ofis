import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TarayiciAyari } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { TarayiciBaglami } from '../../src/kalkan/tarayiciBaglam.js';
import { tarayiciGezinmeleri, tarayiciKarari, type TarayiciKosuAyari } from '../../src/kalkan/tarayiciKarar.js';

const CIHAZ = '11111111-1111-2222-3333-444455556666';
const SERBEST: TarayiciAyari = { kip: 'serbest', cihaz: CIHAZ };
const ONAYLI: TarayiciAyari = { kip: 'onayli', cihaz: CIHAZ };
const KAPSAM = { cwd: '/proje', ekDizinler: ['/calisan'] };
const ad = (kisa: string) => 'mcp__claude-in-chrome__' + kisa;

function secili(adres = 'https://example.com/form'): TarayiciBaglami {
  const b = new TarayiciBaglami();
  b.cihazSecildi = true;
  b.gezinmeUygula(10, adres);
  return b;
}

function karar(kisa: string, girdi: Record<string, unknown>, b: TarayiciBaglami, ayar: TarayiciKosuAyari = SERBEST, kapsam = KAPSAM) {
  return tarayiciKarari({ ad: ad(kisa), girdi }, ayar, b, kapsam);
}

const tikla = { action: 'left_click', coordinate: [10, 20], tabId: 10 };

describe('tarayıcı kararı', () => {
  it('ayar yoksa tarayıcı kapalı', () => {
    expect(tarayiciKarari({ ad: ad('list_connected_browsers'), girdi: {} }, undefined, secili(), KAPSAM))
      .toEqual({ tur: 'tarayici', ozet: 'Tarayıcı bu koşuda kapalı', izinVerilemez: true });
  });

  it('yalnız sabit cihaz seçilebilir; switch_browser kapalı', () => {
    const b = new TarayiciBaglami();
    expect(karar('list_connected_browsers', {}, b)).toBeUndefined();
    expect(karar('select_browser', { deviceId: CIHAZ }, b)).toBeUndefined();
    expect(karar('select_browser', { deviceId: 'baska-cihaz-1234' }, b)).toEqual({
      tur: 'tarayici', izinVerilemez: true,
      ozet: 'Yalnız bu hesabın tarayıcısı seçilebilir: select_browser deviceId=' + CIHAZ,
    });
    expect(karar('switch_browser', {}, secili())?.izinVerilemez).toBe(true);
    // Karar gerçek bağlamı değiştirmez; seçim sonuç metninden gelir.
    expect(b.cihazSecildi).toBe(false);
  });

  it('seçimden önce diğer araçlar yol gösteren ret alır', () => {
    const b = new TarayiciBaglami();
    expect(karar('navigate', { url: 'https://example.com', tabId: 1 }, b)).toEqual({
      tur: 'tarayici', izinVerilemez: true, ozet: 'Önce select_browser deviceId=' + CIHAZ + ' çağır',
    });
  });

  it('serbest kipte okuma, gezinme ve normal tıklama serbest', () => {
    const b = secili();
    expect(karar('tabs_context_mcp', { createIfEmpty: true }, b)).toBeUndefined();
    expect(karar('navigate', { url: 'https://example.com/is-ilani', tabId: 10 }, b)).toBeUndefined();
    expect(karar('get_page_text', { tabId: 10 }, b)).toBeUndefined();
    expect(karar('computer', tikla, b)).toBeUndefined();
    expect(karar('form_input', { ref: 'r1', value: 'Merhaba', tabId: 10 }, b)).toBeUndefined();
    expect(karar('navigate', { url: 'https://example.com/checkout', tabId: 10 }, b)).toBeUndefined();
  });

  it('ödeme adresli sekmede tıklama ödeme kartı, güvenlik adresinde tarayıcı kartı', () => {
    expect(karar('computer', tikla, secili('https://shop.example.com/checkout'))).toEqual({
      tur: 'odeme', ozet: 'Ödeme şüphesi · computer:left_click · https://shop.example.com/checkout',
    });
    expect(karar('computer', tikla, secili('https://example.com/settings/password?x=1'))).toEqual({
      tur: 'tarayici', ozet: 'Hesap güvenliği · computer:left_click · https://example.com/settings/password',
    });
    expect(karar('navigate', { url: 'https://example.com/account/delete', tabId: 10 }, secili())).toMatchObject({
      tur: 'tarayici', ozet: 'Hesap silme · navigate · https://example.com/account/delete',
    });
  });

  it('onaylı kipte yazma kart, okuma ve gezinme serbest', () => {
    const b = secili();
    expect(karar('computer', tikla, b, ONAYLI)).toEqual({
      tur: 'tarayici', ozet: 'Onaylı kip · computer:left_click · https://example.com/form',
    });
    expect(karar('computer', { action: 'screenshot', tabId: 10 }, b, ONAYLI)).toBeUndefined();
    expect(karar('navigate', { url: 'https://example.com/a', tabId: 10 }, b, ONAYLI)).toBeUndefined();
    expect(karar('get_page_text', { tabId: 10 }, b, ONAYLI)).toBeUndefined();
  });

  it('adresi gözlenmemiş sekmede ve bilinmeyen araçta kart', () => {
    const b = new TarayiciBaglami();
    b.cihazSecildi = true;
    expect(karar('computer', { action: 'type', text: 'x', tabId: 99 }, b)?.ozet).toContain('adres bilinmiyor');
    expect(karar('yeni_arac', {}, secili())).toMatchObject({ tur: 'tarayici', ozet: expect.stringContaining('Bilinmeyen tarayıcı aracı') });
  });

  it('batch içinde navigate(checkout) + tıklama kart; bozuk batch kart', () => {
    const b = secili();
    const batch = { actions: [
      { name: 'navigate', input: { url: 'https://shop.example.com/checkout', tabId: 10 } },
      { name: ad('computer'), input: tikla },
    ] };
    expect(karar('browser_batch', batch, b)?.tur).toBe('odeme');
    // Benzetim gerçek bağlamı değiştirmez.
    expect(b.sekme(10)?.adres).toBe('https://example.com/form');
    expect(karar('browser_batch', { actions: [{ name: 'navigate', input: { url: 'https://example.com/b', tabId: 10 } },
      { name: 'mcp__claude-in-chrome__get_page_text', input: { tabId: 10 } }] }, b)).toBeUndefined();
    for (const bozuk of [{}, { actions: 'x' }, { actions: [] }, { actions: [1] }, { actions: [{ name: 'navigate', input: 'x' }] },
      { actions: [{ name: 'browser_batch', input: { actions: [] } }] }, { actions: Array(51).fill({ name: 'find', input: {} }) }]) {
      expect(karar('browser_batch', bozuk, b)).toMatchObject({ tur: 'tarayici' });
    }
    expect(karar('browser_batch', { actions: [{ name: 'switch_browser', input: {} }] }, b)?.izinVerilemez).toBe(true);
    expect(tarayiciGezinmeleri({ ad: ad('browser_batch'), girdi: batch })).toEqual([{ tabId: 10, url: 'https://shop.example.com/checkout' }]);
  });

  it('batch içinde tıklamadan sonra ikinci yazma eylemi izin verilemez; yazı ve okuma serbest', () => {
    const b = secili('https://shop.example.com/urun/1');
    const iki = { actions: [{ name: 'computer', input: tikla }, { name: 'computer', input: tikla }] };
    expect(karar('browser_batch', iki, b)).toMatchObject({ izinVerilemez: true, ozet: expect.stringContaining('ayrı çağrıyla') });
    const enter = { actions: [{ name: 'computer', input: { action: 'type', text: 'ara\n', tabId: 10 } },
      { name: 'computer', input: { action: 'key', text: 'Return', tabId: 10 } }] };
    expect(karar('browser_batch', enter, b)?.izinVerilemez).toBe(true);
    const normal = { actions: [
      { name: 'computer', input: { action: 'left_click', coordinate: [1, 1], tabId: 10 } },
      { name: 'computer', input: { action: 'screenshot', tabId: 10 } },
      { name: 'get_page_text', input: { tabId: 10 } },
    ] };
    expect(karar('browser_batch', normal, b)).toBeUndefined();
    const form = { actions: [
      { name: 'form_input', input: { ref: 'r1', value: 'Kullanıcı', tabId: 10 } },
      { name: 'computer', input: { action: 'type', text: 'Merhaba', tabId: 10 } },
      { name: 'computer', input: { action: 'left_click', coordinate: [5, 5], tabId: 10 } },
    ] };
    expect(karar('browser_batch', form, b)).toBeUndefined();
  });

  it('dosya yükleme: kapsam içi serbest, dışı kart, hassas yol izin verilemez', () => {
    const b = secili();
    expect(karar('file_upload', { paths: ['/proje/cv.pdf'], ref: 'r1', tabId: 10 }, b)).toBeUndefined();
    expect(karar('file_upload', { paths: ['/Users/x/Belgeler/cv.pdf'], tabId: 10 }, b)).toMatchObject({
      tur: 'tarayici', ozet: 'Dosya yükleme · file_upload · https://example.com/form',
    });
    expect(karar('file_upload', { ref: 'r1', tabId: 10 }, b)?.ozet).toContain('Dosya yükleme');
    expect(karar('file_upload', { paths: ['/proje/.env'], tabId: 10 }, b)?.izinVerilemez).toBe(true);
    expect(karar('file_upload', { paths: ['~/.ssh/id_ed25519'], tabId: 10 }, b)?.izinVerilemez).toBe(true);
  });

  it('dosya yükleme sembolik bağın gerçek hedefini denetler', () => {
    const kok = realpathSync(mkdtempSync(join(tmpdir(), 'tarayici-yukle-')));
    try {
      const proje = join(kok, 'proje');
      const dis = join(kok, 'dis');
      mkdirSync(proje);
      mkdirSync(join(dis, '.ssh'), { recursive: true });
      writeFileSync(join(dis, 'gizli.pem'), 'x');
      writeFileSync(join(dis, '.ssh', 'id_ed25519'), 'x');
      writeFileSync(join(proje, 'cv.pdf'), 'x');
      symlinkSync(join(dis, 'gizli.pem'), join(proje, 'bag.pem'));
      symlinkSync(join(dis, '.ssh'), join(proje, 'anahtar'));
      const kapsam = { cwd: proje, ekDizinler: [] };
      const b = secili();
      expect(karar('file_upload', { paths: [join(proje, 'cv.pdf')], tabId: 10 }, b, SERBEST, kapsam)).toBeUndefined();
      expect(karar('file_upload', { paths: [join(proje, 'bag.pem')], tabId: 10 }, b, SERBEST, kapsam)?.ozet).toContain('Dosya yükleme');
      expect(karar('file_upload', { paths: [join(proje, 'anahtar', 'id_ed25519')], tabId: 10 }, b, SERBEST, kapsam)?.izinVerilemez)
        .toBe(true);
    } finally {
      rmSync(kok, { recursive: true, force: true });
    }
  });

  it('girdide kart numarası ya da IBAN kart açar ve değer özete girmez', () => {
    const b = secili();
    const kartNo = '4111 1111 1111 1111';
    const sonuc = karar('computer', { action: 'type', text: kartNo, tabId: 10 }, b);
    expect(sonuc?.tur).toBe('odeme');
    expect(sonuc?.ozet).not.toContain('4111');
    const iban = karar('form_input', { ref: 'r2', value: 'TR33 0006 1005 1978 6457 8413 26', tabId: 10 }, b);
    expect(iban?.tur).toBe('odeme');
    expect(iban?.ozet).not.toContain('TR33');
  });

  it('javascript_tool her kipte kart; özette kod kısaltılır, hassas koşuda kod ve adres yok', () => {
    const b = secili();
    for (const kod of ["fetch('/api/account',{method:'DELETE'})", "document.querySelector('input[type=password]').value", 'document.title']) {
      expect(karar('javascript_tool', { text: kod, tabId: 10 }, b)).toMatchObject({
        tur: 'tarayici', ozet: expect.stringContaining('JavaScript · javascript_tool: '),
      });
      expect(karar('javascript_tool', { text: kod, tabId: 10 }, b, ONAYLI)?.tur).toBe('tarayici');
    }
    expect(karar('javascript_tool', { text: 'x'.repeat(500), tabId: 10 }, b)?.ozet.length).toBeLessThanOrEqual(200);
    expect(karar('javascript_tool', { text: 'document.title', tabId: 10 }, b, { ...SERBEST, hassas: true }))
      .toEqual({ tur: 'tarayici', ozet: 'JavaScript · javascript_tool · adres gizli' });
    expect(karar('javascript_tool', { text: 'x()', tabId: 10 }, secili('https://shop.example.com/checkout'))?.tur).toBe('odeme');
  });

  it('hassas koşuda kart özetine adres girmez', () => {
    expect(karar('computer', tikla, secili('https://shop.example.com/checkout'), { ...SERBEST, hassas: true }))
      .toEqual({ tur: 'odeme', ozet: 'Ödeme şüphesi · computer:left_click · adres gizli' });
  });

  it("tabId'siz navigate izin verilemez; onaylı kipte sorgulu navigate kart", () => {
    const b = secili();
    expect(karar('navigate', { url: 'https://example.com/' }, b)?.izinVerilemez).toBe(true);
    expect(tarayiciGezinmeleri({ ad: ad('navigate'), girdi: { url: 'https://example.com/' } })).toEqual([]);
    expect(karar('navigate', { url: 'https://example.com/unsubscribe?confirm=1', tabId: 10 }, b, ONAYLI))
      .toMatchObject({ tur: 'tarayici', ozet: expect.stringContaining('Onaylı kip · navigate') });
    expect(karar('navigate', { url: 'https://example.com/unsubscribe?confirm=1', tabId: 10 }, b)).toBeUndefined();
  });

  it('gif_creator: kayıt serbest; export onaylı kipte kart, hassas koşuda izin verilemez', () => {
    const b = secili();
    expect(karar('gif_creator', { action: 'start_recording', tabId: 10 }, b, ONAYLI)).toBeUndefined();
    expect(karar('gif_creator', { action: 'export', tabId: 10 }, b)).toBeUndefined();
    expect(karar('gif_creator', { action: 'export', tabId: 10 }, b, ONAYLI)?.ozet).toContain('Onaylı kip');
    expect(karar('gif_creator', { action: 'export', tabId: 10 }, b, { ...SERBEST, hassas: true })?.izinVerilemez).toBe(true);
  });
});
