// Oturumdan mesajsız devam (limit sonrası otomatik): ilk koşunun görselleri yeniden gönderilmez (codex `-i` tekrarı
// yok); Claude/agy görev ek dizinine erişimi korur.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KosuTanimi } from '@ofis/contracts';
import { png } from '../ekler/yardimci.js';
import { bekle, durum, geciciDizin, kayit, kur, SahteAdaptor, type Kurulum, type SahteSenaryo } from './yardimci.js';

const DK = 60_000;
let dizin: string;
let k: Kurulum | undefined;
let saat: number;
beforeEach(async () => {
  dizin = await geciciDizin();
  saat = new Date(2026, 10, 23, 10, 0, 0).getTime();
});
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const limitli = (oturumId: string): SahteSenaryo => ({
  oturumId,
  olaylar: [{ type: 'started' }, { type: 'rate_limit', status: 'rejected', window: 'five_hour', resetsAt: Math.floor((saat + 10 * DK) / 1000) }],
  sonuc: { durum: 'limitli' },
});

describe('mesajsız devam ve görev ekleri', () => {
  it('otomatik devam ilk görselleri yeniden iliştirmez; ek dizini kalır', async () => {
    let no = 0;
    const claude = new SahteAdaptor('claude', (t: KosuTanimi) => {
      no += 1;
      return no === 1 ? limitli('oturum-1') : { oturumId: t.resumeSessionId ?? 'yeni', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }] };
    });
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    await k.servis.ekler.yukle({ ekId: 'e1', sira: 0, toplam: 1, b64: png().toString('base64') });
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x', ekler: ['e1'] });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    expect(claude.tanimlar[0]?.ekler).toHaveLength(1);
    saat += 11 * DK;
    await bekle(() => claude.tanimlar.length === 2);
    const devam = claude.tanimlar[1];
    expect(devam?.resumeSessionId).toBe('oturum-1');
    expect(devam?.ekler).toBeUndefined();
    expect(devam?.prompt).not.toContain('Ekli görseller');
    expect(devam?.ekDizinler).toContain(join(dizin, 'veri-ekler', 'gorev', g.gorevId));
  });
});
