import { readFileSync, readdirSync } from 'node:fs';
import { KosuOlayiSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { ClaudeOlayEsleyici } from '../../../src/adapters/claude/olay.js';
import { claudeGirdisi } from '../../../src/adapters/claude/tablo.js';
import { Normalizer } from '../../../src/adapters/ortak/normalizer.js';
import { kosu } from './yardimci.js';

const DIZIN = new URL('../../../../../fixtures/providers/claude/', import.meta.url);
const kayitlar = readdirSync(DIZIN).filter(ad => ad.endsWith('.jsonl')).sort();
const satirlar = (ad: string) => readFileSync(new URL(ad, DIZIN), 'utf8').trimEnd().split('\n');

function oynat(ad: string) {
  const esleyici = new ClaudeOlayEsleyici();
  const normalizer = new Normalizer({ provider: 'claude', accountId: 'hesap', runId: 'kosu', simdi: () => 3 });
  return satirlar(ad).flatMap(satir => {
    const govdeler = esleyici.esle(JSON.parse(satir) as unknown);
    if (esleyici.sessionId) normalizer.oturumAyarla(esleyici.sessionId);
    return govdeler.map(govde => normalizer.normalle(govde));
  });
}

describe('S1 Claude kayıtları', () => {
  it('24 dosyadaki 154 satırı kapsar', () => {
    expect(kayitlar).toHaveLength(24);
    expect(kayitlar.flatMap(satirlar)).toHaveLength(154);
  });

  it.each(kayitlar)('%s kaydını ortak olay sözleşmesine eşler', ad => {
    const olaylar = oynat(ad);
    expect(olaylar.filter(o => o.type === 'usage')).toHaveLength(1);
    expect(olaylar.filter(o => o.type === 'done' || o.type === 'error')).toHaveLength(1);
    for (const [seq, olay] of olaylar.entries()) {
      expect(KosuOlayiSemasi.parse(olay)).toEqual(olay);
      expect(olay).toMatchObject({ provider: 'claude', runId: 'kosu', accountId: 'hesap', seq, ts: 3 });
      expect(olay.sessionId).toBeTruthy();
    }
    for (const satir of satirlar(ad)) {
      for (const { govde, sessionId } of claudeGirdisi.parseEvent(satir)) {
        expect(KosuOlayiSemasi.safeParse({ ...govde, provider: 'claude', accountId: 'hesap', runId: 'kosu', seq: 0, ts: 3, sessionId }).success).toBe(true);
      }
    }
  });

  it('araç çiftlerini kimlikle bağlar, SDK retlerini rapora ekler', () => {
    const olaylar = oynat('06-canusetool-attribution.jsonl');
    const araclar = olaylar.filter(x => x.type === 'tool_use');
    expect(araclar).toHaveLength(10);
    for (const [index, baslangic] of araclar.entries()) {
      if (index % 2 === 1) continue;
      expect(baslangic).toMatchObject({ ad: 'Bash', kind: 'command', phase: 'start' });
      expect(araclar[index + 1]).toMatchObject({ ad: 'Bash', kind: 'command', phase: 'end', araId: baslangic.araId });
    }
    expect(araclar[3]).toMatchObject({ ok: false });
    expect(olaylar.at(-1)).toMatchObject({ type: 'done', reddedilenler: ['Bash'] });
  });

  it('arka plan görevi için tek başlangıç ve tek duruş üretir', () => {
    const olaylar = oynat('09-pid-iptal.jsonl');
    const gorev = olaylar.filter(o => o.type === 'tool_use' && o.ad === 'local_bash');
    expect(gorev).toMatchObject([
      { type: 'tool_use', phase: 'start', kind: 'command', araId: 'bu43m0eg2' },
      { type: 'tool_use', phase: 'end', kind: 'command', araId: 'bu43m0eg2', ok: false },
    ]);
    expect(olaylar.indexOf(gorev[1]!)).toBeGreaterThan(olaylar.findIndex(o => o.type === 'done'));
  });

  it('gizli Haiku çağrısını ve resume sonrası kullanım farkını hesaba katar', () => {
    const opus = oynat('08-model-opus.jsonl').find(o => o.type === 'usage');
    expect(opus).toMatchObject({ in: 1181, out: 24, cache: 643, costUsd: 0.0053793999999999995 });
    const devam = oynat('10b-resume-devam.jsonl').find(o => o.type === 'usage');
    expect(devam).toMatchObject({ in: 2, out: 11, cache: 744, costUsd: 0.00015450000000000001 });
  });

  it('başarı alt türündeki model hatasını ve olmayan oturumu hata olarak gösterir', () => {
    const model = oynat('08-model-claude-yok-9-9.jsonl');
    expect(model.find(o => o.type === 'error')).toMatchObject({ kod: 'model_not_found', kurtarilabilir: false });
    const oturum = oynat('10c-resume-yok.jsonl');
    expect(oturum.at(-1)).toMatchObject({ type: 'error', mesaj: expect.stringContaining('No conversation found') });
  });

  it('bozuk kota pencerelerini atlar ve geçerli alanlardan ana pencereyi tamamlar', () => {
    const esleyici = new ClaudeOlayEsleyici();
    const olaylar = esleyici.esle({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed_warning', rateLimitType: 'seven_day', utilization: '0.8', overageStatus: 'rejected',
        unifiedWindows: {
          five_hour: { status: 'allowed', utilization: 0.33, resetsAt: Infinity },
          seven_day: { status: 'allowed', utilization: 0.8, resetsAt: 125 },
          overage: { status: 'bozuk' }, gecersiz: ['allowed'], bos: null,
        },
      },
    });
    expect(olaylar).toEqual([
      { type: 'rate_limit', window: 'five_hour', status: 'allowed', utilization: 0.33 },
      { type: 'rate_limit', window: 'seven_day', status: 'allowed_warning', utilization: 0.8, resetsAt: 125 },
    ]);
    expect(esleyici.kota).toEqual(olaylar[1]);
    expect(esleyici.esle({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: false } })).toEqual([]);
    expect(claudeGirdisi.parseEvent('{')).toEqual([]);
  });

  it('terminal devam argümanlarını hazırlar ve koşuyu SDK taşıyıcısına bırakır', () => {
    expect(claudeGirdisi.resumeArgs(kosu({ resumeSessionId: 'oturum-2' }))).toEqual(['--resume', 'oturum-2']);
    expect(() => claudeGirdisi.resumeArgs(kosu())).toThrow('oturum kimliği');
    expect(() => claudeGirdisi.resumeArgs(kosu({ resumeSessionId: '--farkli-secenek' }))).toThrow('oturum kimliği');
    expect(() => claudeGirdisi.headlessArgs(kosu())).toThrow('Agent SDK');
  });
});

describe('Claude bilgi olayları', () => {
  const normalle = (mesajlar: readonly unknown[]) => {
    const esleyici = new ClaudeOlayEsleyici();
    const normalizer = new Normalizer({ provider: 'claude', accountId: 'hesap', runId: 'kosu', simdi: () => 5 });
    return mesajlar.flatMap((m) => {
      const govdeler = esleyici.esle(m);
      if (esleyici.sessionId) normalizer.oturumAyarla(esleyici.sessionId);
      return govdeler.map((g) => normalizer.normalle(g));
    });
  };

  it('compact_boundary elle/otomatik sıkıştırma bilgisini token sayılarıyla üretir', () => {
    const olaylar = normalle([
      {
        type: 'system', subtype: 'compact_boundary', session_id: 's-1',
        compact_metadata: { trigger: 'manual', pre_tokens: 703, post_tokens: 764, duration_ms: 3479 },
      },
      {
        type: 'system', subtype: 'compact_boundary', session_id: 's-1',
        compact_metadata: { trigger: 'auto', pre_tokens: 120_000 },
      },
    ]);
    expect(olaylar).toMatchObject([
      { type: 'bilgi', tur: 'sikistirma', metin: 'Bağlam özetlendi (elle)', onceToken: 703, sonraToken: 764 },
      { type: 'bilgi', tur: 'sikistirma', metin: 'Bağlam özetlendi (otomatik)', onceToken: 120_000 },
    ]);
    expect(olaylar[1]).not.toHaveProperty('sonraToken');
  });

  it('init içindeki failed ve needs-auth MCP sunucularını redakte edip 100 karakterle sınırlayarak bildirir', () => {
    const sir = 'sk-ant-api03-SAHTEsahteSAHTEsahte1234567890';
    const uzunAd = `${'m'.repeat(130)}`;
    const olaylar = normalle([{
      type: 'system', subtype: 'init', session_id: 's-2',
      mcp_servers: [
        { name: 'ok-sunucu', status: 'connected' },
        { name: 'bekleyen', status: 'pending' },
        { name: `gizli ${sir}`, status: 'failed' },
        { name: uzunAd, status: 'needs-auth' },
      ],
    }]);
    expect(olaylar).toHaveLength(3);
    expect(olaylar[0]).toMatchObject({ type: 'started' });
    const mcp1 = olaylar[1];
    const mcp2 = olaylar[2];
    expect(mcp1).toMatchObject({ type: 'bilgi', tur: 'mcp' });
    expect(mcp1 && mcp1.type === 'bilgi' ? mcp1.metin : '').toContain('MCP bağlanamadı:');
    expect(mcp1 && mcp1.type === 'bilgi' ? mcp1.metin : '').toContain('(failed)');
    expect(mcp1 && mcp1.type === 'bilgi' ? mcp1.metin : '').not.toContain(sir);
    expect(mcp2).toMatchObject({
      type: 'bilgi', tur: 'mcp', metin: `MCP bağlanamadı: ${'m'.repeat(100)} (needs-auth)`,
    });
  });

  it('TodoWrite için hem tool_use hem bilgi/yapilacaklar üretir, sınırları ve redaksiyonu uygular', () => {
    const sir = 'sk-ant-api03-SAHTEsahteSAHTEsahte1234567890';
    const fazla = Array.from({ length: 55 }, (_, i) => ({
      content: i === 0 ? `Anahtar ${sir}` : i === 1 ? 'x'.repeat(600) : `Madde ${i}`,
      status: i % 3 === 0 ? 'pending' : i % 3 === 1 ? 'in_progress' : 'completed',
      activeForm: `Çalışıyor ${i}`,
    }));
    const olaylar = normalle([{
      type: 'assistant', session_id: 's-3',
      message: {
        content: [{
          type: 'tool_use', id: 'tu-1', name: 'TodoWrite',
          input: { todos: [{ content: '', status: 'pending' }, { content: 'geçersiz', status: 'unknown' },
            { content: 'prototip', status: 'constructor' }, ...fazla] },
        }],
      },
    }]);
    expect(olaylar).toHaveLength(2);
    expect(olaylar[0]).toMatchObject({ type: 'tool_use', phase: 'start', ad: 'TodoWrite', araId: 'tu-1' });
    const bilgi = olaylar[1];
    expect(bilgi).toMatchObject({ type: 'bilgi', tur: 'yapilacaklar', metin: 'Yapılacaklar güncellendi' });
    if (!bilgi || bilgi.type !== 'bilgi' || !bilgi.yapilacaklar) throw new Error('yapilacaklar eksik');
    expect(bilgi.yapilacaklar).toHaveLength(50);
    expect(bilgi.yapilacaklar[0]?.metin).not.toContain(sir);
    expect(bilgi.yapilacaklar[0]?.durum).toBe('bekliyor');
    expect(bilgi.yapilacaklar[1]?.metin).toHaveLength(500);
    expect(bilgi.yapilacaklar[1]?.durum).toBe('suruyor');
    expect(bilgi.yapilacaklar[2]).toEqual({ metin: 'Madde 2', durum: 'bitti' });
  });
});
