import { TARAYICI_ARAC_ONEKI, type KosuOlayi, type KosuOlayiGovdesi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { ClaudeOnay, type ClaudeAracCagrisi } from '../../../src/adapters/claude/onay.js';
import type { ClaudeAracYaniti, ClaudeQuery } from '../../../src/adapters/claude/sdk.js';
import { BASLANGIC, SONUC, kosu, sahteQuery, sahteSorgu } from './yardimci.js';

const BAGLAYICI = { name: 'takvim', source: 'claudeai' };
// Gerçek get_usage ölçümünün biçimi (23 Kas); hesap bilgisi alınmamalı.
const KULLANIM = {
  subscription_type: 'team',
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 64, resets_at: '2026-11-23T11:40:00Z' },
    seven_day: { utilization: 84, resets_at: '2026-11-27T08:00:00Z' },
    model_scoped: [{ display_name: 'Fable', utilization: 95, resets_at: '2026-11-27T08:00:00Z' }],
    extra_usage: {
      is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, currency: 'USD',
      disabled_reason: 'out_of_credits',
    },
  },
};
const ARAC = 'mcp__takvim__islem';
const ARGUMAN = { action: 'create' };

function aracSecenekleri() {
  return { signal: new AbortController().signal, toolUseID: 'arac-1', mcpServer: BAGLAYICI };
}

describe('Claude onay ve kalkan akışı', () => {
  it.each([true, false])('normal araç çağrısını kartsız onaylar (kalkan: %s)', async kalkan => {
    const degerlendir = vi.fn(() => undefined);
    const yanit = vi.fn();
    const query: ClaudeQuery = ({ options }) => ({
      ...sahteSorgu(),
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        yanit(await options.canUseTool?.('Bash', { command: 'pnpm test' }, aracSecenekleri()));
        yield SONUC;
      },
    });
    const kartlar: KosuOlayi[] = [];
    const adaptor = new ClaudeAdaptor({ query, kalkan: { degerlendir } });
    const kosan = adaptor.baslat(kosu({ kalkan }), olay => {
      if (olay.type === 'waiting_permission') {
        kartlar.push(olay);
        kosan.onayCoz(olay.reqId, false);
      }
    });
    expect(await kosan.bitti).toMatchObject({ durum: 'tamam' });
    expect(yanit).toHaveBeenCalledWith({ behavior: 'allow' });
    expect(kartlar).toEqual([]);
    expect(degerlendir).toHaveBeenCalledTimes(kalkan ? 1 : 0);
  });

  it.each([true, false])('kanca ask kararını tek karta ve tek yanıt olayına taşır (%s)', async izin => {
    const degerlendir = vi.fn((arac: ClaudeAracCagrisi) => arac.girdi.action === 'create'
      ? { tur: 'mcp.dis' as const, ozet: 'Takvim kaydı oluştur' }
      : undefined);
    const aracYaniti = Promise.withResolvers<ClaudeAracYaniti>();
    const query = vi.fn<ClaudeQuery>(({ options }) => ({
      ...sahteSorgu(),
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        const matcher = options.hooks?.PreToolUse[0];
        expect(matcher?.onFailure).toBe('block');
        const kanca = matcher?.hooks[0];
        const sec = aracSecenekleri();
        const girdi = { hook_event_name: 'PreToolUse', tool_name: ARAC, mcp_server: BAGLAYICI };
        expect(await kanca?.({ ...girdi, tool_input: { action: 'list' } }, 'arac-0', sec)).toEqual({});
        expect(await kanca?.({ ...girdi, tool_input: ARGUMAN }, sec.toolUseID, sec)).toEqual({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Takvim kaydı oluştur',
          },
        });
        yield { type: 'assistant', message: { content: [{ type: 'tool_use', name: ARAC, id: sec.toolUseID, input: ARGUMAN }] } };
        const yanit = await options.canUseTool?.(ARAC, ARGUMAN, sec);
        if (yanit) aracYaniti.resolve(yanit);
        yield {
          type: 'user',
          message: { content: [{ type: 'tool_result', tool_use_id: sec.toolUseID, is_error: !izin }] },
        };
        yield SONUC;
      },
    }));
    const adaptor = new ClaudeAdaptor({
      query, kalkan: { degerlendir, askKurallari: () => ['Bash(git push:*)'] },
    });
    const olaylar: KosuOlayi[] = [];
    const kart = Promise.withResolvers<string>();
    const kosan = adaptor.baslat(kosu(), olay => {
      olaylar.push(olay);
      if (olay.type === 'waiting_permission') kart.resolve(olay.reqId);
    });
    const reqId = await kart.promise;
    expect(reqId).toMatch(/^[0-9a-f-]{36}$/);
    kosan.onayCoz('yanlis-istek', !izin);
    kosan.onayCoz(reqId, izin);
    kosan.onayCoz(reqId, !izin);

    const sonuc = await kosan.bitti;
    expect(await aracYaniti.promise).toMatchObject({ behavior: izin ? 'allow' : 'deny' });
    expect(sonuc).toMatchObject({ durum: 'tamam', reddedilenler: izin ? [] : [ARAC] });
    expect(query.mock.calls[0]?.[0].options.settings.permissions).toEqual({ ask: ['Bash(git push:*)'] });
    expect(degerlendir).toHaveBeenLastCalledWith({ ad: ARAC, girdi: ARGUMAN, mcpServer: BAGLAYICI }, expect.any(Object));
    expect(olaylar.filter(o => o.type === 'waiting_permission' || o.type === 'permission_resolved')).toMatchObject([
      { type: 'waiting_permission', reqId, tur: 'mcp.dis', sessionId: 'claude-oturum' },
      { type: 'permission_resolved', reqId, izin },
    ]);
    expect(olaylar.find(o => o.type === 'tool_use' && o.phase === 'end')).toMatchObject({
      ok: izin, ...(izin ? {} : { reddedildi: true }),
    });
  });

  it('PreToolUse değerlendirmesi hata fırlatırsa deny döndürür', async () => {
    const { sorgu } = sahteQuery();
    const query = vi.fn<ClaudeQuery>(() => sorgu);
    const adaptor = new ClaudeAdaptor({
      query,
      kalkan: { async degerlendir() { throw new Error('Kalkan arızası'); } },
    });
    const kosan = adaptor.baslat(kosu(), () => undefined);
    await Promise.resolve();
    const matcher = query.mock.calls[0]?.[0].options.hooks?.PreToolUse[0];
    expect(matcher?.onFailure).toBe('block');
    for (const girdi of [
      { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } },
      { get tool_name() { throw new Error('Bozuk kanca girdisi'); } },
    ]) {
      await expect(matcher?.hooks[0]?.(girdi, 'arac-1', aracSecenekleri())).resolves.toEqual({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Kalkan kararı alınamadı.',
        },
      });
    }
    await kosan.bitti;
  });

  it('kişisel sınıflı araç girdisini kalkan kartına taşımaz', async () => {
    const { query } = sahteQuery();
    const degerlendir = vi.fn(() => ({ tur: 'mcp.dis' as const, ozet: 'kişisel girdi' }));
    const adaptor = new ClaudeAdaptor({ query, kalkan: { degerlendir } });
    const kosan = adaptor.baslat(kosu(), olay => {
      if (olay.type === 'waiting_permission') kosan.onayCoz(olay.reqId, false);
    });
    await Promise.resolve();
    const sdk = query.mock.calls[0]?.[0].options;
    const sec = aracSecenekleri();
    const girdi = { alan: { sinif: 'saglik', deger: 'kanarya' } };
    expect(await sdk?.hooks?.PreToolUse[0]?.hooks[0]?.({ tool_name: ARAC, tool_input: girdi }, sec.toolUseID, sec))
      .toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
    expect(await sdk?.canUseTool?.(ARAC, girdi, sec)).toMatchObject({ behavior: 'deny' });
    expect(degerlendir).not.toHaveBeenCalled();
    await kosan.bitti;
  });

  it.each(['kosu', 'sdk'] as const)('bekleyen kartı %s iptalinde kapatır', async neden => {
    const kart = Promise.withResolvers<void>();
    const yanit = Promise.withResolvers<ClaudeAracYaniti | undefined>();
    const sdkIptal = new AbortController();
    const sorgu = sahteSorgu();
    const query = vi.fn<ClaudeQuery>(({ options }) => ({
      ...sorgu,
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        yanit.resolve(await options.canUseTool?.('Write', { file_path: '/haric' }, {
          ...aracSecenekleri(), signal: sdkIptal.signal, blockedPath: '/haric',
        }));
        yield SONUC;
      },
    }));
    const olaylar: KosuOlayi[] = [];
    const kosan = new ClaudeAdaptor({ query }).baslat(kosu(), olay => {
      olaylar.push(olay);
      if (olay.type === 'waiting_permission') kart.resolve();
    });
    await kart.promise;
    if (neden === 'kosu') await Promise.all([kosan.iptal(), kosan.iptal()]);
    else sdkIptal.abort();
    expect(await yanit.promise).toMatchObject({ behavior: 'deny' });
    expect(await kosan.bitti).toMatchObject(neden === 'kosu' ? { durum: 'iptal' } : { durum: 'tamam', reddedilenler: [] });
    const karar = olaylar.find(o => o.type === 'permission_resolved');
    if (neden === 'sdk') expect(karar).toMatchObject({ izin: false, uzak: true });
    else expect(karar).toBeUndefined();
    expect(sorgu.close).toHaveBeenCalledTimes(1);
  });

  it('koşu sinyali iptalinde kartı kapatır ve yerel ret kaydını korur', async () => {
    const iptal = new AbortController();
    const kart = Promise.withResolvers<string>();
    const onayKapat = vi.fn();
    const ret = vi.fn();
    const degerlendir = () => ({ tur: 'mcp.dis' as const, ozet: 'Araç onayı' });
    const t = kosu();
    const yay = vi.fn((olay: KosuOlayiGovdesi) => {
      if (olay.type === 'waiting_permission') kart.resolve(olay.reqId);
    });
    const onay = new ClaudeOnay(t, iptal.signal, yay, { degerlendir, onayKapat, ret });
    const sec = aracSecenekleri();
    const yanit = onay.canUseTool(ARAC, ARGUMAN, sec);
    const reqId = await kart.promise;
    iptal.abort();
    expect(await yanit).toMatchObject({ behavior: 'deny' });
    expect(onayKapat).toHaveBeenCalledExactlyOnceWith(t, reqId);
    expect(onay.reddedilenler.get(sec.toolUseID)).toBe(ARAC);
    expect(ret).not.toHaveBeenCalled();
    expect(yay).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('uzak yanıt sonrası tarayıcı hatasını araç sonucu belirler (%s)', async hata => {
    const sdkIptal = new AbortController();
    const sec = { ...aracSecenekleri(), signal: sdkIptal.signal };
    const ad = `${TARAYICI_ARAC_ONEKI}navigate`;
    const girdi = { url: 'https://ornek.test/' };
    const onayKapat = vi.fn();
    const ret = vi.fn();
    const tarayiciSonucu = vi.fn();
    const degerlendir = () => ({ tur: 'tarayici' as const, ozet: 'Tarayıcı onayı' });
    const query: ClaudeQuery = ({ options }) => ({
      ...sahteSorgu(),
      async *[Symbol.asyncIterator]() {
        yield BASLANGIC;
        yield { type: 'assistant', message: { content: [{ type: 'tool_use', name: ad, id: sec.toolUseID, input: girdi }] } };
        await options.canUseTool?.(ad, girdi, sec);
        yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: sec.toolUseID, is_error: hata }] } };
        yield SONUC;
      },
    });
    const olaylar: KosuOlayi[] = [];
    const adaptor = new ClaudeAdaptor({ query, kalkan: { degerlendir, onayKapat, ret }, tarayiciSonucu });
    const sonuc = await adaptor.baslat(kosu(), olay => {
      olaylar.push(olay);
      if (olay.type === 'waiting_permission') sdkIptal.abort();
    }).bitti;
    const kart = olaylar.find(o => o.type === 'waiting_permission');
    expect(olaylar.find(o => o.type === 'permission_resolved')).toMatchObject({ reqId: kart?.reqId, izin: false, uzak: true });
    expect(onayKapat).toHaveBeenCalledExactlyOnceWith(expect.any(Object), kart?.reqId);
    expect(ret).not.toHaveBeenCalled();
    expect(sonuc.reddedilenler).toEqual([]);
    expect(tarayiciSonucu).toHaveBeenCalledExactlyOnceWith(expect.any(Object), ad, girdi, '', hata);
    expect(olaylar.find(o => o.type === 'tool_use' && o.phase === 'end')).toMatchObject({ ok: !hata });
  });
});

describe('Claude koşu yaşam döngüsü ve yoklama', () => {
  it('resume kimliğini taşır ve sonuçta arka plan akışını kapatır', async () => {
    const devam = { ...BASLANGIC, session_id: 'eski-oturum' };
    const sonraki = vi.fn();
    const sorgu = sahteSorgu();
    const query = vi.fn<ClaudeQuery>(() => ({
      ...sorgu,
      async *[Symbol.asyncIterator]() {
        yield devam;
        yield { type: 'system', subtype: 'task_started', task_id: 'arka-plan' };
        yield { ...SONUC, session_id: devam.session_id };
        sonraki();
      },
    }));
    const olaylar: KosuOlayi[] = [];
    const sonuc = await new ClaudeAdaptor({ query }).baslat(kosu({ resumeSessionId: devam.session_id }), olay => olaylar.push(olay)).bitti;
    expect(sonuc).toMatchObject({ durum: 'tamam', sessionId: devam.session_id, rapor: 'tamam', kullanim: { costUsd: 0 } });
    expect(query.mock.calls[0]?.[0].options.resume).toBe(devam.session_id);
    expect(olaylar.every(x => x.sessionId === devam.session_id)).toBe(true);
    expect(sonraki).not.toHaveBeenCalled();
    expect(sorgu.close).toHaveBeenCalledTimes(1);
  });

  it('MCP çözümü sürerken iptal edilen koşu query başlatmaz; devam koşusu aynı paneli alır', async () => {
    const { query } = sahteQuery();
    const cozum = Promise.withResolvers<null>();
    const mcpSunuculari = vi.fn(() => cozum.promise);
    const adaptor = new ClaudeAdaptor({ query, calisanAyari: () => ({ coolifyPanel: 'ark', coolifyProje: 'site' }), mcpSunuculari });
    const kosan = adaptor.baslat(kosu(), () => undefined);
    await vi.waitFor(() => expect(mcpSunuculari).toHaveBeenCalledTimes(1));
    const iptal = kosan.iptal();
    cozum.resolve(null);
    await iptal;
    expect(await kosan.bitti).toMatchObject({ durum: 'iptal' });
    expect(query).not.toHaveBeenCalled();

    await adaptor.baslat(kosu({ resumeSessionId: 'eski-oturum' }), () => undefined).bitti;
    expect(mcpSunuculari).toHaveBeenLastCalledWith('ark', 'site');
    expect(query.mock.calls[0]?.[0].options.resume).toBe('eski-oturum');
  });

  it('zaman tavanında sessiz SDK akışını abort edip kapatır', async () => {
    const sorgu = sahteSorgu();
    const askida = Promise.withResolvers<void>();
    const query = vi.fn<ClaudeQuery>(() => ({
      ...sorgu,
      async *[Symbol.asyncIterator]() { await askida.promise; yield SONUC; },
    }));
    try {
      const sonuc = await new ClaudeAdaptor({ query }).baslat(
        kosu({ tavan: { maxTurns: 1, zamanAsimiDk: 0.0001 } }), () => undefined,
      ).bitti;
      expect(sonuc.durum).toBe('zamanAsimi');
      expect(query.mock.calls[0]?.[0].options.abortController.signal.aborted).toBe(true);
      expect(sorgu.close).toHaveBeenCalledTimes(1);
    } finally {
      askida.resolve();
    }
  });

  it.each([
    ['allowed', 'tamam', 'hazir'],
    ['allowed_warning', 'tamam', 'hazir'],
    ['rejected', 'limitli', 'limitli'],
  ])('kota %s durumunu yalnız ilgili hesaba yansıtır', async (status, kosuDurumu, hesapDurumu) => {
    const oran = 0.81;
    const sorgu = sahteSorgu([BASLANGIC, {
      type: 'rate_limit_event',
      rate_limit_info: { status, utilization: oran, resetsAt: 123, overageStatus: 'rejected' },
    }, SONUC]);
    const yoklama = vi.fn(async () => ({ models: [{ value: 'sonnet' }], claude_code_version: 'sahte-surum' }));
    const tokenGirdileri: Promise<IteratorResult<unknown>>[] = [];
    const query = vi.fn<ClaudeQuery>(({ prompt }) => {
      if (typeof prompt === 'string') return sorgu;
      tokenGirdileri.push(Promise.resolve(prompt[Symbol.asyncIterator]().next()));
      return { ...sorgu, initializationResult: yoklama };
    });
    const adaptor = new ClaudeAdaptor({ query, hesapDizini: id => `/hesaplar/${id}` });
    const t = kosu();
    expect(await adaptor.baslat(t, () => undefined).bitti).toMatchObject({ durum: kosuDurumu });
    expect(await adaptor.yokla(t.hesapId)).toEqual({
      hesapId: t.hesapId, durum: hesapDurumu, surum: 'sahte-surum', kotaYuzdesi: 81, resetsAt: 123,
      modeller: [{ deger: 'sonnet', ad: 'sonnet' }],
    });
    expect(await adaptor.yokla('ayri-hesap')).toMatchObject({ durum: 'hazir', not: 'Kota yüzdesi bilinmiyor.' });
    expect(await Promise.all(tokenGirdileri)).toMatchObject([{ done: true }, { done: true }]);
    expect(yoklama).toHaveBeenCalledTimes(2);
    expect(sorgu.supportedModels).not.toHaveBeenCalled();
    expect(query.mock.calls[1]?.[0].options.env.CLAUDE_CONFIG_DIR).toBe('/hesaplar/hesap-1');
  });

  it('model yoklamasına düşer ve SDK kurulum ve oturum hatalarını ayırır', async () => {
    const { query, sorgu } = sahteQuery();
    const adaptor = new ClaudeAdaptor({ query });
    expect(await adaptor.yokla('hesap-1')).toMatchObject({ durum: 'hazir' });
    expect(sorgu.supportedModels).toHaveBeenCalledOnce();

    query.mockImplementationOnce(() => { throw new Error('Native CLI binary for darwin-arm64 not found'); });
    expect(await adaptor.yokla('hesap-1')).toMatchObject({ durum: 'kurulumYok' });

    query.mockImplementationOnce(() => ({ ...sorgu, initializationResult: async () => ({ loggedIn: false }) }));
    expect(await adaptor.yokla('hesap-1')).toMatchObject({ durum: 'oturumYok' });
  });

  it('get_usage pencerelerini yoklamaya ekler; hata ya da kullanılamayan kota yoklamayı düşürmez', async () => {
    const usage = vi.fn(async (): Promise<unknown> => KULLANIM);
    const { query, sorgu } = sahteQuery();
    query.mockImplementation(() => ({ ...sorgu, usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: usage }));
    const adaptor = new ClaudeAdaptor({ query });
    const d = await adaptor.yokla('hesap-1');
    expect(usage).toHaveBeenCalledWith({ skipBehaviors: true });
    expect(d).toMatchObject({ durum: 'hazir', kotaYuzdesi: 95 });
    expect(d.not).toBeUndefined();
    expect(d.pencereler).toEqual([
      { ad: 'five_hour', kullanim: 0.64, sifirlanma: Date.parse('2026-11-23T11:40:00Z') },
      { ad: 'seven_day', kullanim: 0.84, sifirlanma: Date.parse('2026-11-27T08:00:00Z') },
      { ad: 'seven_day_model:Fable', kullanim: 0.95, sifirlanma: Date.parse('2026-11-27T08:00:00Z'), grup: 'Fable' },
    ]);
    expect(d.kredi).toEqual({ etkin: false, bakiye: null, kullanim: null, sinirsiz: false, kapaliNedeni: 'out_of_credits' });
    expect(JSON.stringify(d)).not.toContain('team');
    // Bayrak açıkken CLI get_usage'da rate_limits null döner; yoklama ortamında kapalı, koşuda açık kalır.
    const env = query.mock.calls[0]?.[0].options.env ?? {};
    expect(env['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']).toBeUndefined();
    expect(env).toMatchObject({ DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1' });
    await adaptor.baslat(kosu(), () => undefined).bitti;
    expect(query.mock.calls.at(-1)?.[0].options.env['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']).toBe('1');

    usage.mockRejectedValueOnce(new Error('get_usage desteklenmiyor'));
    const hatali = await adaptor.yokla('hesap-1');
    expect(hatali).toMatchObject({ durum: 'hazir', not: 'Kota yüzdesi bilinmiyor.' });
    expect(hatali.pencereler).toBeUndefined();

    usage.mockResolvedValueOnce({ ...KULLANIM, rate_limits_available: false });
    const kapali = await adaptor.yokla('hesap-1');
    expect(kapali).toMatchObject({ durum: 'hazir' });
    expect(kapali.pencereler).toBeUndefined();
  });

  it('taşıyıcı hatasını redakte ederek bitti üzerinden döndürür', async () => {
    const query: ClaudeQuery = () => { throw new Error('Hata sk-ant-sahte-anahtar-12345'); };
    const olaylar: KosuOlayi[] = [];
    const sonuc = await new ClaudeAdaptor({ query }).baslat(kosu(), olay => olaylar.push(olay)).bitti;
    expect(sonuc).toMatchObject({ durum: 'hata', hata: 'Hata [GİZLİ:anthropic]' });
    expect(olaylar).toMatchObject([{ type: 'error', mesaj: sonuc.hata }]);
  });
});
