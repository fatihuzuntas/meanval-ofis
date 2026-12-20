import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KosuOlayiSemasi, KosuSonucuSemasi, type KosuOlayi, type KosuTanimi } from '@ofis/contracts';
import { HamKayit } from '../../../src/adapters/ortak/hamKayit.js';
import { DemoAdaptor, senaryoDogrula, senaryoYukle, SenaryoHatasi } from '../../../src/adapters/demo/index.js';

const SIR = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ';

function tanim(ek: Partial<KosuTanimi> = {}): KosuTanimi {
  return {
    runId: 'run-demo', calisanId: 'c1', hesapId: 'demo-hesap', cwd: '/tmp', ekDizinler: [], model: 'demo',
    erisim: 'tam', kalkan: true, prompt: 'selam', ekTalimat: '',
    tavan: { maxTurns: 5, zamanAsimiDk: 1 }, ...ek,
  };
}

describe('demo adaptörü', () => {
  it('varsayılan senaryoyu uçtan uca oynatır: sıralı seq, şema, sonuç', async () => {
    const olaylar: KosuOlayi[] = [];
    const a = new DemoAdaptor({ hiz: 8 });
    const sonuc = await a.baslat(tanim(), o => olaylar.push(o)).bitti;
    expect(olaylar.map(o => o.type)).toEqual(['started', 'text', 'tool_use', 'tool_use', 'usage', 'done']);
    expect(olaylar.map(o => o.seq)).toEqual([0, 1, 2, 3, 4, 5]);
    for (const o of olaylar) {
      expect(KosuOlayiSemasi.safeParse(o).success).toBe(true);
      expect(o).toMatchObject({ provider: 'demo', accountId: 'demo-hesap', runId: 'run-demo' });
    }
    expect(KosuSonucuSemasi.safeParse(sonuc).success).toBe(true);
    expect(sonuc).toMatchObject({ durum: 'tamam', rapor: 'Demo rapor: iş tamamlandı.', kullanim: { in: 120, out: 48 } });
    expect((await a.yokla('demo-hesap')).durum).toBe('hazir');
  });

  it('x8 hız x1’den hızlıdır', async () => {
    const senaryo = senaryoDogrula([{ tMs: 0, olay: { type: 'started' } }, { tMs: 800, olay: { type: 'done', rapor: 'r' } }]);
    const t0 = Date.now();
    await new DemoAdaptor({ senaryo, hiz: 8 }).baslat(tanim(), () => undefined).bitti;
    expect(Date.now() - t0).toBeLessThan(600);
  });

  it('onay bekler, onayCoz ile sürer ve permission_resolved üretir', async () => {
    const senaryo = senaryoDogrula([
      { tMs: 0, olay: { type: 'started' } },
      { tMs: 10, olay: { type: 'waiting_permission', reqId: 'q1', tur: 'git.push', ozet: 'git push origin main' } },
      { tMs: 20, olay: { type: 'done', rapor: 'bitti' } },
    ]);
    const olaylar: KosuOlayi[] = [];
    const t = new DemoAdaptor({ senaryo, hiz: 8 }).baslat(tanim(), o => olaylar.push(o));
    await new Promise(r => setTimeout(r, 100));
    expect(olaylar.at(-1)?.type).toBe('waiting_permission');
    t.onayCoz('q1', true);
    const sonuc = await t.bitti;
    expect(olaylar.map(o => o.type)).toEqual(['started', 'waiting_permission', 'permission_resolved', 'done']);
    expect(olaylar[2]).toMatchObject({ reqId: 'q1', izin: true });
    expect(sonuc.durum).toBe('tamam');
  });

  it('iptal: bekleyen onayı ve bekleme süresini keser, durum iptal', async () => {
    const senaryo = senaryoDogrula([
      { tMs: 0, olay: { type: 'waiting_permission', reqId: 'q1', tur: 'deploy', ozet: 'deploy' } },
      { tMs: 5, olay: { type: 'done', rapor: 'asla' } },
    ]);
    const olaylar: KosuOlayi[] = [];
    const t = new DemoAdaptor({ senaryo }).baslat(tanim(), o => olaylar.push(o));
    await new Promise(r => setTimeout(r, 30));
    await t.iptal();
    expect((await t.bitti).durum).toBe('iptal');
    expect(olaylar.map(o => o.type)).toEqual(['waiting_permission']);
    await t.iptal();
  });

  it('error olayı durumu hata yapar; çıkışta sırlar redakte edilir', async () => {
    const senaryo = senaryoDogrula([
      { tMs: 0, olay: { type: 'text', text: `anahtar ${SIR}` } },
      { tMs: 1, olay: { type: 'error', mesaj: 'patladı', kurtarilabilir: false } },
    ]);
    const olaylar: KosuOlayi[] = [];
    const sonuc = await new DemoAdaptor({ senaryo, hiz: 8 }).baslat(tanim(), o => olaylar.push(o)).bitti;
    expect(sonuc).toMatchObject({ durum: 'hata', hata: 'patladı' });
    expect(JSON.stringify(olaylar)).not.toContain(SIR);
  });

  it('yay geri çağrısı fırlatırsa bitti reddetmez, hata sonucu döner', async () => {
    const sonuc = await new DemoAdaptor({ hiz: 8 }).baslat(tanim(), () => { throw new Error('abone patladı'); }).bitti;
    expect(sonuc).toMatchObject({ durum: 'hata', hata: 'abone patladı' });
  });

  it('olaylar ham kayda redaksiyonlu yazılabilir (ortak katmanla birlikte)', async () => {
    const kok = await mkdtemp(join(tmpdir(), 'demo-ham-'));
    try {
      const kayit = await HamKayit.ac(kok, 'run-demo');
      const senaryo = senaryoDogrula([{ tMs: 0, olay: { type: 'text', text: `s ${SIR}` } }, { tMs: 1, olay: { type: 'done', rapor: 'r' } }]);
      await new DemoAdaptor({ senaryo, hiz: 8 }).baslat(tanim(), o => { void kayit.yaz(JSON.stringify(o)); }).bitti;
      await kayit.kapat();
      const ham = await readFile(kayit.yol, 'utf8');
      expect(ham.trim().split('\n')).toHaveLength(2);
      expect(ham).not.toContain(SIR);
    } finally { await rm(kok, { recursive: true, force: true }); }
  });
});

describe('demo senaryosu', () => {
  it('JSONL yükler ve doğrular', () => {
    const s = senaryoYukle('{"tMs":0,"olay":{"type":"started"}}\n\n{"tMs":5,"olay":{"type":"done","rapor":"x"}}\n');
    expect(s).toHaveLength(2);
  });
  it('bozuk girdileri SenaryoHatasi ile reddeder', () => {
    expect(() => senaryoYukle('{bozuk')).toThrow(SenaryoHatasi);
    expect(() => senaryoYukle('{"tMs":0,"olay":{"type":"yok"}}')).toThrow(SenaryoHatasi);
    expect(() => senaryoYukle('{"tMs":-1,"olay":{"type":"started"}}')).toThrow(SenaryoHatasi);
    expect(() => senaryoYukle('{"tMs":5,"olay":{"type":"started"}}\n{"tMs":1,"olay":{"type":"started"}}')).toThrow(SenaryoHatasi);
    expect(() => senaryoYukle('{"tMs":0,"olay":{"type":"usage","in":-3,"out":0}}')).toThrow(SenaryoHatasi);
  });
});
