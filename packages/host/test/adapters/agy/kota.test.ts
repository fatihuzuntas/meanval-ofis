// agy kota yoklaması: `-p /usage` ve `-p /credits` JSON yanıtları pencere ve krediye çevrilir (23 Kas gerçek biçimi).
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HesapDurumuSemasi } from '@ofis/contracts';
import { AgyAdaptor } from '../../../src/adapters/agy/index.js';
import { agyKredisi, agyPencereleri } from '../../../src/adapters/agy/kota.js';

const SAHTE_AGY = fileURLToPath(new URL('../../../../../tools/sahte-cli/bin/agy', import.meta.url));
const SIFIRLANMA = '2026-11-28T16:41:43Z';
const KULLANIM = {
  conversation_id: '', status: 'SUCCESS', num_turns: 0,
  usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
  command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [
      { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.18, reset_time: SIFIRLANMA },
      { id: 'gemini-5h', window: '5h', remaining_fraction: 0.925, reset_time: '2026-11-23T22:51:57Z' },
    ] },
    { name: 'Gemini 4 Argon', buckets: [
      { id: 'gemini-argon-wtu-weekly', window: 'weekly', remaining_fraction: 0, reset_time: SIFIRLANMA },
    ] },
  ] } },
};
const KREDI = { status: 'SUCCESS', num_turns: 0, command: { name: 'credits', data: { remaining_credits: 0 } } };

let dizin: string;
beforeEach(async () => { dizin = await mkdtemp(join(tmpdir(), 'agy-kota-test-')); });
afterEach(async () => { await rm(dizin, { recursive: true, force: true }); });

describe('agy kota ayrıştırma', () => {
  it('/usage gruplarını pencerelere, /credits bakiyesini krediye çevirir', () => {
    const satirlar = ['Fetching…', JSON.stringify(KULLANIM), JSON.stringify(KREDI)];
    const p = agyPencereleri(satirlar);
    expect(p.map(x => [x.ad, x.grup])).toEqual([
      ['gemini-weekly', 'Gemini Models'], ['gemini-5h', 'Gemini Models'], ['gemini-argon-wtu-weekly', 'Gemini 4 Argon'],
    ]);
    expect(p[0]?.kullanim).toBeCloseTo(0.82);
    expect(p[0]?.sifirlanma).toBe(Date.parse(SIFIRLANMA));
    expect(p[2]?.kullanim).toBe(1);
    expect(agyKredisi(satirlar)).toEqual({ etkin: false, bakiye: 0, kullanim: null, sinirsiz: false });
  });

  it('bozuk, eksik ya da başka komut yanıtında boş döner; adlar temizlenir', () => {
    expect(agyPencereleri(['{bozuk', 'düz metin', JSON.stringify(KREDI)])).toEqual([]);
    expect(agyKredisi([JSON.stringify(KULLANIM)])).toBeUndefined();
    const garip = { command: { name: 'usage', data: { groups: [{ name: '<b>Grup</b>', buckets: [
      { id: '--x/y z', remaining_fraction: 0.5, reset_time: null },
      { id: 'bos', remaining_fraction: null, reset_time: null },
    ] }] } } };
    expect(agyPencereleri([JSON.stringify(garip)])).toEqual([{ ad: 'xyz', kullanim: 0.5, sifirlanma: null, grup: 'bGrupb' }]);
  });

  it('yokla(): models + /usage + /credits çalışır, pencere ve kredi döner', async () => {
    const senaryo = join(dizin, 'senaryo.jsonl');
    const gunluk = join(dizin, 'argv.log');
    const sarmal = join(dizin, 'agy');
    await writeFile(senaryo, [
      { t: 'stdout', veri: 'gemini-4-neon-high\tGemini 4 Neon (High)' },
      { t: 'stdout', veri: JSON.stringify(KULLANIM) },
      { t: 'stdout', veri: JSON.stringify(KREDI) },
      { t: 'cikis', kod: 0 },
    ].map(x => JSON.stringify(x)).join('\n'));
    // Her çağrının argv'si ayrı satıra eklenir (sahte-cli argv dosyasının üzerine yazar).
    await writeFile(sarmal, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$AGY_ARGV_GUNLUGU"\nexec "${SAHTE_AGY}" "$@"\n`);
    await chmod(sarmal, 0o755);
    const d = await new AgyAdaptor({
      runtime: { binler: { agy: sarmal } },
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: senaryo, AGY_ARGV_GUNLUGU: gunluk } },
    }).yokla('agy-ana');
    expect(HesapDurumuSemasi.safeParse(d).success).toBe(true);
    expect(d).toMatchObject({ hesapId: 'agy-ana', durum: 'hazir', kredi: { bakiye: 0 } });
    expect(d.pencereler).toHaveLength(3);
    expect(d.not).toBeUndefined();
    expect(d.kotaYuzdesi).toBeUndefined();
    const cagrilar = (await readFile(gunluk, 'utf8')).trim().split('\n').sort();
    expect(cagrilar).toEqual(['-p /credits --output-format json', '-p /usage --output-format json', 'models']);
  });
});
