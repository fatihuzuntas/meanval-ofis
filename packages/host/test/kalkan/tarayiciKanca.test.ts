import type { KosuOlayiGovdesi, KosuTanimi, TarayiciAyari } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeOnay } from '../../src/adapters/claude/onay.js';
import type { KalkanAyari } from '../../src/kalkan/desenler.js';
import { kalkanKancalariKur } from '../../src/kalkan/kancalar.js';
import type { KalkanServisi } from '../../src/kalkan/servis.js';
import { kosu } from '../adapters/claude/yardimci.js';

const CIHAZ = '11111111-1111-2222-3333-444455556666';
const AYAR: TarayiciAyari = { kip: 'serbest', cihaz: CIHAZ };
const ad = (kisa: string) => 'mcp__claude-in-chrome__' + kisa;
const KAYNAK = { name: 'claude-in-chrome', source: 'dynamic' };
const OZET = { durum: 'tamam' as const, rapor: '', cikisKodu: 0, reddedilenler: [] };

function sahteServis() {
  const servis = {
    oneriler: { kosuBasladi: vi.fn(), kosuBitti: vi.fn() },
    kosuBitti: vi.fn(async () => undefined),
    claudeOnayAc: vi.fn(),
    claudeOnayKapat: vi.fn(),
    ret: vi.fn(),
  };
  return { servis, kalkan: servis as unknown as KalkanServisi };
}

async function kur(etkinAyar: () => KalkanAyari = () => ({}), ayar: TarayiciAyari | null = AYAR) {
  const { servis, kalkan } = sahteServis();
  const t: KosuTanimi = kosu();
  const k = kalkanKancalariKur(kalkan, etkinAyar, undefined, () => ayar ?? undefined);
  await k.once?.(t);
  const olaylar: KosuOlayiGovdesi[] = [];
  const onay = new ClaudeOnay(t, new AbortController().signal, o => { olaylar.push(o); }, k.claudeKalkan);
  const sec = (id: string) => ({ signal: new AbortController().signal, toolUseID: id, mcpServer: KAYNAK });
  const kanca = (kisa: string, girdi: Record<string, unknown>, id = kisa) =>
    onay.preToolUse({ tool_name: ad(kisa), tool_input: girdi, tool_use_id: id, mcp_server: KAYNAK }, id, sec(id));
  /** Araç çalıştı varsayılır: sonucu bağlama işle. */
  const sonuc = (kisa: string, girdi: Record<string, unknown>, metin: string) => k.tarayiciSonucu(t, ad(kisa), girdi, metin, false);
  const sec2 = async () => {
    await kanca('select_browser', { deviceId: CIHAZ });
    sonuc('select_browser', { deviceId: CIHAZ }, 'Selected browser "Browser 1".');
  };
  return { k, t, onay, olaylar, servis, sec, kanca, sonuc, sec2 };
}

describe('tarayıcı kalkan kancası', () => {
  it('yanlış cihazda deny ve yol gösteren neden', async () => {
    const { kanca, servis } = await kur();
    expect(await kanca('select_browser', { deviceId: 'baska-cihaz-1234' })).toEqual({ hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: 'deny',
      permissionDecisionReason: 'Yalnız bu hesabın tarayıcısı seçilebilir: select_browser deviceId=' + CIHAZ,
    } });
    expect(servis.ret).toHaveBeenCalledOnce();
    expect(await kanca('select_browser', { deviceId: CIHAZ })).toEqual({});
    expect((await kanca('navigate', { url: 'https://example.com', tabId: 1 })).hookSpecificOutput?.permissionDecisionReason)
      .toBe('Önce select_browser deviceId=' + CIHAZ + ' çağır');
  });

  it('ödeme sekmesinde tıklama ask, canUseTool ödeme kartı açar ve onayla geçer', async () => {
    const { kanca, sonuc, sec2, onay, olaylar, servis, sec } = await kur();
    await sec2();
    const git = { url: 'https://shop.example.com/checkout', tabId: 7 };
    expect(await kanca('navigate', git)).toEqual({});
    sonuc('navigate', git, 'Navigated to https://shop.example.com/checkout');
    const tikla = { action: 'left_click', coordinate: [1, 2], tabId: 7 };
    expect((await kanca('computer', tikla)).hookSpecificOutput?.permissionDecision).toBe('ask');
    const izin = onay.canUseTool(ad('computer'), tikla, sec('c1'));
    await vi.waitFor(() => expect(olaylar.some(o => o.type === 'waiting_permission')).toBe(true));
    const bekleyen = olaylar.find(o => o.type === 'waiting_permission');
    expect(bekleyen).toMatchObject({ tur: 'odeme', ozet: 'Ödeme şüphesi · computer:left_click · https://shop.example.com/checkout' });
    expect(servis.claudeOnayAc).toHaveBeenCalledOnce();
    if (bekleyen?.type !== 'waiting_permission') throw new Error('kart yok');
    onay.onayCoz(bekleyen.reqId, true);
    expect(await izin).toEqual({ behavior: 'allow' });
  });

  it('normal sayfada tıklama serbest', async () => {
    const { kanca, sonuc, sec2, onay, sec } = await kur();
    await sec2();
    sonuc('tabs_context_mcp', { createIfEmpty: true },
      JSON.stringify({ availableTabs: [{ tabId: 3, title: 'İlan', url: 'https://example.com/ilan' }], tabGroupId: 1 }));
    const tikla = { action: 'left_click', coordinate: [1, 2], tabId: 3 };
    expect(await kanca('computer', tikla)).toEqual({});
    expect(await onay.canUseTool(ad('computer'), tikla, sec('c2'))).toEqual({ behavior: 'allow' });
  });

  it("kalkan.cikar ['mcp.dis'] tarayıcı kartını kaldırmaz", async () => {
    const { kanca, sonuc, sec2 } = await kur(() => ({ cikar: ['mcp.dis', 'claude-in-chrome'] }));
    await sec2();
    sonuc('navigate', { tabId: 4 }, 'Navigated to https://example.com/settings/password');
    expect((await kanca('computer', { action: 'type', text: 'x', tabId: 4 })).hookSpecificOutput?.permissionDecision).toBe('ask');
  });

  it('ayar yoksa tarayıcı araçları reddedilir', async () => {
    const { kanca } = await kur(() => ({}), null);
    expect((await kanca('list_connected_browsers', {})).hookSpecificOutput).toMatchObject({
      permissionDecision: 'deny', permissionDecisionReason: 'Tarayıcı bu koşuda kapalı',
    });
  });

  it('sonra() bağlamı siler ve ek talimat tarayıcı satırlarını içerir', async () => {
    const { k, t, kanca, sec2 } = await kur();
    expect(k.ekTalimat?.(t)).toContain('select_browser\'ı deviceId ' + CIHAZ);
    expect(k.ekTalimat?.(kosu({ kalkan: false }))).not.toContain('select_browser');
    await sec2();
    expect(await kanca('get_page_text', { tabId: 1 })).toEqual({});
    await k.sonra?.(t, OZET);
    expect((await kanca('get_page_text', { tabId: 1 })).hookSpecificOutput?.permissionDecisionReason).toBe('Tarayıcı bu koşuda kapalı');
    expect(() => k.tarayiciSonucu(t, ad('select_browser'), undefined, 'Selected browser "B".', false)).not.toThrow();
  });

  it('kalkansız ya da tam erişimsiz koşuda tarayıcı aracı reddedilir', async () => {
    const { kalkan } = sahteServis();
    const k = kalkanKancalariKur(kalkan, () => ({}), undefined, () => AYAR);
    for (const t of [kosu({ erisim: 'salt-okunur' }), kosu({ kalkan: false })]) {
      expect(await k.claudeKalkan.degerlendir({ ad: ad('get_page_text'), girdi: { tabId: 1 } }, t)).toMatchObject({ izinVerilemez: true });
    }
  });

  it('ayar her kararda yeniden okunur: süren koşuda onaylıya çekmek ve kapatmak işler', async () => {
    let ayar: TarayiciAyari | null = AYAR;
    const { servis, kalkan } = sahteServis();
    const t = kosu();
    const k = kalkanKancalariKur(kalkan, () => ({}), undefined, () => ayar ?? undefined);
    await k.once?.(t);
    expect(servis.oneriler.kosuBasladi).toHaveBeenCalled();
    const degerlendir = async (kisa: string, girdi: Record<string, unknown>) =>
      await k.claudeKalkan.degerlendir({ ad: ad(kisa), girdi }, t);
    expect(await degerlendir('select_browser', { deviceId: CIHAZ })).toBeUndefined();
    k.tarayiciSonucu(t, ad('select_browser'), { deviceId: CIHAZ }, 'Selected browser "Browser 1".', false);
    k.tarayiciSonucu(t, ad('navigate'), { tabId: 3, url: 'https://example.com/ilan' }, 'Navigated to https://example.com/ilan', false);
    const tikla = { action: 'left_click', coordinate: [1, 2], tabId: 3 };
    expect(await degerlendir('computer', tikla)).toBeUndefined();
    ayar = { kip: 'onayli', cihaz: CIHAZ };
    expect((await degerlendir('computer', tikla))?.ozet).toContain('Onaylı kip');
    ayar = null;
    expect(await degerlendir('computer', tikla)).toMatchObject({ izinVerilemez: true, ozet: 'Tarayıcı bu koşuda kapalı' });
  });
});
