// Limit sonrası otomatik devam: kuyruktan çıkışta kota kapısı (ofisDur, günlük tavan) yeniden denetlenir
// ve otomatik deneme sayacı yalnız `limitDenetle` kaynaklı devamlarda artar (devam nedeni kalıcı).
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KosuOlayiGovdesi, KosuTanimi } from '@ofis/contracts';
import { OTOMATIK_DEVAM_DOSYASI } from '../../src/orkestrasyon/devam.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum, type SahteSenaryo } from './yardimci.js';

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

const sn = (ms: number) => Math.floor(ms / 1000);
const gorevDurumu = (gorevId: string) => k!.db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', gorevId)?.status;
const kosular = (gorevId: string) => k!.db.all<{ id: string; status: string; attempt: number; session_id: string | null }>(
  'SELECT r.id, r.status, r.attempt, r.session_id FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ? ORDER BY r.attempt', gorevId);

function limitli(oturumId: string): SahteSenaryo {
  const olaylar: KosuOlayiGovdesi[] = [
    { type: 'started' },
    { type: 'rate_limit', status: 'rejected', window: 'five_hour', resetsAt: sn(saat + 10 * DK) },
  ];
  return { oturumId, olaylar, sonuc: { durum: 'limitli' } };
}
const bitti = (oturumId: string): SahteSenaryo => ({ oturumId, olaylar: [{ type: 'started' }, { type: 'done', rapor: 'Tamam.' }] });
const hata = (oturumId: string): SahteSenaryo => ({ oturumId, olaylar: [{ type: 'started' }], sonuc: { durum: 'hata', hata: 'derleme kırıldı' } });

describe('otomatik devam kuyruktan çıkarken kota kapısı', () => {
  it('kapasite beklerken günlük tavan dolarsa devam koşusu sağlayıcıyı başlatmaz; limit_bekliyor kalır', async () => {
    const taban = await ofisYaml(dizin);
    const veri = await ofisYaml(dizin, {
      calisanlar: (taban.calisanlar ?? []).map((c) => (c.id === 'arastirmaci' ? { ...c, hesap: 'claude-yedek' } : c)),
    });
    let yazarNo = 0;
    const claude = new SahteAdaptor('claude', (t: KosuTanimi) => {
      // Başka hesapta uzun süren, günlük tavanı (20 USD) dolduran koşu.
      if (t.hesapId === 'claude-yedek') {
        return { oturumId: 'diger', araMs: 200, olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }], sonuc: { kullanim: { in: 1, out: 1, costUsd: 25 } } };
      }
      yazarNo += 1;
      return yazarNo === 1 ? limitli('oturum-1') : bitti(t.resumeSessionId ?? 'yeni');
    });
    k = await kur(dizin, kayit(claude), { saat: () => saat }, veri);
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    // Claude yuvasını (sınır 1) tutan ikinci koşu; limitli olmayan yedek hesapta.
    const diger = await k.servis.olustur({ calisanId: 'arastirmaci', prompt: 'y' });
    await bekle(() => ['basliyor', 'calisiyor'].includes(durum(k!.db, diger.kosuId) ?? ''));
    // Limit kalkar: tavan henüz dolmadığından devam koşusu kuyruğa girer, yuva dolu olduğu için bekler.
    saat += 11 * DK;
    await bekle(() => kosular(g.gorevId).length === 2);
    const devam = kosular(g.gorevId)[1]!;
    expect(devam.status).toBe('kuyrukta');
    await bekle(() => durum(k!.db, diger.kosuId) === 'bitti');
    await new Promise((r) => setTimeout(r, 200));
    expect(claude.tanimlar.filter((t) => t.hesapId === 'claude-ana')).toHaveLength(1);
    expect(durum(k.db, devam.id)).toBe('limit_bekliyor');
    expect(gorevDurumu(g.gorevId)).toBe('suruyor');
    // Elle "yine de çalıştır" aynı oturumdan sürer.
    const d = await k.servis.kosuDevam({ kosuId: devam.id, yineDeCalistir: true });
    await bekle(() => durum(k!.db, d.kosuId) === 'bitti');
    expect(claude.tanimlar.filter((t) => t.hesapId === 'claude-ana')[1]).toMatchObject({ resumeSessionId: 'oturum-1' });
  });
});

describe('otomatik deneme sayacı yalnız limit kaynaklı devamda artar', () => {
  it('iki elle kosu.devam (aynı oturum) sonrası limite takılan koşu otomatik devam hakkını kullanır', async () => {
    let n = 0;
    const adimlar = [hata, hata, limitli, bitti];
    const claude = new SahteAdaptor('claude', (t: KosuTanimi) => {
      const f = adimlar[Math.min(n, adimlar.length - 1)]!;
      n += 1;
      return f(t.resumeSessionId ?? 'oturum-1');
    });
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, g.kosuId) === 'hata');
    let son = g.kosuId;
    for (let i = 0; i < 2; i += 1) {
      const d = await k.servis.kosuDevam({ kosuId: son });
      son = d.kosuId;
      await bekle(() => !['kuyrukta', 'basliyor', 'calisiyor'].includes(durum(k!.db, son) ?? ''));
    }
    expect(kosular(g.gorevId).map((r) => r.status)).toEqual(['hata', 'hata', 'limit_bekliyor']);
    expect(new Set(kosular(g.gorevId).map((r) => r.session_id))).toEqual(new Set(['oturum-1']));
    saat += 11 * DK;
    await bekle(() => gorevDurumu(g.gorevId) !== 'suruyor');
    expect(gorevDurumu(g.gorevId)).toBe('bitti');
    expect(claude.tanimlar).toHaveLength(4);
    expect(claude.tanimlar[3]).toMatchObject({ resumeSessionId: 'oturum-1', hesapId: 'claude-ana' });
    expect(k.olaylar().some((o) => o.payload.includes('denemeBitti'))).toBe(false);
  });

  it('otomatik devam hakkı yine iki ile sınırlı: yeniden başlatmadan sonra da sayılır', async () => {
    const claude = new SahteAdaptor('claude', (t: KosuTanimi) => limitli(t.resumeSessionId ?? 'oturum-1'));
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    saat += 11 * DK;
    await bekle(() => kosular(g.gorevId).length === 2 && kosular(g.gorevId)[1]!.status === 'limit_bekliyor');
    // Neden DB'de (göç 011); eski işaret dosyası artık yazılmaz.
    const ikinci = kosular(g.gorevId)[1]!.id;
    expect(k.db.get('SELECT auto_resume FROM run WHERE id = ?', ikinci)).toEqual({ auto_resume: 1 });
    expect(k.db.get('SELECT auto_resume FROM run WHERE id = ?', g.kosuId)).toEqual({ auto_resume: 0 });
    expect(existsSync(join(dizin, 'veri', 'kosular', ikinci, OTOMATIK_DEVAM_DOSYASI))).toBe(false);
    // Host yeniden açılır: devam nedeni kalıcıdır.
    const { db } = k;
    await k.servis.durdur();
    k.yazici.kapat();
    k = await kur(dizin, kayit(claude), { saat: () => saat }, undefined, db);
    await k.servis.baslat();
    saat += 11 * DK;
    await bekle(() => kosular(g.gorevId).length === 3 && kosular(g.gorevId)[2]!.status === 'limit_bekliyor');
    saat += 11 * DK;
    await bekle(() => gorevDurumu(g.gorevId) === 'hata');
    expect(claude.tanimlar).toHaveLength(3);
    expect(k.olaylar().some((o) => o.type === 'gorev.hata' && o.payload.includes('denemeBitti'))).toBe(true);
  });
});
