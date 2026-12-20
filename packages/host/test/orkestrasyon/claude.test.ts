// Gerçek Claude taşıyıcısı + sahte SDK `query` ile orkestrasyon: koşu içi rate_limit_event kota
// göstergesini besler, allowed_warning limitli yapmaz, rejected aynı hesabı bekletir (kabul 8, 18).
import { rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeAdaptor } from '../../src/adapters/claude/claudeAdaptor.js';
import { BASLANGIC, sahteQuery } from '../adapters/claude/yardimci.js';
import { bekle, durum, geciciDizin, kayit, kur, SAHTE_SIR, SIR_DESENI, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const sonuc = (metin: string) => ({
  type: 'result', subtype: 'success', is_error: false, result: metin, total_cost_usd: 0.0123,
  usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 5 },
});
const kota = (status: string, utilization: number) => ({
  type: 'rate_limit_event',
  rate_limit_info: { status, rateLimitType: 'seven_day', utilization, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
});

describe('Claude SDK taşıyıcısı ile görev', () => {
  it('allowed_warning: koşu biter, haftalık kullanım görünür, hesap limitli olmaz; sır sızmaz', async () => {
    const { query } = sahteQuery([BASLANGIC, kota('allowed_warning', 0.8), sonuc(`tamam ${SAHTE_SIR}`)]);
    k = await kur(dizin, kayit(new ClaudeAdaptor({ query })));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'özetle' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    expect(k.db.get('SELECT session_id, cost_usd FROM run WHERE id = ?', s.kosuId)).toEqual({ session_id: 'claude-oturum', cost_usd: 0.0123 });
    expect(k.servis.kota.uygunMu('claude-ana')).toBe(true);
    const [g] = (await k.servis.hesapYokla({ hesapId: 'claude-ana' })).hesaplar;
    expect(g).toMatchObject({ saglik: 'hazir', haftalik: 0.8, tasarrufUstunde: true, ofisDurUstunde: false });
    for (const o of k.olaylar()) expect(o.payload).not.toMatch(SIR_DESENI);
    expect(query.mock.calls[0]?.[0].prompt).toBe('özetle');
  });

  it('rejected: koşu limit_bekliyor, hesap limitli; sonraki görev aynı hesapta kuyrukta bekler', async () => {
    const { query } = sahteQuery([BASLANGIC, kota('rejected', 1)]);
    k = await kur(dizin, kayit(new ClaudeAdaptor({ query })));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'iş' });
    await bekle(() => durum(k!.db, s.kosuId) === 'limit_bekliyor');
    expect(k.servis.kota.uygunMu('claude-ana')).toBe(false);
    const s2 = await k.servis.olustur({ calisanId: 'arastirmaci', prompt: 'iş 2', yineDeCalistir: true });
    await new Promise((r) => setTimeout(r, 60));
    expect(durum(k.db, s2.kosuId)).toBe('kuyrukta');
    expect(query).toHaveBeenCalledTimes(1);
    // Haftalık %100 → ofisDur üstü: yeni elle görev tıklama ister.
    await expect(k.servis.olustur({ calisanId: 'arastirmaci', prompt: 'iş 3' })).rejects.toMatchObject({ kod: 'ofis_dur' });
  });
});
