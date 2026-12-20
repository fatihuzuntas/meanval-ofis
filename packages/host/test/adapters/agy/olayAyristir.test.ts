import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KosuOlayiSemasi, type KosuOlayi } from '@ofis/contracts';
import { agySatirAyristir, retTuruAyirt } from '../../../src/adapters/agy/index.js';
import { Normalizer } from '../../../src/adapters/ortak/normalizer.js';

const FIXTURE_DIZINI = fileURLToPath(new URL('../../../../../fixtures/providers/agy/', import.meta.url));

async function fixtureOynat(ad: string): Promise<KosuOlayi[]> {
  const icerik = await readFile(join(FIXTURE_DIZINI, ad), 'utf8');
  const norm = new Normalizer({ provider: 'agy', accountId: 'agy-ana', runId: `run-${ad}`, simdi: () => 1000 });
  const olaylar: KosuOlayi[] = [];
  for (const satir of icerik.split('\n')) {
    for (const oge of agySatirAyristir(satir)) {
      if (oge.sessionId) norm.oturumAyarla(oge.sessionId);
      const olay = norm.normalle(oge.govde);
      expect(KosuOlayiSemasi.safeParse(olay).success).toBe(true);
      olaylar.push(olay);
    }
  }
  return olaylar;
}

describe('agy stream-json ayrıştırıcı (tüm S3 fixture kayıtları)', () => {
  it('fixtures/providers/agy/*.jsonl içindeki tüm 15 kayıt geçerli KosuOlayi üretir', async () => {
    const dosyalar = (await readdir(FIXTURE_DIZINI)).filter(d => d.endsWith('.jsonl')).sort();
    expect(dosyalar.length).toBeGreaterThanOrEqual(15);
    for (const dosya of dosyalar) {
      const olaylar = await fixtureOynat(dosya);
      expect(olaylar.length, dosya).toBeGreaterThan(0);
      expect(olaylar[0]?.type, dosya).toBe('started');
      expect(olaylar[0]?.sessionId, dosya).toBeTruthy();
      expect(olaylar.map(o => o.seq)).toEqual(olaylar.map((_, i) => i));
    }
  });

  it('e2e.jsonl: read_file, edit_file, sandbox çıkış 128 (ok:false) ve BypassSandbox commit (ok:true)', async () => {
    const olaylar = await fixtureOynat('e2e.jsonl');
    const araclar = olaylar.filter(o => o.type === 'tool_use');
    expect(araclar.filter(a => a.phase === 'start').map(a => `${a.kind}:${a.ad}`)).toEqual([
      'read:read_file',
      'file_change:edit_file',
      'command:run_command',
      'command:run_command',
    ]);
    const bitisler = araclar.filter(a => a.phase === 'end');
    expect(bitisler.map(b => b.ok)).toEqual([true, true, false, true]);

    const kullanim = olaylar.find(o => o.type === 'usage');
    expect(kullanim).toMatchObject({ in: 21170, out: 761, cache: 36710 });

    const bitti = olaylar.find(o => o.type === 'done');
    expect(bitti).toMatchObject({ type: 'done' });
    if (bitti?.type === 'done') {
      expect(bitti.rapor).toContain('4260c80');
      expect(bitti.reddedilenler).toBeUndefined();
    }
  });

  it('a2.jsonl, a3.jsonl, neon.jsonl: çıkış 0 + SUCCESS olsa da denied_actions error + reddedilenler üretir', async () => {
    for (const dosya of ['a2.jsonl', 'a3.jsonl', 'neon.jsonl']) {
      const olaylar = await fixtureOynat(dosya);
      const aracRet = olaylar.find(o => o.type === 'tool_use' && o.phase === 'end' && o.reddedildi === true);
      expect(aracRet, dosya).toBeDefined();

      const errorIdx = olaylar.findIndex(o => o.type === 'error' && o.kod === 'izin_reddedildi');
      const doneIdx = olaylar.findIndex(o => o.type === 'done');
      expect(errorIdx, dosya).toBeGreaterThan(-1);
      expect(doneIdx, dosya).toBeGreaterThan(errorIdx);

      const done = olaylar[doneIdx];
      expect(done).toMatchObject({ type: 'done', reddedilenler: ['command:Bash'] });
    }
  });

  it('mix.jsonl: deny kuralı (date) ile ask kuralı (echo SELAM) metinle ayrışır', async () => {
    const olaylar = await fixtureOynat('mix.jsonl');
    const hatalar = olaylar.filter(o => o.type === 'error');
    expect(hatalar.map(h => h.kod)).toEqual(['izin_deny', 'izin_ask', 'izin_reddedildi']);
    expect(hatalar[0]).toMatchObject({ kurtarilabilir: false });
    expect(hatalar[1]).toMatchObject({ kurtarilabilir: true });
    expect(retTuruAyirt('Permission denied for command(date). Matches user-configured deny rule.')).toBe('deny');
    expect(retTuruAyirt('permission check failed for command "echo": user denied permission to run command')).toBe('ask');
    expect(retTuruAyirt('path is not absolute')).toBeNull();
  });

  it('to.jsonl: print_timeout error olayı ve kurtarilabilir:true üretir, done üretmez', async () => {
    const olaylar = await fixtureOynat('to.jsonl');
    expect(olaylar.some(o => o.type === 'done')).toBe(false);
    const hata = olaylar.find(o => o.type === 'error');
    expect(hata).toMatchObject({ type: 'error', kod: 'print_timeout', kurtarilabilir: true });
  });

  it('rel1.jsonl: göreli yol araç hatası ret sayılmaz', async () => {
    const olaylar = await fixtureOynat('rel1.jsonl');
    const readEnd = olaylar.find(o => o.type === 'tool_use' && o.ad === 'read_file' && o.phase === 'end');
    expect(readEnd).toMatchObject({ ok: false });
    if (readEnd?.type === 'tool_use') expect(readEnd.reddedildi).toBeUndefined();
    expect(olaylar.some(o => o.type === 'error')).toBe(false);
  });

  it('sin.jsonl çok turlu akış iki done üretir; tanınmayan/bozuk satırlar [] döner', async () => {
    const olaylar = await fixtureOynat('sin.jsonl');
    const bitisler = olaylar.filter(o => o.type === 'done');
    expect(bitisler).toHaveLength(2);
    expect(agySatirAyristir('')).toEqual([]);
    expect(agySatirAyristir('{bozuk')).toEqual([]);
    expect(agySatirAyristir('{}')).toEqual([]);
    expect(agySatirAyristir('{"event":"bilinmeyen"}')).toEqual([]);
  });
});

// Canlı tur 3 küçük gözlem: sahte agy senaryosu Claude biçiminde (`type: result`) olduğundan ayrıştırıcı hiçbir
// satırı tanımıyor, `result.usage` verilse de `run.tok_in` boş kalıyordu. Senaryo gerçek agy biçiminde olmalı.
describe('sahte agy senaryosu (tools/sahte-cli/senaryolar/agy-basit.jsonl)', () => {
  it('gerçek ayrıştırıcıdan started, text, usage ve done üretir', async () => {
    const yol = fileURLToPath(new URL('../../../../../tools/sahte-cli/senaryolar/agy-basit.jsonl', import.meta.url));
    const adimlar = (await readFile(yol, 'utf8')).split('\n').filter(Boolean).map(s => JSON.parse(s) as { t: string; veri?: string });
    const govdeler = adimlar.flatMap(a => (a.t === 'stdout' && a.veri ? agySatirAyristir(a.veri) : [])).map(o => o.govde);
    expect(govdeler.map(g => g.type)).toEqual(['started', 'text', 'usage', 'done']);
    expect(govdeler.find(g => g.type === 'usage')).toMatchObject({ in: 10, out: 5 });
  });
});

