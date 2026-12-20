// Saf parçalar: kuyruk seçimi (§11.3), tavan çözümü/bekçi (§9.3), hesap kotası (§6.2, §9.2).
import { rm } from 'node:fs/promises';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { KosuOlayi } from '@ofis/contracts';
import { HesapKotasi, msYap, VARSAYILAN_LIMIT_BEKLEME_MS } from '../../src/orkestrasyon/kota.js';
import { secilecekler, sinirlariCoz, type KuyrukOgesi } from '../../src/orkestrasyon/kuyruk.js';
import { gorevTavaniCoz, gunlukTavanAsildi, TavanBekcisi } from '../../src/orkestrasyon/tavan.js';
import { geciciDizin, ofisYaml, testDb } from './yardimci.js';

const dizinler: string[] = [];
const dizin = async () => { const d = await geciciDizin(); dizinler.push(d); return d; };
afterAll(async () => { for (const d of dizinler) await rm(d, { recursive: true, force: true }); });

const oge = (runId: string, calisanId: string, saglayici = 'claude', ek: Partial<KuyrukOgesi> = {}): KuyrukOgesi => ({
  runId, calisanId, saglayici, hesapId: `${saglayici}-ana`, cwd: `/depo/${calisanId}`, yazar: true, ...ek,
});
const herkes = () => true;

describe('kuyruk seçimi', () => {
  const sinir = sinirlariCoz({ claudeTasarrufAltinda: false });

  it('varsayılanlar: genel 3, sağlayıcı 1; Claude tasarruf eşiği altında 2', () => {
    expect(sinir).toMatchObject({ genel: 3, saglayici: { claude: 1, codex: 1, agy: 1 } });
    expect(sinirlariCoz({ claudeTasarrufAltinda: true }).saglayici['claude']).toBe(2);
    expect(sinirlariCoz({ claudeTasarrufAltinda: true, sinirlar: { claude: 1 } }).saglayici['claude']).toBe(1);
    // Tasarruf üstünde yapılandırma 3 dese de 1.
    expect(sinirlariCoz({ claudeTasarrufAltinda: false, sinirlar: { claude: 3, genel: 5 } })).toMatchObject({ genel: 5, saglayici: { claude: 1 } });
  });

  it('çalışan başına FIFO ve eşzamanlılık 1', () => {
    const s = secilecekler([oge('a1', 'a'), oge('a2', 'a', 'codex'), oge('b1', 'b', 'agy')], [], sinir, herkes);
    expect(s.map((o) => o.runId)).toEqual(['a1', 'b1']);
    expect(secilecekler([oge('a2', 'a', 'codex')], [oge('a1', 'a')], sinir, herkes)).toEqual([]);
  });

  it('sağlayıcı başına sınır ve genel sınır', () => {
    const s = secilecekler([oge('1', 'a'), oge('2', 'b'), oge('3', 'c', 'codex'), oge('4', 'd', 'agy'), oge('5', 'e', 'codex')], [], sinir, herkes);
    expect(s.map((o) => o.runId)).toEqual(['1', '3', '4']);
    const iki = sinirlariCoz({ claudeTasarrufAltinda: true });
    expect(secilecekler([oge('1', 'a'), oge('2', 'b'), oge('3', 'c')], [], iki, herkes).map((o) => o.runId)).toEqual(['1', '2']);
    expect(secilecekler([oge('9', 'z', 'codex')], [oge('1', 'a'), oge('3', 'c', 'agy'), oge('4', 'd', 'demo')], sinir, herkes)).toEqual([]);
  });

  it('depo başına tek yazan koşu; salt-okunur koşu engellenmez', () => {
    const ayni = { cwd: '/depo/ortak' };
    const s = secilecekler([oge('1', 'a', 'claude', ayni), oge('2', 'b', 'codex', ayni), oge('3', 'c', 'agy', { ...ayni, yazar: false })], [], sinir, herkes);
    expect(s.map((o) => o.runId)).toEqual(['1', '3']);
  });

  it('onay sağlayıcı ve genel yuvasını bırakır, çalışan ile yazılan depo bekler', () => {
    const bekleyen = [
      oge('ayni-calisan', 'a', 'codex'),
      oge('ayni-depo', 'b', 'codex', { cwd: '/depo/a' }),
      oge('onayli-eylem', 'c', 'agy'),
      oge('serbest', 'd', 'claude'),
    ];
    expect(secilecekler(bekleyen, [oge('onay', 'a', 'claude', { onayBekliyor: true })],
      { ...sinir, genel: 1 }, herkes, cwd => cwd === '/depo/c').map(o => o.runId)).toEqual(['serbest']);
  });

  it('limitli hesabın işi bekler; başka hesap/sağlayıcıya taşınmaz', () => {
    const s = secilecekler([oge('1', 'a'), oge('2', 'b', 'codex')], [], sinir, (h) => h !== 'claude-ana');
    expect(s.map((o) => ({ runId: o.runId, hesapId: o.hesapId }))).toEqual([{ runId: '2', hesapId: 'codex-ana' }]);
  });
});

describe('tavanlar', () => {
  it('görev tavanı model ailesinden; aile yoksa yalnız tur sınırı', async () => {
    const veri = await ofisYaml(await dizin(), {
      kota: { gorevTavani: { sonnet: { maxTurns: 60, maxBudgetUsd: 3 }, opus: { maxTurns: 60, maxBudgetUsd: 8 } } },
    });
    expect(gorevTavaniCoz(veri, 'claude-sonnet-5-5', 10)).toEqual({ maxTurns: 60, maxBudgetUsd: 3, zamanAsimiDk: 10 });
    expect(gorevTavaniCoz(veri, 'gpt-6.1-terra', 5)).toEqual({ maxTurns: 40, zamanAsimiDk: 5 });
    expect(gunlukTavanAsildi(veri, 100)).toBe(false);
  });

  it('bekçi bütçe aşımında bir kez durdurur; kullanım bilinmiyorsa null', () => {
    const durdur = vi.fn();
    const b = new TavanBekcisi({ maxTurns: 1, maxBudgetUsd: 1, zamanAsimiDk: 60 }, durdur);
    expect(b.kullanim).toEqual({ tokIn: null, tokOut: null, tokCache: null, maliyet: null });
    const u = (costUsd: number) => ({ type: 'usage', in: 10, out: 5, costUsd, provider: 'claude', accountId: 'h', runId: 'r', seq: 0, ts: 1 }) as KosuOlayi;
    b.olay(u(0.5));
    expect(durdur).not.toHaveBeenCalled();
    b.olay(u(1.5));
    b.olay(u(2));
    expect(durdur).toHaveBeenCalledTimes(1);
    expect(b.neden).toBe('tavanAsildi');
    expect(b.kullanim).toMatchObject({ tokIn: 10, maliyet: 2 });
    b.kapat();
  });

  it('onay bekleme süresini iki bekleyen karar için de bütçeden düşmez', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const durdur = vi.fn();
    const b = new TavanBekcisi({ maxTurns: 1, zamanAsimiDk: 1 }, durdur, 0);
    try {
      await vi.advanceTimersByTimeAsync(20_000);
      b.onayBekle('a', true);
      b.onayBekle('b', true);
      await vi.advanceTimersByTimeAsync(100_000);
      b.onayBekle('a', false);
      await vi.advanceTimersByTimeAsync(100_000);
      expect(durdur).not.toHaveBeenCalled();
      b.onayBekle('b', false);
      await vi.advanceTimersByTimeAsync(39_999);
      expect(durdur).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(durdur).toHaveBeenCalledWith('zamanAsimi');
    } finally {
      b.kapat();
      vi.useRealTimers();
    }
  });

  it('canlı yönlendirme süreyi baştan başlatır; onay beklerken sayaç durur kalır', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const durdur = vi.fn();
    const b = new TavanBekcisi({ maxTurns: 1, zamanAsimiDk: 1 }, durdur, 0);
    try {
      await vi.advanceTimersByTimeAsync(50_000);
      b.sureyiYenile();
      await vi.advanceTimersByTimeAsync(59_999);
      expect(durdur).not.toHaveBeenCalled();
      b.onayBekle('a', true);
      b.sureyiYenile();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(durdur).not.toHaveBeenCalled();
      b.onayBekle('a', false);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(durdur).toHaveBeenCalledWith('zamanAsimi');
    } finally {
      b.kapat();
      vi.useRealTimers();
    }
  });

  it('bekçi zaman aşımında durdurur', async () => {
    const durdur = vi.fn();
    const b = new TavanBekcisi({ maxTurns: 1, zamanAsimiDk: 0.0005 }, durdur, 0);
    await new Promise((r) => setTimeout(r, 80));
    expect(durdur).toHaveBeenCalledWith('zamanAsimi');
    b.kapat();
  });
});

describe('hesap kotası', () => {
  const olay = (status: 'allowed' | 'allowed_warning' | 'rejected', window: string, utilization?: number, resetsAt?: number) => ({
    type: 'rate_limit' as const, status, window, provider: 'claude' as const, accountId: 'claude-ana', runId: 'r', seq: 0, ts: 1,
    ...(utilization === undefined ? {} : { utilization }), ...(resetsAt === undefined ? {} : { resetsAt }),
  });

  it('yalnız rejected limitli yapar; sıfırlanma saniyesi ms olur; süre geçince limit kalkar', () => {
    let saat = 1_800_000_000_000;
    const degisim = vi.fn();
    const k = new HesapKotasi(testDb(), () => saat, degisim);
    k.kosuGozlemi(olay('allowed_warning', 'seven_day', 0.8));
    expect(k.uygunMu('claude-ana')).toBe(true);
    expect(k.haftalik('claude-ana')).toBe(0.8);
    k.kosuGozlemi(olay('rejected', 'five_hour', 1, saat / 1000 + 120));
    expect(k.uygunMu('claude-ana')).toBe(false);
    expect(k.limitBitisi('claude-ana')).toBe(saat + 120_000);
    expect(degisim).toHaveBeenLastCalledWith('claude-ana', 'limitli', saat + 120_000);
    saat += 121_000;
    expect(k.uygunMu('claude-ana')).toBe(true);
    expect(msYap(5)).toBe(5000);
  });

  it('kesirli resetsAt tam sayı ms olur (yukarı yuvarlanır); limit bitişi şema Zaman (int) ile uyumlu', () => {
    const saat = 1_800_000_000_000;
    const k = new HesapKotasi(testDb(), () => saat);
    k.kosuGozlemi(olay('rejected', 'five_hour', 1, saat / 1000 + 120.4567));
    expect(k.limitBitisi('claude-ana')).toBe(saat + 120_457);
    k.yoklamaYaz('codex-ana', { hesapId: 'codex-ana', durum: 'limitli', kotaYuzdesi: 100, resetsAt: saat / 1000 + 60.0001 });
    expect(k.limitBitisi('codex-ana')).toBe(saat + 60_001);
    expect(k.gorunum('codex-ana', 'codex', null).pencereler[0]?.sifirlanma).toBe(saat + 60_001);
    expect(msYap(1.5)).toBe(1500);
    expect(msYap(1_800_000_000_000.25)).toBe(1_800_000_000_001);
    expect(Number.isInteger(msYap(1_800_000_000.123_456))).toBe(true);
  });

  it('sıfırlanması bilinmeyen limit varsayılan beklemeye kilitlenir', () => {
    const saat = 1_000_000;
    const k = new HesapKotasi(testDb(), () => saat);
    k.limitIsaretle('codex-ana', null);
    expect(k.limitBitisi('codex-ana')).toBe(saat + VARSAYILAN_LIMIT_BEKLEME_MS);
  });

  it('yoklama: Codex yüzdesi gösterilir; Claude "hazır" yoklaması süren limiti silmez', async () => {
    const saat = Date.now();
    const k = new HesapKotasi(testDb(), () => saat);
    k.yoklamaYaz('codex-ana', { hesapId: 'codex-ana', durum: 'hazir', kotaYuzdesi: 40, not: 'birincil %40' });
    expect(k.gorunum('codex-ana', 'codex', null)).toMatchObject({ saglik: 'hazir', kaynak: 'yokla', pencereler: [{ ad: 'enDolu', kullanim: 0.4 }] });
    k.kosuGozlemi(olay('rejected', 'seven_day', 1, saat / 1000 + 600));
    k.yoklamaYaz('claude-ana', { hesapId: 'claude-ana', durum: 'hazir' }, true);
    const g = k.gorunum('claude-ana', 'claude', await ofisYaml(await dizin()));
    expect(g).toMatchObject({ saglik: 'limitli', haftalik: 1, ofisDurUstunde: true });
    expect(k.gorunum('agy-ana', 'agy', null)).toMatchObject({ saglik: 'bilinmiyor', kaynak: 'yok', haftalik: null, not: expect.stringContaining('bilinmiyor') });
  });
});
