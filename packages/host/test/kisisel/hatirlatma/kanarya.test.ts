import { exec, execFile, execFileSync, fork, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { expect, it, vi } from 'vitest';
import { HamKayit } from '../../../src/adapters/ortak/hamKayit.js';
import { zamanlayiciBaslat } from '../../../src/zamanlayici/tik.js';
import { BASLANGIC, DK, KANARYA, kur } from './kurulum.js';

vi.mock('node:child_process', { spy: true });
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query: vi.fn() }));

it('24 saatlik gerçek tik akışında kanarya yalnız kişisel panelde kalır ve sağlayıcı çağrısı olmaz', async () => {
  vi.clearAllMocks();
  const k = kur();
  try {
    await k.dogrula();
    await k.kaydet();
    await k.kaydet(undefined, '20:00');
    vi.useFakeTimers({ now: BASLANGIC });
    const hata = vi.fn();
    const gosterilenler = new Set<string>();
    const durdur = zamanlayiciBaslat({
      saat: () => { k.durum.simdi = Date.now(); return k.durum.simdi; },
      hata,
      async tik(d) {
        await k.ortam.servis.tik(d);
        await k.ortam.calisan.tik();
        for (const mac of k.macBildirimleri()) {
          if (mac.tur !== 'hatirlatma' || gosterilenler.has(mac.outboxId)) continue;
          expect(k.ortam.goster(mac.outboxId).kabul).toBe(true);
          gosterilenler.add(mac.outboxId);
        }
      },
    });
    try { await vi.advanceTimersByTimeAsync(24 * 60 * DK); }
    finally { await durdur(); vi.useRealTimers(); }

    expect(hata).not.toHaveBeenCalled();
    expect(gosterilenler.size).toBe(2);
    expect(k.mesajlar.slice(1).map(m => m.govde.text)).toEqual(['Hatırlatma · Sabah', 'Hatırlatma · Sabah']);
    const panel = k.ortam.servis.liste();
    expect(panel.hatirlatmalar.map(h => h.ad)).toEqual([KANARYA, KANARYA]);
    expect(k.satirlar().filter(s => panel.hatirlatmalar.some(h => h.id === s.ref_id)).map(s => s.status)).toEqual([
      'gonderildi', 'gonderildi', 'gonderildi', 'gonderildi',
    ]);
    for (const baslat of [spawn, spawnSync, exec, execFile, execFileSync, fork, query]) expect(baslat).not.toHaveBeenCalled();
    expect(k.ortam.db.all('SELECT id FROM run')).toEqual([]);

    const yedek = join(k.dizin, 'yedek.db');
    await k.ortam.kasa.backup(yedek);
    k.ortam.yazici.flush();
    const ham = await HamKayit.ac(join(k.dizin, 'kosular'), 'kanarya');
    await ham.yaz(JSON.stringify({ tur: 'cikti', icerik: panel }));
    await ham.kapat();
    const hamCikti = readFileSync(ham.yol, 'utf8');
    expect(hamCikti).toContain('kisiselIcerikAtlandi');
    const saklama = ['ofis.db', 'ofis.db-wal', 'kisisel.db', 'kisisel.db-wal', 'yedek.db', 'host.log']
      .map(ad => join(k.dizin, ad)).filter(yol => existsSync(yol)).map(yol => readFileSync(yol).toString('utf8'));
    for (const veri of [
      k.istekler.map(i => i.govde).join('\n'), JSON.stringify(k.cerceveler), hamCikti,
      JSON.stringify(k.satirlar()), JSON.stringify(k.ortam.db.all('SELECT payload FROM event')),
      JSON.stringify(k.guncellemeler), ...saklama,
    ]) expect(veri).not.toContain(KANARYA);
    for (const satir of k.satirlar()) expect(JSON.parse(satir.payload_json)).toEqual({ kimlik: satir.ref_id });

    const kasaYolu = join(k.dizin, 'kisisel.db');
    k.yenidenBaslat();
    const once = readFileSync(kasaYolu);
    const agSayisi = k.istekler.length;
    k.yenidenBaslat(true);
    expect(k.ortam.kasa.durum).toBe('anahtar_yok');
    expect(() => k.ortam.servis.liste()).toThrow('Kişisel kasa kilitli');
    await expect(k.kaydet()).rejects.toThrow('Kişisel kasa kilitli');
    await k.tik({ acilis: true });
    expect(k.istekler).toHaveLength(agSayisi);
    expect(readFileSync(kasaYolu)).toEqual(once);
  } finally {
    vi.useRealTimers();
    k.kapat();
  }
});
