// D9 kosu.ts:151: `ozel`/`finans` görevin sağlayıcı olayları ofis.db'ye içerik taşımaz; `is` görev etkilenmez.
import { readFile, rm } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { kosuOlayTuruMu } from '@ofis/contracts';
import { hassasOlay } from '../../src/orkestrasyon/kosu.js';
import { bekle, durum, geciciDizin, kayit, kur, SahteAdaptor, type Kurulum } from './yardimci.js';

const KANARYA = 'Özel not KANARYA cümlesi';
let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const senaryo = () => ({
  olaylar: [
    { type: 'started' as const },
    { type: 'text' as const, text: KANARYA },
    { type: 'tool_use' as const, phase: 'start' as const, kind: 'read' as const, ad: 'Read', ozet: `${KANARYA}.md` },
    {
      type: 'bilgi' as const, tur: 'yapilacaklar' as const, metin: `Yapılacaklar: ${KANARYA}`,
      yapilacaklar: [{ metin: KANARYA, durum: 'suruyor' as const }],
    },
    { type: 'done' as const, rapor: KANARYA },
  ],
});

it('özel görevin olay gövdeleri boşalır; tür ve kimlik kalır, rapor dosyası içerir', async () => {
  const claude = new SahteAdaptor('claude', senaryo);
  k = await kur(dizin, kayit(claude));
  await k.servis.baslat();
  const ozel = await k.servis.olustur({ calisanId: 'yazar', prompt: 'not', sensitivity: 'ozel' });
  await bekle(() => durum(k!.db, ozel.kosuId) === 'bitti');
  const olaylar = k.olaylar().filter((o) => o.run_id === ozel.kosuId);
  expect(olaylar.map((o) => o.type)).toEqual(expect.arrayContaining(['started', 'text', 'tool_use', 'bilgi', 'done']));
  expect(JSON.stringify(olaylar)).not.toContain('KANARYA');
  // Renderer görevin sonradan hassaslaştığını bu işaretten bilir (eski canlı olayları da içeriksiz çizer).
  const kosuOlaylari = olaylar.filter((o) => kosuOlayTuruMu(o.type));
  expect(kosuOlaylari.length).toBeGreaterThan(0);
  expect(kosuOlaylari.every((o) => (JSON.parse(o.payload) as { hassas?: unknown }).hassas === true)).toBe(true);
  const run = k.db.get<{ report_path: string }>('SELECT report_path FROM run WHERE id = ?', ozel.kosuId)!;
  expect(await readFile(run.report_path, 'utf8')).toContain(KANARYA);
});

it('iş görevinin olayları olduğu gibi yazılır', async () => {
  const claude = new SahteAdaptor('claude', senaryo);
  k = await kur(dizin, kayit(claude));
  await k.servis.baslat();
  const is = await k.servis.olustur({ calisanId: 'yazar', prompt: 'iş' });
  await bekle(() => durum(k!.db, is.kosuId) === 'bitti');
  const isOlaylari = k.olaylar().filter((o) => o.run_id === is.kosuId);
  expect(JSON.stringify(isOlaylari)).toContain('KANARYA');
  expect(isOlaylari.some((o) => 'hassas' in (JSON.parse(o.payload) as object))).toBe(false);
});

it('hassasOlay yalnız gövde alanlarını boşaltır', () => {
  const taban = { ts: 1, provider: 'claude', accountId: 'h', runId: 'r', seq: 0 } as const;
  expect(hassasOlay({ ...taban, type: 'error', mesaj: KANARYA, kurtarilabilir: true, kod: 'x' }))
    .toEqual({ ...taban, type: 'error', mesaj: '', kurtarilabilir: true, kod: 'x' });
  expect(hassasOlay({ ...taban, type: 'done', rapor: KANARYA, reddedilenler: [KANARYA] })).toEqual({ ...taban, type: 'done', rapor: '', reddedilenler: [] });
  const soru = { sorular: [{ soru: KANARYA, coklu: false, secenekler: [{ etiket: KANARYA }] }] };
  expect(hassasOlay({ ...taban, type: 'done', rapor: KANARYA, soru })).toEqual({ ...taban, type: 'done', rapor: '' });
  expect(hassasOlay({ ...taban, type: 'bilgi', tur: 'sikistirma', metin: KANARYA, onceToken: 703, sonraToken: 764 }))
    .toEqual({ ...taban, type: 'bilgi', tur: 'sikistirma', metin: '', onceToken: 703, sonraToken: 764 });
  expect(hassasOlay({ ...taban, type: 'bilgi', tur: 'mcp', metin: `MCP bağlanamadı: ${KANARYA} (failed)` }))
    .toEqual({ ...taban, type: 'bilgi', tur: 'mcp', metin: '' });
  expect(hassasOlay({
    ...taban, type: 'bilgi', tur: 'yapilacaklar', metin: 'Yapılacaklar güncellendi',
    yapilacaklar: [{ metin: KANARYA, durum: 'suruyor' }],
  })).toEqual({ ...taban, type: 'bilgi', tur: 'yapilacaklar', metin: '' });
  expect(hassasOlay({
    ...taban, type: 'tool_use', phase: 'start', kind: 'subagent', ad: KANARYA, ozet: KANARYA, araId: 'g', ustAraId: 'tu', akisAdi: KANARYA,
  })).toEqual({ ...taban, type: 'tool_use', phase: 'start', kind: 'subagent', ad: '', ozet: '', araId: 'g', ustAraId: 'tu', akisAdi: '' });
  expect(hassasOlay({ ...taban, type: 'bilgi', tur: 'ilerleme', araId: 'g', metin: `${KANARYA} · son: Bash` }))
    .toEqual({ ...taban, type: 'bilgi', tur: 'ilerleme', araId: 'g', metin: '' });
  const kullanim = { ...taban, type: 'usage' as const, in: 1, out: 2 };
  expect(hassasOlay(kullanim)).toBe(kullanim);
});
